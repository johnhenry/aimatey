/**
 * Runner: executes one task x protocol x model run and records metrics.
 * The `runTools` call is injected, so the pure parts are testable with a
 * scripted fake and no model.
 *
 * @module
 */

import type { BackendAdapter, IRChatRequest, IRChatResponse, RunToolsOptions, RunToolsResult } from '@johnhenry/aimatey-types';
import { MAX_TOOL_COUNT, withFillers } from './fillers.js';
import type { BenchTask } from './tasks.js';

/**
 * Ablation arms for the `code` protocol (#251): whether the tools declare an
 * `outputSchema`, and which system prompt the model gets. H is D (the
 * defaults) plus `retryHint: true`, and S is H plus `silentHint: true` (#252). L and O are D with a large tool set
 * (#246): L lists every tool in the prompt, O finds them with `tools.search`.
 */
export interface Arm {
  readonly id: 'A' | 'B' | 'C' | 'D' | 'H' | 'S' | 'L' | 'O';
  readonly outputSchema: boolean;
  readonly prompt: 'legacy' | 'v2';
  readonly retryHint?: boolean;
  readonly silentHint?: boolean;
  /** Hide the task's tools among fillers, {@link RunOptions.toolCount} in total. */
  readonly fillers?: boolean;
  readonly onDemand?: boolean;
}
export const ARMS: readonly Arm[] = [
  { id: 'A', outputSchema: false, prompt: 'legacy' },
  { id: 'B', outputSchema: true, prompt: 'legacy' },
  { id: 'C', outputSchema: false, prompt: 'v2' },
  { id: 'D', outputSchema: true, prompt: 'v2' },
  { id: 'H', outputSchema: true, prompt: 'v2', retryHint: true },
  { id: 'S', outputSchema: true, prompt: 'v2', retryHint: true, silentHint: true },
  { id: 'L', outputSchema: true, prompt: 'v2', fillers: true },
  { id: 'O', outputSchema: true, prompt: 'v2', fillers: true, onDemand: true },
];

export const PROTOCOLS = ['native', 'text', 'code'] as const;
export type ProtocolName = (typeof PROTOCOLS)[number];

/** Counters filled in while a run executes (by the instrumented backend / executor). */
export interface Probe {
  modelCalls: number;
  /** Model calls whose response carried usage numbers. */
  usageCalls: number;
  promptTokens: number;
  completionTokens: number;
  /** Rough character counts, for the estimate when usage is missing. */
  promptChars: number;
  completionChars: number;
  codeSnippets: number;
  codeMs: number;
  codeErrors: number;
  /** Fuel summed over the snippets whose executor reported it. */
  fuelUsed: number;
  /** Snippets that reported fuel. */
  fuelReports: number;
  /** Model calls the backend rejected. */
  backendErrors: number;
  /** Dollars booked for this run's model calls (hosted models only). */
  costUsd: number;
  /** `tools.search` calls that returned (on-demand arms). */
  searches: number;
  /** Searches whose hits include a tool the task needs. */
  searchHits: number;
  /** Names of the task's own tools, to tell a hit from a filler. */
  taskTools: ReadonlySet<string>;
  /** Model id the backend says it served. */
  servedModel?: string;
}

export const newProbe = (): Probe => ({
  modelCalls: 0,
  usageCalls: 0,
  promptTokens: 0,
  completionTokens: 0,
  promptChars: 0,
  completionChars: 0,
  codeSnippets: 0,
  codeMs: 0,
  codeErrors: 0,
  fuelUsed: 0,
  fuelReports: 0,
  backendErrors: 0,
  costUsd: 0,
  searches: 0,
  searchHits: 0,
  taskTools: new Set(),
});

