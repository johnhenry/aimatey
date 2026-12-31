/**
 * The `code` tool protocol: the model writes JavaScript against a generated
 * `tools.*` API; a {@link CodeExecutor} runs it and every tool call inside
 * goes back through the loop's `invoke` (validation, gate, execute).
 *
 * @module
 */

import { registerToolProtocol } from '@johnhenry/aimatey-core';
import type {
  IRChatRequest,
  IRChatResponse,
  IRMessage,
  ToolDefinition,
  ToolProtocol,
  ToolProtocolCall,
  ToolProtocolContext,
  ToolProtocolOutcome,
  ToolProtocolResult,
} from '@johnhenry/aimatey-types';
import {
  buildCodePrompt,
  buildOnDemandCodePrompt,
  describeTool,
  searchTools,
  toolAccess,
} from './code-api.js';

export {
  generateToolsInterface,
  schemaToTs,
  buildCodePrompt,
  buildLegacyCodePrompt,
  buildOnDemandCodePrompt,
  toolSignature,
  searchTools,
  describeTool,
  TOOL_SEARCH_DEFAULT_LIMIT,
  TOOL_SEARCH_MAX_LIMIT,
  type ToolSearchHit,
} from './code-api.js';
export { andboxExecutor, type AndboxExecutorOptions } from './andbox-executor.js';

/** Resource limits for one snippet. Executors apply what they support. */
export interface CodeLimits {
  /** Deterministic instruction budget. */
  fuel?: number;
  /** Guest heap cap in bytes. */
  memoryBytes?: number;
  /** Guest call-stack cap in bytes. */
  stackBytes?: number;
  /** Wall-clock deadline for the snippet, including tool time. */
  deadlineMs?: number;
  /** Maximum tool calls one snippet may make. */
  maxToolCalls?: number;
}

/** What an executor gets for one snippet. */
export interface CodeRunOptions {
  /** Run a tool through the host. Rejects (throws in the guest) when the call fails or is denied. */
  callTool(name: string, input: unknown): Promise<unknown>;
  /** Names of the tools to expose as `tools.<name>`. */
  toolNames: string[];
  limits?: CodeLimits;
  signal?: AbortSignal;
}

/** Outcome of running one snippet. */
export interface CodeRunResult {
  /** Lines the snippet printed with `console.*`. */
  logs: string[];
  /** The value the snippet returned (JSON-safe), if any. */
  result?: unknown;
  /** Set when the snippet called `final(answer)`. */
  final?: { answer: unknown };
  error?: { name: string; message: string; code?: string };
  /**
   * How much of `limits.fuel` the snippet used, in the executor's own unit.
   * Set on failed snippets too. Absent when the executor does not measure
   * it, or was stopped before it could report. The protocol does not read it
   * and does not show it to the model.
   */
  fuelUsed?: number;
}

/**
 * Runs model-written JavaScript. The interface has no sandbox dependency;
 * `andboxExecutor()` is the bundled implementation. Implementations must
 * expose `tools.<name>(input)`, `console.*` and `final(answer)` to the code.
 */
export interface CodeExecutor {
  run(code: string, options: CodeRunOptions): Promise<CodeRunResult>;
}

export interface CodeProtocolOptions {
  executor: CodeExecutor;
  /**
   * Truncate the feedback message to this many characters. A notice after the
   * cut tells the model that the output is incomplete and to compute in code or
   * print the text in parts; it is not counted in the limit. @default 4000
   */
  maxLogChars?: number;
  limits?: CodeLimits;
  /**
   * Build the system prompt from the tools. Defaults to {@link buildCodePrompt} (v2).
   * Pass `buildLegacyCodePrompt` to reproduce the original prompt.
   */
  systemPrompt?: (tools: Readonly<Record<string, ToolDefinition>>) => string;
  /**
   * When a tool call made by the snippet failed, end the feedback message with
   * a line that tells the model to correct the call in a new code block
   * instead of answering in plain text (which ends the loop). `true` uses
   * {@link DEFAULT_RETRY_HINT}; a string is used as the line. The line is kept
   * when the rest of the message is truncated. Experimental: with a 3B model it
   * led to a corrected call in 10 of 10 runs but to no extra right answers,
   * at about 5 times the tokens (#252).
   * @default false
   */
  retryHint?: boolean | string;
  /**
   * When a snippet called tools without an error but showed nothing, say so: the
   * feedback names the tools that gave a result and asks for `console.log` or `return`.
   * Not when no call gave a result: a tool such as `send` has none to show, and must
   * not run again for it.
   * By default it says only that there was no output, which a small model took
   * for a failed call (#252). Experimental: with a 3B model and `retryHint` it
   * gave 2 right answers in 10 runs instead of 1, which is within chance, at
   * about 24% more tokens.
   * @default false
   */
  silentHint?: boolean;
  /**
   * Load tools on demand: when `runTools` gets MORE tools than this number,
   * the system prompt no longer lists them. It declares `tools.search(query)`
   * and `tools.describe(name)` instead ({@link buildOnDemandCodePrompt}), and
   * the snippet calls the tools it found as usual, through the same
   * validation and gate. The two lookups are answered by the protocol: they
   * do not reach `gate`, are not recorded as tool calls, and do count toward
   * the executor's `maxToolCalls`. In this mode `systemPrompt` is not used.
   * If a tool of yours is named `search` or `describe`, on-demand mode is
   * not entered and the full interface is listed. Experimental: whether it
   * helps a model is measured only on one very small model, where it did not (#246).
   * @default undefined (always list every tool)
   */
  onDemandThreshold?: number;
}

