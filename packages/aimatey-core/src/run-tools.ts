/**
 * Agentic Tool-Execution Loop
 *
 * `createRunTools(bridge)` builds the `bridge.runTools()` method: execute →
 * if the model requests tools, run their handlers → append results →
 * re-execute, until the model answers, a `stopWhen` condition fires, or a
 * limit (`maxIterations`, `maxDenials`) or the abort signal ends the run.
 * Every ending is reported in `RunToolsResult.status`.
 *
 * @module
 */

import type {
  IRChatRequest,
  IRChatResponse,
  IRMessage,
  IRTool,
  IRUsage,
  GateDecision,
  RunToolsDenial,
  RunToolsCallRecord,
  RunToolsOptions,
  RunToolsResult,
  RunToolsStatus,
  RunToolsStep,
  ToolProtocolCall,
  ToolProtocolContext,
  ToolProtocolResult,
} from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode } from '@johnhenry/aimatey-errors';
import { validateToolArgs, type ToolCallResult } from '@johnhenry/aimatey-utils';
import { resolveToolProtocol } from './tool-protocols.js';

/**
 * The subset of Bridge that runTools needs (avoids a circular type import).
 */
export interface RunToolsBridge {
  executeIR(request: IRChatRequest, options?: { signal?: AbortSignal }): Promise<IRChatResponse>;
  readonly frontend: { readonly metadata: { readonly name: string } };
  /** Used to tell protocols whether native tool calling is available. */
  readonly backend?: {
    readonly metadata?: { readonly capabilities?: { readonly tools?: boolean } };
  };
}

/**
 * Create the runTools function for a Bridge.
 */