export interface RunRecord {
  readonly task: string;
  readonly protocol: ProtocolName;
  /** Ablation arm id (`code` only), absent for the original runs. */
  readonly arm?: string;
  readonly model: string;
  readonly repeat: number;
  readonly success: boolean;
  /** Loop iterations (`RunToolsResult.steps.length`); the partial count when the run failed. */
  readonly steps: number;
  /** Backend `execute` calls actually made. */
  readonly modelCalls: number;
  /** Calls the fake tools received. */
  readonly toolCalls: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  /** True when token counts are a chars/4 estimate rather than reported usage. */
  readonly tokensEstimated: boolean;
  readonly wallMs: number;
  /** `code` only: sandbox snippets run, and total time inside the executor (tool time included). */
  readonly codeSnippets?: number;
  readonly codeMs?: number;
  readonly codeErrors?: number;
  /** `code` only: fuel used by all snippets; absent when any snippet did not report it. */
  readonly fuelUsed?: number;
  /** Arms with fillers only: tools offered, and calls that went to a filler. */
  readonly toolsOffered?: number;
  readonly fillerCalls?: number;
  /** On-demand arms only. */
  readonly searches?: number;
  readonly searchHits?: number;
  /** Seed sent with the request, when one was set. */
  readonly seed?: number;
  /** Hosted models only: cost at list price. */
  readonly costUsd?: number;
  readonly servedModel?: string;
  /** Model calls the backend rejected (network errors, HTTP errors). */
  readonly backendErrors?: number;
  /** 1-minute load average of the machine when the run started. */
  readonly load1?: number;
  readonly timedOut: boolean;
  readonly error?: string;
  /** The model's final answer (truncated), for auditing the checker. */
  readonly answer?: string;
}

export interface RunnerDeps {
  /** Run the loop with the given protocol; the implementation wires `probe` into its backend/executor. */
  runTools(protocol: ProtocolName, options: RunToolsOptions, probe: Probe, arm?: Arm): Promise<RunToolsResult>;
}

export interface RunOptions {
  readonly timeoutMs: number;
  readonly maxIterations: number;
  readonly temperature?: number;
  readonly seed?: number;
  /** Ablation arm: controls the tools' outputSchema and (via deps) the code prompt. */
  readonly arm?: Arm;
  /** Size of the tool set in arms with fillers. Default {@link MAX_TOOL_COUNT}. */
  readonly toolCount?: number;
}

const ANSWER_LIMIT = 400;
/** How long a timed-out run may take to stop after its abort. */
const ABORT_GRACE_MS = 1000;

export async function runOne(
  task: BenchTask,
  protocol: ProtocolName,
  model: string,
  repeat: number,
  deps: RunnerDeps,
  opts: RunOptions
): Promise<RunRecord> {
  const instance = task.build(opts.arm ? { outputSchema: opts.arm.outputSchema } : undefined);
  const probe = newProbe();
  const taskTools = new Set(Object.keys(instance.tools));
  probe.taskTools = taskTools;
  const tools = opts.arm?.fillers
    ? withFillers(instance, opts.toolCount ?? MAX_TOOL_COUNT, repeat)
    : instance.tools;
  const controller = new AbortController();
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let result: RunToolsResult | undefined;
  let error: string | undefined;

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error(`timed out after ${opts.timeoutMs} ms`));
    }, opts.timeoutMs);
  });
  let run: Promise<RunToolsResult> | undefined;
  try {
    result = await Promise.race([
      (run = deps.runTools(
        protocol,
        {
          prompt: task.prompt,
          tools,
          model,
          maxIterations: opts.maxIterations,
          signal: controller.signal,
          ...((opts.temperature !== undefined || opts.seed !== undefined) && {
            parameters: {
              ...(opts.temperature !== undefined && { temperature: opts.temperature }),
              ...(opts.seed !== undefined && { seed: opts.seed }),
            },
          }),
        },
        probe,
        opts.arm
      )),
      timeout,
    ]);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
  }
  const wallMs = Date.now() - started;
  if (timedOut && run) {
    // Let the aborted call finish first: its cost belongs to this record, and it must not overlap the next run.
    let grace: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      run.catch(() => undefined),
      new Promise((resolve) => (grace = setTimeout(resolve, ABORT_GRACE_MS))),
    ]);
    clearTimeout(grace);
  }

  const answer = result?.text ?? '';
  let success = false;
  if (result && result.status === 'completed') {
    try {
      success = task.check(answer, instance.calls);
    } catch (e) {
      error = `checker threw: ${(e as Error).message}`;
    }
  } else if (result) {
    error = `status ${result.status}`;
  }

  const estimated = probe.modelCalls > 0 && probe.usageCalls < probe.modelCalls;
  const promptTokens = estimated ? Math.round(probe.promptChars / 4) : probe.promptTokens;
  const completionTokens = estimated ? Math.round(probe.completionChars / 4) : probe.completionTokens;

  return {
    task: task.id,
    protocol,
    ...(opts.arm && { arm: opts.arm.id }),
    model,
    repeat,
    success,
    steps: result?.steps.length ?? probe.modelCalls,
    modelCalls: probe.modelCalls,
    toolCalls: instance.calls.length,
    promptTokens,
    completionTokens,
    tokensEstimated: estimated,
    wallMs,
    ...(protocol === 'code' && {
      codeSnippets: probe.codeSnippets,
      codeMs: probe.codeMs,
      codeErrors: probe.codeErrors,
      ...(probe.codeSnippets > 0 && probe.fuelReports === probe.codeSnippets && { fuelUsed: probe.fuelUsed }),
    }),
    ...(opts.arm?.fillers && {
      toolsOffered: Object.keys(tools).length,
      fillerCalls: instance.calls.filter((c) => !taskTools.has(c.name)).length,
    }),
    ...(opts.arm?.onDemand && { searches: probe.searches, searchHits: probe.searchHits }),
    ...(opts.seed !== undefined && { seed: opts.seed }),
    ...(probe.costUsd > 0 && { costUsd: probe.costUsd }),
    ...(probe.servedModel && { servedModel: probe.servedModel }),
    ...(probe.backendErrors > 0 && { backendErrors: probe.backendErrors }),
    timedOut,
    ...(error !== undefined && { error }),
    ...(answer && { answer: answer.slice(0, ANSWER_LIMIT) }),
  };
}

