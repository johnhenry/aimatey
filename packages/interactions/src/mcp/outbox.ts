/**
 * The outbox: a host-side dispatcher that runs declared MCP intents after
 * their events are committed.
 *
 * It is the only part of this package that makes a call, and it is never
 * reached from `replay`, `verifyLog`, `parseEvents` or `createEngine`: a
 * call happens only inside {@link McpOutbox.flush}, which the host calls.
 *
 * @module
 */

import type { Engine } from '../engine.js';
import { inParamDomain } from '../resolver.js';
import type { Id, InteractionEvent, ParamValue } from '../types.js';
import { McpSurfaceError } from './errors.js';
import {
  MCP_RESULT_PARAMS,
  buildMcpArguments,
  mcpOutboxState,
  type McpFinalOutcome,
  type McpIntentSpec,
  type McpIntents,
  type McpOutboxEntry,
  type McpOutcome,
} from './intents.js';
import type { McpCallToolResult, McpClientLike, McpToolSchema } from './types.js';

/** Default timeout of one outbound call, in milliseconds. */
export const DEFAULT_MCP_TIMEOUT_MS = 30_000;

/** Something the outbox could not do cleanly. Diagnostics only; never persisted. */
export interface McpOutboxProblem {
  /** `seq` of the event whose intent was being handled. */
  readonly seq: number;
  /**
   * - `list_tools`: the server could not be asked about the tool. Nothing
   *   is recorded: the intent stays pending and the next flush asks again.
   * - `before_call`: the `beforeCall` hook threw or rejected, so the call
   *   was not made. The intent stays `started`.
   * - `call`: the client threw or rejected.
   * - `numbers`: the `numbers` hook threw, or gave a value outside its range.
   */
  readonly phase: 'list_tools' | 'before_call' | 'call' | 'numbers';
  readonly error: unknown;
}

/** What the `numbers` hook is given. */
export interface McpNumbersInput {
  readonly event: InteractionEvent;
  readonly intent: McpIntentSpec;
  readonly outcome: McpFinalOutcome;
  /** The tool's result, when the call returned one. */
  readonly result?: McpCallToolResult;
  /** How long the call took by the outbox's `now`, when a call was made and `now` was given. */
  readonly durationMs?: number;
}

/** What the `beforeCall` hook is given. */
export interface McpBeforeCallInput {
  readonly event: InteractionEvent;
  readonly intent: McpIntentSpec;
}

export interface McpOutboxOptions {
  readonly engine: Engine;
  readonly intents: McpIntents;
  readonly client: McpClientLike;
  /** Timeout of one call. Default 30,000 ms. An intent's own `timeoutMs` wins. */
  readonly timeoutMs?: number;
  /**
   * What to do with an intent that has a `started` mark and no outcome,
   * which means a previous host stopped between starting the call and
   * recording how it went, so the call may or may not have reached the
   * server.
   *
   * - `'record'` (default): do not call again; record `in_doubt`. At most
   *   once.
   * - `'retry'`: call again. At least once; for tools that are idempotent
   *   (send the event id as an argument and let the server deduplicate).
   */
  readonly inDoubt?: 'record' | 'retry';
  /**
   * Awaited after the `started` mark is committed and before the call is
   * made. This is where a host makes the mark durable (flush or fsync its
   * store) so that, if the process dies from here on, the next host finds
   * `started` and does not mistake the intent for one never attempted.
   *
   * If it throws or rejects, the call is **not** made, the problem is
   * reported (`phase: 'before_call'`) and the intent stays `started`:
   * nothing more is recorded. A later flush then treats it as any `started`
   * intent, under `inDoubt` (`'record'` writes `in_doubt` without calling;
   * `'retry'` calls it, after the hook succeeds). The outbox cannot tell
   * "the store failed" from "the process died", and is safe about both.
   * It also runs before a retried call (`inDoubt: 'retry'`).
   */
  readonly beforeCall?: (input: McpBeforeCallInput) => void | Promise<void>;
  /**
   * Values for the result interaction's numeric fields. Only numbers come
   * back, and each must lie in its declared range: this is the one path
   * from a tool's answer into the log, and it cannot carry text. A field
   * that is missing, not a number or out of range is recorded as its `min`.
   */
  readonly numbers?: (input: McpNumbersInput) => Readonly<Record<Id, number>> | undefined;
  /**
   * A millisecond clock, used only to hand `durationMs` to the `numbers`
   * hook. There is no default: like the engine, the outbox reads no clock
   * unless you give it one. (The timeout itself is a real timer.)
   */
  readonly now?: () => number;
  /** Told about failures the log only records as an outcome. */
  readonly onProblem?: (problem: McpOutboxProblem) => void;
}