export function createRunTools(
  bridge: RunToolsBridge
): (options: RunToolsOptions) => Promise<RunToolsResult> {
  return async function runTools(options: RunToolsOptions): Promise<RunToolsResult> {
    const {
      tools,
      maxIterations = 10,
      parallelToolCalls = true,
      validateArguments = true,
      signal,
      gate,
      maxDenials,
      onMaxIterations = 'throw',
      onAbort = 'throw',
      clock = () => Date.now(),
      generateId = () => crypto.randomUUID(),
    } = options;

    const stopConditions =
      options.stopWhen === undefined
        ? []
        : typeof options.stopWhen === 'function'
          ? [options.stopWhen]
          : options.stopWhen;

    const protocol = resolveToolProtocol(options.protocol);

    if (!options.prompt && (!options.messages || options.messages.length === 0)) {
      throw new AdapterError({
        code: ErrorCode.INVALID_REQUEST,
        message: 'runTools requires either `prompt` or non-empty `messages`',
        isRetryable: false,
        provenance: {},
      });
    }

    // Record-keyed tools → IR array
    const irTools: IRTool[] = Object.entries(tools).map(([name, definition]) => ({
      name,
      description: definition.description,
      parameters: definition.parameters,
      metadata: definition.metadata,
    }));

    let messages: IRMessage[] = options.messages
      ? [...options.messages]
      : [{ role: 'user', content: options.prompt as string }];

    const steps: RunToolsStep[] = [];
    const denials: RunToolsDenial[] = [];
    const toolCalls: RunToolsCallRecord[] = [];
    let totalUsage: IRUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    // A run that ended without a final answer: everything accumulated so far.
    // Needs at least one completed step (callers check before using it).
    const stopped = (status: RunToolsStatus): RunToolsResult => {
      const last = steps[steps.length - 1]!;
      return {
        text: '',
        response: last.response,
        messages,
        steps,
        finishReason: last.response.finishReason,
        totalUsage,
        status,
        denials,
      };
    };

    // With `onAbort: 'return'`, an abort after at least one completed step
    // ends the run with a result instead of an error.
    const returnsOnAbort = (): boolean =>
      onAbort === 'return' && signal?.aborted === true && steps.length > 0;

    for (let iteration = 1; iteration <= maxIterations; iteration++) {
      if (returnsOnAbort()) {
        return stopped('aborted');
      }

      const outcomeOrAbort = await runIteration(iteration).catch((error: unknown) => {
        if (returnsOnAbort()) {
          return 'aborted' as const;
        }
        throw error;
      });
      if (outcomeOrAbort === 'aborted') {
        return stopped('aborted');
      }
      if (outcomeOrAbort) {
        return outcomeOrAbort;
      }
    }

    // An abort during the last allowed iteration is an abort, not a limit
    if (returnsOnAbort()) {
      return stopped('aborted');
    }

    if (onMaxIterations === 'return' && steps.length > 0) {
      return stopped('max-iterations');
    }

    throw new AdapterError({
      code: ErrorCode.MAX_TOOL_ITERATIONS_EXCEEDED,
      message: `runTools exceeded ${maxIterations} iterations without a final answer`,
      isRetryable: false,
      provenance: {},
      details: { maxIterations, steps: steps.length },
    });

    // One model round-trip. Resolves with the result when the run ended in
    // this iteration, undefined when the loop should go on.
    async function runIteration(iteration: number): Promise<RunToolsResult | undefined> {
      const supportsNativeTools = bridge.backend?.metadata?.capabilities?.tools;
      const baseContext = {
        iteration,
        tools,
        parallelToolCalls,
        signal,
        ...(supportsNativeTools !== undefined && { supportsNativeTools }),
      };
      const draft: IRChatRequest = {
        messages,
        parameters: {
          ...options.parameters,
          ...(options.model && { model: options.model }),
        },
        tools: irTools,
        // Only constrain the first round; later rounds must be able to answer
        ...(iteration === 1 && options.toolChoice && { toolChoice: options.toolChoice }),
        metadata: {
          requestId: generateId(),
          timestamp: clock(),
          provenance: { frontend: bridge.frontend.metadata.name },
          custom: { runToolsIteration: iteration },
        },
      };
      const prepareContext: ToolProtocolContext = {
        ...baseContext,
        messages,
        invoke: () => Promise.reject(new Error('invoke is not available while preparing')),
      };
      const request = protocol.prepare(draft, prepareContext);

      const response = await bridge.executeIR(request, { signal });

      if (response.usage) {
        totalUsage = {
          promptTokens: totalUsage.promptTokens + response.usage.promptTokens,
          completionTokens: totalUsage.completionTokens + response.usage.completionTokens,
          totalTokens: totalUsage.totalTokens + response.usage.totalTokens,
        };
      }

      // What the gate and tools see as history: the conversation plus this reply
      const history = [...messages, response.message];

      // Ask the gate about one call; returns the tool result to feed back when
      // the call was stopped, undefined when it may run.
      const applyGate = async (
        call: ToolProtocolCall,
        iterationNumber: number
      ): Promise<ToolCallResult | undefined> => {
        const context = {
          name: call.name,
          input: call.input,
          iteration: iterationNumber,
          toolCallId: call.id,
          history,
          ...(signal && { signal }),
        };

        let decision: GateDecision;
        try {
          decision = await gate!(context);
        } catch (error) {
          // A gate that cannot answer must not let the call through
          signal?.throwIfAborted();
          decision = {
            action: 'deny',
            reason: `gate error: ${error instanceof Error ? error.message : String(error)}`,
          };
        }

        if (decision.action === 'review' && options.onReview) {
          const reviewed = await options.onReview({
            ...context,
            reason: decision.reason,
            decision,
          });
          if (reviewed) {
            decision = reviewed;
          }
        }

        if (decision.action === 'allow') {
          return undefined;
        }

        const reason = decision.reason;
        denials.push({
          iteration: iterationNumber,
          toolCallId: call.id,
          name: call.name,
          input: call.input,
          action: decision.action,
          ...(reason !== undefined && { reason }),
          ...(decision.response && { response: decision.response }),
        });

        const suffix = reason ? `: ${reason}` : '';
        return {
          toolCallId: call.id,
          result:
            decision.action === 'review'
              ? `Tool call requires human review and was not run${suffix}`
              : `Tool call denied${suffix}`,
          isError: true,
        };
      };

      // Unknown-tool check, validation, gate, execute: shared by every protocol
      const invoke = async (call: ToolProtocolCall): Promise<ToolProtocolResult> => {
        const definition = tools[call.name];
        if (!definition) {
          return {
            toolCallId: call.id,
            result: `Unknown tool: ${call.name}`,
            isError: true,
          };
        }

        if (validateArguments) {
          const validation = validateToolArgs(
            {
              name: call.name,
              description: definition.description,
              parameters: definition.parameters,
            },
            call.input
          );
          if (!validation.valid) {
            // Feed validation failures back to the model so it can retry
            return {
              toolCallId: call.id,
              result: `Invalid arguments: ${validation.errors
                .map((error) => `${error.path}: ${error.message}`)
                .join('; ')}`,
              isError: true,
            };
          }
        }

        if (gate) {
          const denied = await applyGate(call, iteration);
          if (denied) {
            return denied;
          }
        }

        try {
          const result = await definition.execute(call.input, {
            toolCallId: call.id,
            messages: history,
            signal,
          });
          return { toolCallId: call.id, result };
        } catch (error) {
          return {
            toolCallId: call.id,
            result: error instanceof Error ? error.message : String(error),
            isError: true,
          };
        }
      };

      const outcome = await protocol.interpret(response, {
        ...baseContext,
        messages,
        invoke,
      });

      const record = (calls: readonly ToolProtocolCall[]): RunToolsStep['toolCalls'] => {
        const listed = calls.map((call) => ({ id: call.id, name: call.name, input: call.input }));
        toolCalls.push(...listed.map((call) => ({ ...call, iteration })));
        return listed;
      };

      // Model answered: done. A protocol may have run tools on the way to the
      // answer (a code snippet that ends in `final()`); it reports them here.
      if (outcome.kind === 'final') {
        const step: RunToolsStep = {
          iteration,
          response,
          toolCalls: record(outcome.calls ?? []),
          toolResults: outcome.results ?? [],
          protocol: protocol.name,
        };
        steps.push(step);
        await options.onStepFinish?.(step);

        return {
          text: outcome.text ?? extractText(response),
          response,
          messages: history,
          steps,
          finishReason: response.finishReason,
          totalUsage,
          status: 'completed',
          denials,
        };
      }

      messages = [...messages, ...outcome.messages];

      const step: RunToolsStep = {
        iteration,
        response,
        toolCalls: record(outcome.calls),
        toolResults: outcome.results,
        protocol: protocol.name,
      };
      steps.push(step);
      await options.onStepFinish?.(step);

      if (maxDenials !== undefined && denials.length >= maxDenials) {
        return stopped('max-denials');
      }

      for (const shouldStop of stopConditions) {
        const state = { iteration, step, steps, messages, toolCalls, totalUsage, denials };
        if (await shouldStop(state)) {
          return stopped('stop-when');
        }
      }

      return undefined;
    }
  };
}

function extractText(response: IRChatResponse): string {
  const content = response.message.content;
  if (typeof content === 'string') {
    return content;
  }
  return content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('');
}