/** The names on-demand mode adds to `tools`. */
const ON_DEMAND_NAMES = ['search', 'describe'] as const;

function textArg(input: unknown, key: string): string {
  const value =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[key] : input;
  if (typeof value !== 'string') {
    throw new TypeError(`tools.${key === 'query' ? 'search' : 'describe'} needs a string ${key}`);
  }
  return value;
}

const DEFAULT_MAX_LOG_CHARS = 4000;

/** The line `retryHint: true` adds after a failed tool call. */
export const DEFAULT_RETRY_HINT =
  'A tool call in your code failed. If the error shows how to fix the call (for example a wrongly formatted argument), reply with ONE new code block that makes the corrected call. Do not ask the user for something the error message already tells you.';

/** The feedback of `silentHint`. `names` are the tools that gave a result. */
function silentFeedback(names: readonly string[]): string {
  const listed = [...new Set(names)].map(toolAccess).join(', ');
  return (
    `The code ran without an error, and these calls gave a result: ${listed}. But it did not show the results, so you cannot see them. ` +
    'Do not change the arguments. Reply with ONE code block that makes the calls you need again and shows the result with console.log(...) or return.'
  );
}

/** First js/javascript/ts fenced block (or an untagged one); tolerates a missing closing fence. */
export function extractCodeBlock(text: string): string | undefined {
  const re = /```[ \t]*([A-Za-z]*)[^\n]*\n([\s\S]*?)(?:```|$)/g;
  for (const m of text.matchAll(re)) {
    const lang = (m[1] ?? '').toLowerCase();
    if (['', 'js', 'javascript', 'ts', 'typescript', 'mjs'].includes(lang)) {
      return m[2];
    }
  }
  return undefined;
}