/** One intent handled by a flush. */
export interface McpDispatchRecord {
  /** `seq` of the event that asked for the call. */
  readonly seq: number;
  readonly eventId: Id;
  readonly interaction: Id;
  readonly tool: string;
  readonly outcome: McpFinalOutcome;
  /** Whether `callTool` was invoked for it in this flush. */
  readonly called: boolean;
  /** `seq` of the event that recorded the outcome. */
  readonly resultSeq: number;
}

/** An intent a flush left alone, to be tried again by the next flush. */
export interface McpDeferredRecord {
  /** `seq` of the event that asked for the call. */
  readonly seq: number;
  readonly eventId: Id;
  readonly interaction: Id;
  /**
   * `list_tools`: the server could not be asked, so nothing was recorded
   * and the intent is still pending. `before_call`: the `beforeCall` hook
   * failed, so the call was not made and the intent is still `started`.
   */
  readonly reason: 'list_tools' | 'before_call';
}

export interface McpFlushReport {
  /** The intents this flush resolved, in order. */
  readonly dispatched: readonly McpDispatchRecord[];
  /**
   * Intents this flush left unresolved because of a problem it reported
   * through `onProblem`, not because the signal fired. They count in
   * `remaining`; the next `flush()` tries them again, so a host that
   * flushes repeatedly retries them.
   */
  readonly deferred: readonly McpDeferredRecord[];
  /** Intents still unresolved (only when the signal aborted the flush). */
  readonly remaining: number;
}

export interface McpOutbox {
  /** Every intent in the log and where it stands. Reads the log; calls nothing. */
  entries(): readonly McpOutboxEntry[];
  /** The entries that are not `done`. */
  pending(): readonly McpOutboxEntry[];
  /**
   * Resolve every unresolved intent, oldest first, one at a time. Call it
   * after `engine.propose()` (or on a timer, or at startup after loading a
   * log). Concurrent calls queue behind each other, so an intent is never
   * dispatched twice by overlapping flushes.
   *
   * `signal` stops the flush: an intent whose call is in flight is recorded
   * as `aborted`; the ones not started stay pending for the next flush.
   *
   * A problem that is not the intent's fault (`listTools` failing, the
   * `beforeCall` hook failing) records nothing: the intent is listed in
   * `deferred` and stays unresolved, so a later flush retries it.
   *
   * Rejects with `McpSurfaceError` (`unrecordable`) if the engine refuses a
   * result proposal, which leaves the intent as it was.
   */
  flush(options?: { readonly signal?: AbortSignal }): Promise<McpFlushReport>;
}

/** The longest delay `setTimeout` takes; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Thrown inside a flush to leave an intent untouched when the signal fired first. */
class FlushStopped extends Error {}

function nonDestructive(tool: McpToolSchema): boolean {
  const annotations = tool.annotations ?? {};
  // Per the MCP spec a tool is assumed destructive unless it says otherwise.
  return annotations['readOnlyHint'] === true || annotations['destructiveHint'] === false;
}

function isFinal(result: McpCallToolResult | undefined): result is McpCallToolResult {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    return false;
  }
  return (
    result.resultType !== 'task' &&
    result.resultType !== 'input_required' &&
    !(typeof result['taskId'] === 'string' && result.content === undefined)
  );
}

/**
 * Create the dispatcher for one engine. Creating it calls nothing.
 */