const charsOf = (value: unknown): number => {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
};

/**
 * Wrap a backend so every `execute` call updates `probe` (call count, usage,
 * character counts). Other members pass through unchanged.
 */
export function instrumentBackend(backend: BackendAdapter, probe: Probe): BackendAdapter {
  return new Proxy(backend, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return async (request: IRChatRequest, ...rest: unknown[]): Promise<IRChatResponse> => {
          probe.modelCalls += 1;
          probe.promptChars += charsOf(request.messages) + charsOf(request.tools);
          let response: IRChatResponse;
          try {
            response = await (target.execute as (...a: unknown[]) => Promise<IRChatResponse>)(request, ...rest);
          } catch (e) {
            probe.backendErrors += 1;
            throw e;
          }
          probe.servedModel = response.metadata.provenance?.servedModel ?? probe.servedModel;
          probe.completionChars += charsOf(response.message.content);
          const usage = response.usage;
          if (usage && (usage.promptTokens > 0 || usage.completionTokens > 0)) {
            probe.usageCalls += 1;
            probe.promptTokens += usage.promptTokens;
            probe.completionTokens += usage.completionTokens ?? 0;
          }
          return response;
        };
      }
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

type CallTool = (name: string, input: unknown) => Promise<unknown>;

/** Executor options whose `callTool` counts searches and those that found a task tool. */
function countSearches(options: unknown, probe: Probe): unknown {
  const callTool = (options as { callTool?: CallTool } | undefined)?.callTool;
  if (!callTool) {
    return options;
  }
  const counted: CallTool = async (name, input) => {
    const result = await callTool(name, input);
    if (name === 'search' && Array.isArray(result)) {
      probe.searches += 1;
      if (result.some((hit) => probe.taskTools.has((hit as { name: string }).name))) {
        probe.searchHits += 1;
      }
    }
    return result;
  };
  return { ...(options as object), callTool: counted };
}

/**
 * Wrap a code executor to count snippets, executor time, snippet errors, the
 * fuel the executor reports, and `tools.search` lookups, which the protocol
 * answers itself and leaves out of the step log.
 */
export function instrumentExecutor<
  E extends { run(code: string, options: any): Promise<{ error?: unknown; fuelUsed?: number }> },
>(
  executor: E,
  probe: Probe
): E {
  return {
    ...executor,
    async run(code: string, options: unknown) {
      const t0 = Date.now();
      probe.codeSnippets += 1;
      try {
        const out = await executor.run(code, countSearches(options, probe));
        if (out.error) {
          probe.codeErrors += 1;
        }
        if (out.fuelUsed !== undefined) {
          probe.fuelUsed += out.fuelUsed;
          probe.fuelReports += 1;
        }
        return out;
      } finally {
        probe.codeMs += Date.now() - t0;
      }
    },
  };
}