function messageText(response: IRChatResponse): string {
  const content = response.message.content;
  if (typeof content === 'string') {
    return content;
  }
  return content
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

function show(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Cut `text` to `max` characters. The notice says that the rest is missing
 * and what to do about it: with a bare "[truncated N chars]" a model tends to
 * print a whole result and then answer from the visible part (#335).
 */
function truncate(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  // A little less than `max`, so that a printed part and its label fit uncut.
  const part = Math.floor(max * 0.9);
  return (
    `${text.slice(0, max)}\n[truncated: only the first ${max} of ${text.length} characters are shown, so this is NOT the complete output. ` +
    'Do not answer as if it were. Reply with a new code block that filters, searches or computes over the whole result and prints only what you need. ' +
    `To read a long text, print it in parts, for example text.slice(${part}, ${2 * part}).]`
  );
}

/**
 * Create the `code` protocol. The model writes JavaScript instead of
 * emitting tool calls; tools are not sent in `request.tools`.
 */
export function codeProtocol(options: CodeProtocolOptions): ToolProtocol {
  const { executor, limits } = options;
  const systemPrompt = options.systemPrompt ?? buildCodePrompt;
  const maxLogChars = options.maxLogChars ?? DEFAULT_MAX_LOG_CHARS;
  const retryHint =
    options.retryHint === true
      ? DEFAULT_RETRY_HINT
      : options.retryHint === false
        ? undefined
        : options.retryHint;

  const threshold = options.onDemandThreshold;
  const onDemand = (tools: Readonly<Record<string, ToolDefinition>>): boolean =>
    threshold !== undefined &&
    Object.keys(tools).length > threshold &&
    !ON_DEMAND_NAMES.some((name) => Object.hasOwn(tools, name));

  return {
    name: 'code',

    prepare(request: IRChatRequest, context: ToolProtocolContext): IRChatRequest {
      const prompt = onDemand(context.tools)
        ? buildOnDemandCodePrompt(context.tools)
        : systemPrompt(context.tools);
      const messages: IRMessage[] = [...request.messages];
      const first = messages[0];
      if (first?.role === 'system' && typeof first.content === 'string') {
        messages[0] = { ...first, content: `${first.content}\n\n${prompt}` };
      } else {
        messages.unshift({ role: 'system', content: prompt });
      }
      return { ...request, messages, tools: undefined };
    },

    async interpret(
      response: IRChatResponse,
      context: ToolProtocolContext
    ): Promise<ToolProtocolOutcome> {
      const code = extractCodeBlock(messageText(response));
      if (code === undefined) {
        return { kind: 'final' };
      }

      const calls: ToolProtocolCall[] = [];
      const results: ToolProtocolResult[] = [];
      /** Tools that gave something to show. */
      const answered: string[] = [];
      const lookups = onDemand(context.tools);
      const callTool = async (name: string, input: unknown): Promise<unknown> => {
        if (lookups && name === 'search') {
          const limit =
            typeof input === 'object' && input !== null
              ? (input as { limit?: unknown }).limit
              : undefined;
          return searchTools(
            context.tools,
            textArg(input, 'query'),
            typeof limit === 'number' ? limit : undefined
          );
        }
        if (lookups && name === 'describe') {
          const wanted = textArg(input, 'name');
          const definition = Object.hasOwn(context.tools, wanted)
            ? context.tools[wanted]
            : undefined;
          if (!definition) {
            throw new Error(`Unknown tool: ${wanted}. Find tools with tools.search(query).`);
          }
          return describeTool(wanted, definition);
        }
        const call: ToolProtocolCall = {
          id: `code-${context.iteration}-${calls.length + 1}`,
          name,
          input:
            typeof input === 'object' && input !== null && !Array.isArray(input)
              ? (input as Record<string, unknown>)
              : input === undefined || input === null
                ? {}
                : { value: input },
        };
        calls.push(call);
        const result = await context.invoke(call);
        results.push(result);
        if (result.isError) {
          throw new Error(show(result.result));
        }
        if (result.result !== undefined) {
          answered.push(name);
        }
        return result.result;
      };

      let run: CodeRunResult;
      try {
        run = await executor.run(code, {
          callTool,
          toolNames: lookups
            ? [...Object.keys(context.tools), ...ON_DEMAND_NAMES]
            : Object.keys(context.tools),
          ...(limits && { limits }),
          ...(context.signal && { signal: context.signal }),
        });
      } catch (error) {
        context.signal?.throwIfAborted();
        run = {
          logs: [],
          error: {
            name: error instanceof Error ? error.name : 'Error',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }

      if (run.final) {
        return {
          kind: 'final',
          text: show(run.final.answer),
          ...(calls.length > 0 && { calls, results }),
        };
      }

      const parts: string[] = [];
      if (run.logs.length > 0) {
        parts.push(`Output:\n${run.logs.join('\n')}`);
      }
      if (run.error) {
        parts.push(
          `Error (${run.error.name}${run.error.code ? `, ${run.error.code}` : ''}): ${run.error.message}`
        );
      } else if (run.result !== undefined) {
        parts.push(`Returned: ${show(run.result)}`);
      }
      if (parts.length === 0) {
        // Not when a call failed and the snippet caught the error, or did not wait for a call.
        parts.push(
          options.silentHint &&
            answered.length > 0 &&
            results.length === calls.length &&
            !results.some((r) => r.isError)
            ? silentFeedback(answered)
            : 'The code ran and produced no output and no return value.'
        );
      }

      let feedback = truncate(parts.join('\n\n'), maxLogChars);
      if (retryHint && results.some((r) => r.isError)) {
        feedback += `\n\n${retryHint}`;
      }

      return {
        kind: 'continue',
        calls,
        results,
        messages: [response.message, { role: 'user', content: feedback, trust: 'tool' }],
      };
    },
  };
}

/** Register the `code` protocol so `runTools({ protocol: 'code' })` resolves it. */
export function registerCodeProtocol(
  executor: CodeExecutor,
  options: Omit<CodeProtocolOptions, 'executor'> = {}
): ToolProtocol {
  const protocol = codeProtocol({ ...options, executor });
  registerToolProtocol(protocol);
  return protocol;
}