export function createMcpOutbox(options: McpOutboxOptions): McpOutbox {
  const { engine, intents, client } = options;
  if (intents.catalog !== engine.catalog) {
    throw new McpSurfaceError('invalid_intents', 'intents were defined for a different catalog');
  }
  const defaultTimeout = options.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS;
  if (!Number.isFinite(defaultTimeout) || defaultTimeout <= 0) {
    throw new McpSurfaceError('invalid_options', 'timeoutMs must be a positive number');
  }
  const inDoubt = options.inDoubt ?? 'record';

  const problem = (report: McpOutboxProblem) => {
    try {
      options.onProblem?.(report);
    } catch {
      // Diagnostics only.
    }
  };

  const entries = () => mcpOutboxState(intents, engine.events());
  const pending = () => entries().filter((entry) => entry.status !== 'done');

  function record(event: InteractionEvent, outcome: McpOutcome, numbers: Record<Id, number>) {
    const params: Record<Id, ParamValue> = {
      [MCP_RESULT_PARAMS.event]: event.seq,
      [MCP_RESULT_PARAMS.intent]: event.interaction ?? '',
      [MCP_RESULT_PARAMS.outcome]: outcome,
    };
    for (const [name, range] of Object.entries(intents.numbers)) {
      params[name] = Object.hasOwn(numbers, name) ? (numbers[name] ?? range.min) : range.min;
    }
    const proposed = engine.propose({
      actorId: event.actor,
      interactionId: intents.result,
      params,
    });
    if (proposed.verdict.status !== 'accepted') {
      throw new McpSurfaceError(
        'unrecordable',
        `the engine rejected the result for event ${event.seq}: ${proposed.verdict.reason}`
      );
    }
    return proposed.event.seq;
  }

  function numbersFor(input: McpNumbersInput): Record<Id, number> {
    const out: Record<Id, number> = {};
    if (!options.numbers) {
      return out;
    }
    let given: Readonly<Record<Id, number>> | undefined;
    try {
      given = options.numbers(input);
    } catch (error) {
      problem({ seq: input.event.seq, phase: 'numbers', error });
      return out;
    }
    for (const [name, range] of Object.entries(intents.numbers)) {
      const value: unknown = given && Object.hasOwn(given, name) ? given[name] : undefined;
      if (value === undefined) {
        continue;
      }
      const domain = {
        name,
        kind: 'range',
        label: name,
        final: true,
        min: range.min,
        max: range.max,
        step: range.step ?? 1,
      } as const;
      if (inParamDomain(domain, value)) {
        out[name] = value as number;
      } else {
        problem({
          seq: input.event.seq,
          phase: 'numbers',
          error: new RangeError(`${name} is outside its declared range`),
        });
      }
    }
    return out;
  }

  /** Make the call, bounded by the timeout and the caller's signal. */
  async function call(
    event: InteractionEvent,
    intent: McpIntentSpec,
    signal: AbortSignal | undefined
  ): Promise<{ outcome: McpFinalOutcome; result?: McpCallToolResult; durationMs?: number }> {
    const controller = new AbortController();
    let why: 'timed_out' | 'aborted' | undefined;
    const stop = (reason: 'timed_out' | 'aborted') => {
      why ??= reason;
      controller.abort();
    };
    const onAbort = () => stop('aborted');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(
      () => stop('timed_out'),
      Math.min(intent.timeoutMs ?? defaultTimeout, MAX_TIMER_MS)
    );
    const started = options.now?.();
    const elapsed = () => {
      const ended = options.now?.();
      return started === undefined || ended === undefined ? {} : { durationMs: ended - started };
    };
    const stopped = new Promise<undefined>((resolve) => {
      controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
    });
    try {
      const calling = Promise.resolve().then(() =>
        client.callTool(intent.tool, buildMcpArguments(intent, event), {
          ...(intent.server === undefined ? {} : { server: intent.server }),
          signal: controller.signal,
        })
      );
      // A client that ignores the signal must not keep the flush waiting,
      // and whatever it settles with later must not go unhandled.
      calling.catch(() => undefined);
      const result = await Promise.race([calling, stopped]);
      if (why !== undefined) {
        return { outcome: why, ...elapsed() };
      }
      if (!isFinal(result) || result.isError === true) {
        return { outcome: 'failed', ...(isFinal(result) ? { result } : {}), ...elapsed() };
      }
      return { outcome: 'ok', result, ...elapsed() };
    } catch (error) {
      if (why !== undefined) {
        return { outcome: why, ...elapsed() };
      }
      problem({ seq: event.seq, phase: 'call', error });
      return { outcome: 'failed', ...elapsed() };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async function dispatch(
    entry: McpOutboxEntry,
    event: InteractionEvent,
    intent: McpIntentSpec,
    signal: AbortSignal | undefined,
    listed: Map<string, Promise<readonly McpToolSchema[]>>
  ): Promise<McpDispatchRecord | McpDeferredRecord> {
    const deferred = (reason: McpDeferredRecord['reason']): McpDeferredRecord => ({
      seq: entry.seq,
      eventId: entry.eventId,
      interaction: entry.interaction,
      reason,
    });
    const done = (outcome: McpFinalOutcome, called: boolean, input?: Partial<McpNumbersInput>) => {
      const numbers = numbersFor({ event, intent, outcome, ...input });
      return {
        seq: entry.seq,
        eventId: entry.eventId,
        interaction: entry.interaction,
        tool: intent.tool,
        outcome,
        called,
        resultSeq: record(event, outcome, numbers),
      };
    };

    if (entry.status === 'started' && inDoubt === 'record') {
      return done('in_doubt', false);
    }
    if (intent.allowDestructive !== true) {
      const key = intent.server ?? '';
      let tools: readonly McpToolSchema[];
      try {
        let asked = listed.get(key);
        if (!asked) {
          asked = Promise.resolve().then(() => client.listTools(intent.server));
          listed.set(key, asked);
        }
        tools = await asked;
      } catch (error) {
        // The server may be down for a moment. Recording `failed` would
        // drop the intent for good, so nothing is recorded and the next
        // flush asks again.
        problem({ seq: entry.seq, phase: 'list_tools', error });
        return deferred('list_tools');
      }
      const list: readonly McpToolSchema[] = Array.isArray(tools) ? tools : [];
      const tool = list.find((candidate) => candidate?.name === intent.tool);
      if (!tool || !nonDestructive(tool)) {
        return done('blocked', false);
      }
    }
    if (signal?.aborted) {
      // Asking about the tool took long enough for the caller to give up.
      // Nothing was started, so there is nothing to record.
      throw new FlushStopped();
    }
    if (entry.status === 'pending') {
      // Written before the call: if the host dies from here on, the next
      // host finds the mark and knows the call may have gone out.
      record(event, 'started', {});
    }
    if (options.beforeCall) {
      try {
        await options.beforeCall({ event, intent });
      } catch (error) {
        // The call was not made and nothing says it was: leave `started`.
        problem({ seq: entry.seq, phase: 'before_call', error });
        return deferred('before_call');
      }
      if (signal?.aborted) {
        // The caller gave up while the host was making the mark durable.
        return done('aborted', false);
      }
    }
    const { outcome, result, durationMs } = await call(event, intent, signal);
    return done(outcome, true, {
      ...(result === undefined ? {} : { result }),
      ...(durationMs === undefined ? {} : { durationMs }),
    });
  }

  async function run(signal: AbortSignal | undefined): Promise<McpFlushReport> {
    const dispatched: McpDispatchRecord[] = [];
    const deferred: McpDeferredRecord[] = [];
    const listed = new Map<string, Promise<readonly McpToolSchema[]>>();
    const handled = new Set<number>();
    for (;;) {
      if (signal?.aborted) {
        break;
      }
      const all = engine.events();
      const entry = mcpOutboxState(intents, all).find(
        (candidate) => candidate.status !== 'done' && !handled.has(candidate.seq)
      );
      if (!entry) {
        break;
      }
      handled.add(entry.seq);
      const event = all[entry.seq - 1];
      const intent = intents.intents[entry.interaction];
      if (!event || !intent) {
        continue;
      }
      if (entry.seq > intents.maxEvents) {
        throw new McpSurfaceError(
          'unrecordable',
          `event ${entry.seq} is past the result interaction's maxEvents`
        );
      }
      try {
        const handledEntry = await dispatch(entry, event, intent, signal, listed);
        if ('reason' in handledEntry) {
          deferred.push(handledEntry);
        } else {
          dispatched.push(handledEntry);
        }
      } catch (error) {
        if (error instanceof FlushStopped) {
          break;
        }
        throw error;
      }
    }
    return { dispatched, deferred, remaining: pending().length };
  }

  let queue: Promise<unknown> = Promise.resolve();

  return {
    entries,
    pending,
    flush(flushOptions = {}) {
      const next = queue.then(() => run(flushOptions.signal));
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
