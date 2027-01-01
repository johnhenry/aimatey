/**
 * Router Implementation
 *
 * The Router manages multiple backend adapters with intelligent routing,
 * fallback strategies, circuit breaker pattern, and health checking.
 * It implements the BackendAdapter interface so it can be used as a backend.
 *
 * @module
 */

import { BridgeEventType } from '@johnhenry/aimatey-types';
import type {
  AdapterMetadata,
  BackendAdapter,
  BackendCallOptions,
  BackendEvent,
} from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRStreamChunk,
  StreamChunkType,
  StreamErrorChunk,
} from '@johnhenry/aimatey-types';
import type {
  Router as IRouter,
  RouterConfig,
  BackendInfo,
  BackendStats,
  RouterStats,
  RoutingContext,
  ModelMapping,
  ModelPatternMapping,
  ParallelDispatchOptions,
  ParallelDispatchResult,
  BackendRegistrationOptions,
  EffectiveCircuitBreakerPolicy,
  BackendCircuitBreakerOptions,
  CircuitBreakerPolicySource,
  UnregisterOptions,
  UnregisterResult,
} from '@johnhenry/aimatey-types';
import { AdapterError, decisiveFailure, ErrorCode, RouterError } from '@johnhenry/aimatey-errors';
import {
  createWarning,
  assertPositiveInteger,
  embedInBatches,
  embedSourceOf,
  supportsEmbeddings,
  supportsDecisions,
  supportsChat,
  supportsChatStream,
  validateDecisionRequest,
  resolveCapabilities,
  assertNoUnresolvedBlobRefs,
  withTerminationGuard,
  linkSignals,
} from '@johnhenry/aimatey-utils';
import type {
  IRCapabilities,
  IRDecisionRequest,
  IRDecisionResponse,
  IREmbedRequest,
  IREmbedResponse,
  IRWarning,
} from '@johnhenry/aimatey-types';
import type { TranslationResult } from './model-translation.js';
import { classifyTimeout, isCancelled } from './chunk-error.js';
import type { AIModel } from '@johnhenry/aimatey-types';
import type { CapabilityRequirements, BackendModel } from './capability-matcher.js';
import { findBestModel } from './capability-matcher.js';
import { inferCapabilities } from './capability-inference.js';
import { createHookCaller } from './hooks.js';

// ============================================================================
// Internal Types
// ============================================================================

/** Whether an error says of itself that a retry can help. Read like the retry middleware does. */
function isRetryableError(error: unknown): boolean {
  return (error as { isRetryable?: unknown } | undefined)?.isRetryable === true;
}

/**
 * Whether a backend refused an embedding request because it names no model. The texts may be
 * meant for this backend alone, such as a local one, so the next one must not get them.
 */
function isMissingModel(error: unknown, request: IREmbedRequest): boolean {
  const { name, validationDetails } = (error ?? {}) as {
    name?: unknown;
    validationDetails?: ({ field?: unknown } | null | undefined)[];
  };
  return (
    !request.parameters?.model &&
    name === 'ValidationError' &&
    Array.isArray(validationDetails) &&
    validationDetails.some((detail) => detail?.field === 'parameters.model')
  );
}

/**
 * The default `countAsFailure`: every failure counts toward the breaker except a
 * backend saying it is warming up (`MODEL_LOADING`). Works for a thrown error
 * and for the `{ code, message }` payload of an in-band stream error chunk.
 */
function defaultCountAsFailure(error: unknown): boolean {
  const { code } = (decisiveFailure(error) ?? {}) as { code?: unknown };
  return code !== ErrorCode.MODEL_LOADING;
}

/**
 * One call running against a backend (a unary call until it settles; a stream
 * until it ends, fails, or is abandoned).
 *
 * The router hands the adapter {@link InFlightCall.signal} rather than the
 * caller's own, so that `unregister(name, { abort: true })` has something to
 * abort. It follows the caller's signal, so the caller keeps its own control.
 */
interface InFlightCall {
  readonly controller: AbortController;
  readonly signal: AbortSignal;
  readonly requestId: string | undefined;
  /** Set when the call was cut by `unregister({ abort: true })`. */
  revocation?: DOMException;
  /** Detach from the caller's signal. */
  release: () => void;
}

/**
 * Internal backend state tracking.
 */
interface BackendState {
  adapter: BackendAdapter;
  isHealthy: boolean;
  lastHealthCheck?: number;
  circuitBreakerState: 'closed' | 'open' | 'half-open';
  consecutiveFailures: number;
  circuitOpenedAt?: number;
  /**
   * Timestamps (ms) of recent counted failures, pruned to the policy's
   * `window`. Only maintained for a backend whose policy sets a window; empty
   * otherwise. Forgotten whenever the breaker closes or is reset.
   */
  failureTimes: number[];
  /**
   * Handle of the pending open -> half-open transition scheduled by
   * {@link Router.openCircuitBreaker}, held so the transition can be
   * cancelled.
   *
   * A breaker that stops being open -- closed by hand, reset, replaced,
   * unregistered, or opened again with a fresh rest period -- must not leave
   * an earlier timer armed. An armed timer from a previous open fires against
   * whatever the breaker looks like when it arrives, which cuts a later rest
   * period short, and it keeps this state object (and the adapter it names)
   * reachable after the backend has left the router.
   */
  circuitTimer?: ReturnType<typeof setTimeout>;
  /**
   * Rest period of the *current* open, in milliseconds.
   *
   * Recorded by {@link Router.openCircuitBreaker} so that the elapsed-time
   * check in `checkCircuitBreaker` honours the same period the recovery timer
   * was armed with. Before this existed the check read only the router-wide
   * timeout, so an explicit `openCircuitBreaker(name, timeoutMs)` rested for
   * `min(timeoutMs, circuitBreakerTimeout)` -- never longer than the default.
   */
  circuitRestMs?: number;
  /** Per-backend overrides given at `register()`; they belong to the name. */
  options?: BackendRegistrationOptions;
  /**
   * Calls currently running against this backend (unary calls until they
   * settle; a stream until it ends, fails, or is abandoned).
   */
  inFlight: number;
  /** The calls counted in `inFlight`, kept so `unregister({ abort })` can reach them. */
  calls: Set<InFlightCall>;
  /**
   * Set when the backend has been unregistered. A detached state is owned by
   * the calls still holding it and by nobody else: their outcome is not
   * accounted, and must not open a breaker -- `openCircuitBreaker(name)`
   * resolves by *name*, so a late failure would otherwise land on whatever was
   * registered under that name next.
   */
  detached: boolean;
  /** Resolvers waiting for `inFlight` to reach zero (`unregister` with `drain`). */
  idleWaiters: Array<() => void>;
  latencies: number[];
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  totalCost: number;
  /** Successful requests whose cost was known; `totalCost` has only those. */
  pricedRequests: number;
}

/**
 * Mutable view of RouterConfig.
 *
 * `RouterConfig`'s fields are `readonly` for consumers, but the router owns
 * its config object and must be able to walk back a setting that has become
 * invalid — currently `defaultBackend`, when the backend it names is
 * unregistered. The router keeps a single config object and exposes it as
 * the readonly `config` property, so `config` (and `metadata.config`, which
 * is the same object) always reflects the live configuration.
 */
type MutableRouterConfig = {
  -readonly [K in keyof RouterConfig]: RouterConfig[K];
};

/**
 * Chunk types that carry model output, or end the stream, and therefore
 * commit the router to the backend that produced them.
 *
 * Everything else -- `start`, `metadata` -- is preamble that a consumer
 * cannot render, so it can be held back for as long as failing the stream
 * over to another backend is still possible.
 */
const COMMITTING_CHUNK_TYPES: ReadonlySet<StreamChunkType> = new Set<StreamChunkType>([
  'content',
  'tool_use',
  'done',
  'error',
]);

/**
 * Upper bound on preamble chunks held back while streaming fallback is still
 * possible.
 *
 * Events of the provider, such as the thinking of Claude, do not count: there is one for each
 * few words. A backend that emits more than this before its first token is malformed;
 * rather than buffer without bound, the router flushes what it has, gives up
 * the option to fail over, and streams straight through.
 */
const MAX_HELD_STREAM_CHUNKS = 32;

// ============================================================================
// Router Implementation
// ============================================================================

/** Backends can throw anything. What is not an Error has no classification. */
function asError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(String(thrown));
}

/** Tells the caller which backend is tried next, and what it takes over from. */
type AttemptReporter = (
  backend: string,
  failover?: { readonly from: string | undefined; readonly errors: readonly unknown[] }
) => void;

/**
 * The code of the first of these errors that has one: thrown, or in an error chunk. Only
 * codes that we know, because a provider can put any text there.
 */
function failureCode(errors: readonly unknown[]): ErrorCode {
  for (const error of errors) {
    const { code, name, details } = (error ?? {}) as {
      code?: unknown;
      name?: unknown;
      details?: { errorCode?: unknown };
    };
    for (const candidate of [details?.errorCode, code, name]) {
      if (candidate === 'TimeoutError') {
        return ErrorCode.PROVIDER_TIMEOUT;
      }
      if (typeof candidate === 'string' && Object.hasOwn(ErrorCode, candidate)) {
        return candidate as ErrorCode;
      }
    }
  }
  return ErrorCode.UNKNOWN_ERROR;
}

/**
 * A retryable `PROVIDER_TIMEOUT` for a plain `TimeoutError` of a backend, as `Bridge` makes it
 * (#626). At the end of the caller's own signal, the error stays as it is.
 */
const timeoutOf = (error: unknown, signal: AbortSignal | undefined): unknown =>
  signal?.aborted ? error : classifyTimeout(error, undefined);

/** See {@link BackendCallOptions.onBackendEvent}. */
function attemptReporter(request: IRChatRequest, options?: BackendCallOptions): AttemptReporter {
  const listener = options?.onBackendEvent;
  if (!listener) {
    return () => {};
  }
  const requestId = request.metadata?.requestId;
  const send = (event: BackendEvent): void => {
    try {
      listener(event);
    } catch {
      // A listener cannot fail the request.
    }
  };
  return (backend, failover) => {
    const base = { timestamp: Date.now(), requestId, backend };
    if (failover) {
      send({
        ...base,
        type: BridgeEventType.BACKEND_FAILOVER,
        previousBackend: failover.from,
        reason: failureCode(failover.errors),
      });
    }
    send({ ...base, type: BridgeEventType.BACKEND_SELECTED });
  };
}

/**
 * Router manages multiple backend adapters with intelligent routing.
 */
export class Router implements IRouter {
  readonly metadata: AdapterMetadata;
  readonly config: RouterConfig;

  /** Same object as `config`, typed mutably for router-owned updates. */
  private readonly mutableConfig: MutableRouterConfig;

  private backends: Map<string, BackendState> = new Map();
  /** Abort errors minted by `unregister({ abort: true })`; see {@link Router.isRevocation}. */
  private readonly revocations = new WeakSet<DOMException>();
  private readonly callHook = createHookCaller('Router');
  private modelMapping: Map<string, string> = new Map(); // model -> backend (for routing)
  private modelTranslationMapping: Map<string, string> = new Map(); // model -> model (for translation)
  private backendTranslationMappings: Map<string, Map<string, string>> = new Map(); // backend -> (model -> model)
  private modelPatterns: ModelPatternMapping[] = [];
  private fallbackChain: string[] = [];
  private roundRobinIndex = 0;
  private healthCheckInterval?: NodeJS.Timeout;
  /**
   * Discovered capabilities per adapter *instance* (#127). Keyed on the
   * adapter rather than the registered name so `replace()` and
   * `unregister()` need no cache bookkeeping: a replacement is a different
   * object and is discovered afresh, a removed adapter is collectable.
   */
  private capabilityCache: WeakMap<BackendAdapter, { caps: IRCapabilities; at: number }> =
    new WeakMap();

  // Stats
  private stats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    totalFallbacks: 0,
    parallelRequests: 0,
    sinceTimestamp: Date.now(),
  };

  constructor(config: Partial<RouterConfig> = {}) {
    if (
      config.circuitBreakerWindow !== undefined &&
      !(Number.isFinite(config.circuitBreakerWindow) && config.circuitBreakerWindow > 0)
    ) {
      throw new AdapterError({
        code: ErrorCode.INVALID_PARAMETERS,
        message: `circuitBreakerWindow must be a positive number of milliseconds, got ${config.circuitBreakerWindow}`,
        isRetryable: false,
        provenance: { router: 'router' },
      });
    }
    this.mutableConfig = {
      routingStrategy: config.routingStrategy ?? 'explicit',
      fallbackStrategy: config.fallbackStrategy ?? 'sequential',
      defaultBackend: config.defaultBackend,
      healthCheckInterval: config.healthCheckInterval ?? 0,
      enableCircuitBreaker: config.enableCircuitBreaker ?? false,
      circuitBreakerThreshold: config.circuitBreakerThreshold ?? 5,
      circuitBreakerTimeout: config.circuitBreakerTimeout ?? 60000,
      circuitBreakerWindow: config.circuitBreakerWindow,
      trackLatency: config.trackLatency ?? true,
      trackCost: config.trackCost ?? false,
      capabilityBasedRouting: config.capabilityBasedRouting ?? false,
      optimization: config.optimization ?? 'balanced',
      optimizationWeights: config.optimizationWeights,
      capabilityCacheDuration: config.capabilityCacheDuration ?? 3600000, // 1 hour
      customRouter: config.customRouter,
      customFallback: config.customFallback,
      onWarning: config.onWarning,
      modelTranslation: config.modelTranslation ?? {
        strategy: 'hybrid',
        warnOnDefault: true,
        strictMode: false,
      },
    };
    this.config = this.mutableConfig;

    this.metadata = {
      name: 'router',
      version: '1.0.0',
      provider: 'Universal Router',
      capabilities: {
        streaming: true,
        multiModal: true,
        tools: true,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
        splitsEmbeddings: true,
      },
      config: this.config as Record<string, unknown>,
    };

    // Start health checking if enabled
    if (this.config.healthCheckInterval && this.config.healthCheckInterval > 0) {
      this.startHealthChecking();
    }
  }

  // ==========================================================================
  // Format Conversion (Not Applicable for Router)
  // ==========================================================================

  /**
   * Convert IR request to provider format.
   * Not applicable for Router - use the specific backend adapter instead.
   */
  fromIR(_request: IRChatRequest): unknown {
    throw new Error('fromIR() not applicable for Router - route to a specific backend first');
  }

  /**
   * Convert provider response to IR format.
   * Not applicable for Router - use the specific backend adapter instead.
   */
  toIR(_response: unknown, _originalRequest: IRChatRequest, _latencyMs: number): IRChatResponse {
    throw new Error('toIR() not applicable for Router - route to a specific backend first');
  }

  // ==========================================================================
  // Backend Management
  // ==========================================================================

  /**
   * Register a backend adapter under a name that is not yet in use.
   *
   * Registering is deliberately strict: a duplicate name is almost always a
   * double-initialization bug, not an intent to reconfigure. To swap the
   * adapter behind a name that already exists — the API-key-rotation case —
   * use {@link Router.replace}.
   */
  register(name: string, adapter: BackendAdapter, options?: BackendRegistrationOptions): Router {
    this.validateRegistrationOptions(name, adapter, options);

    if (this.backends.has(name)) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' is already registered (use replace() to swap its adapter)`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    this.backends.set(name, {
      adapter,
      isHealthy: true,
      circuitBreakerState: 'closed',
      consecutiveFailures: 0,
      failureTimes: [],
      options: options?.circuitBreaker
        ? { circuitBreaker: { ...options.circuitBreaker } }
        : undefined,
      inFlight: 0,
      calls: new Set(),
      detached: false,
      idleWaiters: [],
      latencies: [],
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      totalCost: 0,
      pricedRequests: 0,
    });

    return this;
  }

  /**
   * Replace the adapter registered under an existing name.
   *
   * This is the supported way to change a backend's configuration in place —
   * a rotated API key, a new base URL, a different default model — without
   * removing it from the router. Everything that refers to the backend *by
   * name* keeps working untouched: registration order, the fallback chain,
   * model mappings, model patterns and backend-specific translation
   * mappings. (An unregister/register round trip loses all of that, which is
   * why it is not a substitute.)
   *
   * State handling is split deliberately:
   *
   * - **Carried over** — `totalRequests`, `successfulRequests`,
   *   `failedRequests`, `latencies`, `totalCost`. These are a cumulative
   *   accounting record of the traffic this router sent to this logical
   *   backend. `totalCost` in particular is money already spent; zeroing it
   *   on a credential change would silently corrupt spend tracking.
   * - **Reset** — `isHealthy`, `circuitBreakerState`, `consecutiveFailures`,
   *   `circuitOpenedAt`, `lastHealthCheck`. These are a live judgement about
   *   a configuration that no longer exists, and are stale by construction
   *   the moment it is replaced. Keeping them would defeat the motivating
   *   use case: an expired key produces auth failures, the failures trip the
   *   breaker, and a breaker left open would keep refusing the *new*,
   *   working key until `circuitBreakerTimeout` elapsed — or, if this is the
   *   only backend, fail every request outright.
   *
   * - **Kept** — the per-backend options given to {@link Router.register}
   *   (`circuitBreaker` overrides). They are policy about the *name*, not a
   *   verdict about the adapter, so a rotated key does not silently change
   *   how tolerant the router is of that backend.
   *
   * Callers who want a genuinely fresh slate can follow this with
   * {@link Router.resetStats}.
   *
   * @throws AdapterError ROUTING_FAILED if `name` is not registered.
   */
  replace(name: string, adapter: BackendAdapter): Router {
    // The replacement's own recommended breaker policy takes over from the old
    // adapter's, so it must be as valid as one given to register().
    this.validatePolicy(name, adapter.metadata.circuitBreaker, 'adapter metadata ');
    const state = this.backends.get(name);
    if (!state) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' is not registered (use register() to add it)`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // Swap the adapter, keeping the accounting counters on the same state
    // object so registration order and cumulative stats survive.
    state.adapter = adapter;

    // The health/circuit-breaker verdict described the old configuration --
    // including any half-open transition still pending from it, which would
    // otherwise fire against the replacement's own breaker.
    this.clearCircuitTimer(state);
    state.isHealthy = true;
    state.circuitBreakerState = 'closed';
    state.consecutiveFailures = 0;
    state.failureTimes = [];
    state.circuitOpenedAt = undefined;
    state.circuitRestMs = undefined;
    state.lastHealthCheck = undefined;

    return this;
  }

  /**
   * Unregister a backend adapter, together with every routing rule that
   * refers to it.
   *
   * Removing a backend is always allowed, including the last one: a router
   * with no backends is a valid transient state — it is also the state of a
   * freshly constructed `new Router()` — and it surfaces as a routing error
   * on the next request, which is the right error at the right time. An app
   * whose only provider was just disconnected is in exactly that state.
   *
   * If the removed backend was `config.defaultBackend`, that setting is
   * cleared (it can no longer be honoured) and a `routing-config-changed`
   * warning is emitted through {@link RouterConfig.onWarning} so the change
   * is not silent.
   *
   * **Requests already in flight** run to their natural end -- `unregister()`
   * is not cancellation. The call holds the adapter it was started on, so an
   * `execute()` resolves and a stream keeps yielding. From the moment this
   * returns, no new request is routed to the name, the recovery timer is
   * cancelled, and the in-flight call's outcome is **not accounted** (no
   * counters, no breaker): the backend is gone, so its late result must not
   * land on an object nobody can read, nor trip the breaker of a different
   * backend registered under the same name later.
   *
   * If the answer must not be *delivered* (revocation), pass `{ abort: true }`:
   * every call in flight on the backend is aborted (the router gives each its
   * own `AbortSignal`, linked to the caller's), `adapter.cancel?.(requestId)`
   * is called for it, and the caller receives an `AbortError` -- without
   * failing over to another backend. Only the transport can guarantee the far
   * side really stops; the caller is released either way.
   *
   * With `{ drain: true | timeoutMs }` the backend is still removed
   * synchronously, but a promise is returned that settles once in-flight calls
   * (streams included) have finished, or the timeout passed. See
   * {@link UnregisterOptions}.
   *
   * @throws AdapterError ROUTING_FAILED if `name` is not registered
   *   (synchronously, with or without `drain`).
   */
  unregister(name: string, options?: { readonly drain?: false; readonly abort?: boolean }): Router;
  unregister(
    name: string,
    options: { readonly drain: true | number; readonly abort?: boolean }
  ): Promise<UnregisterResult>;
  unregister(name: string, options?: UnregisterOptions): Router | Promise<UnregisterResult>;
  unregister(name: string, options?: UnregisterOptions): Router | Promise<UnregisterResult> {
    const removed = this.backends.get(name);
    if (!removed) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' is not registered`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // A pending half-open transition belongs to a backend that no longer
    // exists. Cancelling it drops the router's last reference to the removed
    // state -- and to the adapter it names -- rather than holding both until
    // the timer expires.
    this.clearCircuitTimer(removed);

    const drain = options?.drain;
    const abort = options?.abort;
    if (abort !== undefined && typeof abort !== 'boolean') {
      throw new AdapterError({
        code: ErrorCode.INVALID_PARAMETERS,
        message: `unregister('${name}'): abort must be a boolean, got ${String(abort)}`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }
    if (typeof drain === 'number' && !(Number.isFinite(drain) && drain >= 0)) {
      throw new AdapterError({
        code: ErrorCode.INVALID_PARAMETERS,
        message: `unregister('${name}'): drain timeout must be a non-negative number of milliseconds, got ${drain}`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // From here on the state belongs to the calls still holding it.
    removed.detached = true;
    this.backends.delete(name);

    // Drop routing rules that now point at a backend that no longer exists.
    // Every setter validates that the backends it names are registered, so
    // leaving these behind would break that invariant -- and a later
    // register() of a *different* adapter under the same name would silently
    // inherit the removed backend's routing rules and translation mappings.
    this.fallbackChain = this.fallbackChain.filter((backend) => backend !== name);
    this.modelPatterns = this.modelPatterns.filter((pattern) => pattern.backend !== name);
    this.backendTranslationMappings.delete(name);
    for (const [model, backend] of this.modelMapping.entries()) {
      if (backend === name) {
        this.modelMapping.delete(model);
      }
    }

    // The default backend can no longer be honoured -- clear it rather than
    // refusing to remove the backend.
    if (this.config.defaultBackend === name) {
      this.mutableConfig.defaultBackend = undefined;

      this.warn(
        createWarning(
          'routing-config-changed',
          `Backend '${name}' was unregistered while it was the router's defaultBackend; defaultBackend has been cleared`,
          {
            field: 'config.defaultBackend',
            originalValue: name,
            transformedValue: undefined,
            source: this.metadata.name,
          }
        )
      );
    }

    // Revocation last, once the routing state is consistent: aborting settles
    // callers, whose continuations must find the backend already gone.
    if (abort === true) {
      this.revokeCalls(name, removed);
    }

    if (drain === undefined || drain === false) {
      return this;
    }
    return this.waitForIdle(removed, drain === true ? undefined : drain);
  }

  /**
   * Resolve once `state` has no call in flight, or after `timeoutMs`.
   *
   * Holds the state directly: the backend is already out of the map, and
   * draining must not depend on being able to look it up.
   */
  private waitForIdle(state: BackendState, timeoutMs?: number): Promise<UnregisterResult> {
    if (state.inFlight === 0) {
      return Promise.resolve({ drained: true, inFlight: 0 });
    }

    return new Promise<UnregisterResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      const onIdle = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        resolve({ drained: true, inFlight: 0 });
      };
      state.idleWaiters.push(onIdle);

      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          state.idleWaiters = state.idleWaiters.filter((waiter) => waiter !== onIdle);
          resolve({ drained: false, inFlight: state.inFlight });
        }, timeoutMs);
      }
    });
  }

  /**
   * Mark a call as running against `state`, and give it the signal the adapter
   * will see. Pair with {@link Router.endCall}.
   *
   * The signal follows `callerSignal` (an already-aborted one is honoured at
   * once, with its reason) and additionally fires when the backend is
   * unregistered with `{ abort: true }`.
   */
  private beginCall(
    state: BackendState,
    requestId: string | undefined,
    callerSignal?: AbortSignal
  ): InFlightCall {
    const controller = new AbortController();
    let release = (): void => undefined;
    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort(callerSignal.reason);
      } else {
        const onAbort = (): void => controller.abort(callerSignal.reason);
        callerSignal.addEventListener('abort', onAbort, { once: true });
        release = () => callerSignal.removeEventListener('abort', onAbort);
      }
    }
    const call: InFlightCall = { controller, signal: controller.signal, requestId, release };
    state.calls.add(call);
    state.inFlight++;
    return call;
  }

  /** Mark a call as finished, releasing anyone draining the backend. */
  private endCall(state: BackendState, call: InFlightCall): void {
    call.release();
    state.calls.delete(call);
    state.inFlight--;
    if (state.inFlight === 0 && state.idleWaiters.length > 0) {
      const waiters = state.idleWaiters;
      state.idleWaiters = [];
      for (const waiter of waiters) {
        waiter();
      }
    }
  }

  /**
   * Cut every call running against a backend that has just been unregistered:
   * abort its signal with an `AbortError`, then tell the adapter's far side via
   * `cancel(requestId, reason)` (best effort, never throws).
   */
  private revokeCalls(name: string, state: BackendState): void {
    for (const call of [...state.calls]) {
      if (call.revocation) {
        continue;
      }
      const reason = new DOMException(`Backend '${name}' was unregistered`, 'AbortError');
      call.revocation = reason;
      this.revocations.add(reason);
      call.controller.abort(reason);
      if (call.requestId !== undefined && typeof state.adapter.cancel === 'function') {
        try {
          Promise.resolve(state.adapter.cancel(call.requestId, reason)).catch(() => undefined);
        } catch {
          // Best effort by contract: the signal has already settled the caller.
        }
      }
    }
  }

  /**
   * True for the abort error a revoked call surfaces. Such an error ends the
   * request: it is never failed over to another backend.
   */
  private isRevocation(error: unknown): boolean {
    return error instanceof DOMException && this.revocations.has(error);
  }

  /**
   * Settle with `work`, or with the abort error the moment the call is revoked
   * -- whichever comes first. An adapter that ignores its signal still cannot
   * hold a revoked caller hostage; its late result is dropped.
   */
  private raceRevocation<T>(call: InFlightCall, work: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        if (call.revocation) {
          reject(call.revocation);
        }
      };
      call.signal.addEventListener('abort', onAbort, { once: true });
      if (call.revocation) {
        onAbort();
      }
      work.then(resolve, reject).finally(() => call.signal.removeEventListener('abort', onAbort));
    });
  }

  /**
   * Iterate `source` until it ends or the call is revoked. A revoked call ends
   * by throwing its abort error, and a chunk the backend produced after the cut
   * is never delivered -- even from an adapter that ignores its signal.
   */
  private async *revocable<T>(
    call: InFlightCall,
    source: AsyncIterable<T>
  ): AsyncGenerator<T, void, undefined> {
    const iterator = source[Symbol.asyncIterator]();
    try {
      for (;;) {
        let next: IteratorResult<T>;
        try {
          next = await this.raceRevocation(call, iterator.next());
        } catch (error) {
          throw call.revocation ?? error;
        }
        if (call.revocation) {
          throw call.revocation;
        }
        if (next.done) {
          return;
        }
        yield next.value;
      }
    } finally {
      // A revoked source may be blocked inside next(); awaiting its return()
      // would queue behind that and hang.
      if (call.revocation) {
        void Promise.resolve(iterator.return?.()).catch(() => undefined);
      } else {
        await iterator.return?.();
      }
    }
  }

  /**
   * Reject circuit-breaker policies that could never behave, before anything
   * is registered: the `register()` override and the adapter's own
   * recommendation alike. A threshold of 0 would open on the first success; a
   * fractional one is unreachable by an integer count.
   */
  private validateRegistrationOptions(
    name: string,
    adapter: BackendAdapter,
    options?: BackendRegistrationOptions
  ): void {
    this.validatePolicy(name, options?.circuitBreaker, '');
    this.validatePolicy(name, adapter.metadata.circuitBreaker, 'adapter metadata ');
  }

  private validatePolicy(
    name: string,
    breaker: Partial<BackendCircuitBreakerOptions> | undefined,
    origin: string
  ): void {
    if (!breaker) {
      return;
    }

    const problem =
      breaker.threshold !== undefined &&
      !(Number.isInteger(breaker.threshold) && breaker.threshold >= 1)
        ? `circuitBreaker.threshold must be a positive integer, got ${breaker.threshold}`
        : breaker.timeout !== undefined &&
            !(Number.isFinite(breaker.timeout) && breaker.timeout >= 0)
          ? `circuitBreaker.timeout must be a non-negative number of milliseconds, got ${breaker.timeout}`
          : breaker.window !== undefined && !(Number.isFinite(breaker.window) && breaker.window > 0)
            ? `circuitBreaker.window must be a positive number of milliseconds, got ${breaker.window}`
            : breaker.countAsFailure !== undefined && typeof breaker.countAsFailure !== 'function'
              ? 'circuitBreaker.countAsFailure must be a function'
              : undefined;

    if (problem !== undefined) {
      throw new AdapterError({
        code: ErrorCode.INVALID_PARAMETERS,
        message: `Backend '${name}': ${origin}${problem}`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }
  }

  /**
   * The circuit-breaker policy in force for a backend, resolved field by field:
   * the `register()` override, then the adapter's own recommendation
   * ({@link AdapterMetadata.circuitBreaker}), then the router-wide config, then
   * the built-in default. `source` records which layer won each field.
   *
   * The adapter layer is read from the adapter currently registered, so
   * `replace()` hands the name the replacement's recommendation.
   */
  private breakerPolicy(state: BackendState): EffectiveCircuitBreakerPolicy {
    const override = state.options?.circuitBreaker;
    const advice = state.adapter.metadata.circuitBreaker;

    const layered = <K extends 'threshold' | 'timeout' | 'window' | 'countAsFailure'>(
      key: K,
      fromRouter: BackendCircuitBreakerOptions[K]
    ): [BackendCircuitBreakerOptions[K], CircuitBreakerPolicySource] =>
      override?.[key] !== undefined
        ? [override[key], 'register']
        : advice?.[key] !== undefined
          ? [advice[key], 'adapter']
          : [fromRouter, 'router'];

    const [threshold, thresholdSource] = layered(
      'threshold',
      this.config.circuitBreakerThreshold ?? 5
    );
    const [timeout, timeoutSource] = layered('timeout', this.config.circuitBreakerTimeout ?? 60000);
    const [window, windowSource] = layered('window', this.config.circuitBreakerWindow);
    const [countAsFailure, countSource] = layered('countAsFailure', defaultCountAsFailure);

    return {
      enabled: override?.enabled ?? this.config.enableCircuitBreaker ?? false,
      threshold: threshold as number,
      timeout: timeout as number,
      window,
      countAsFailure: countAsFailure as (error: unknown) => boolean,
      source: {
        enabled: override?.enabled !== undefined ? 'register' : 'router',
        threshold: thresholdSource,
        timeout: timeoutSource,
        window: windowSource,
        countAsFailure: countSource,
      },
    };
  }

  /**
   * Get a registered backend adapter.
   */
  get(name: string): BackendAdapter | undefined {
    return this.backends.get(name)?.adapter;
  }

  /**
   * Check if backend is registered.
   */
  has(name: string): boolean {
    return this.backends.has(name);
  }

  /**
   * List all registered backend names.
   */
  listBackends(): readonly string[] {
    return Array.from(this.backends.keys());
  }

  /**
   * Get information about all or specific backend.
   */
  getBackendInfo(): BackendInfo[];
  getBackendInfo(name: string): BackendInfo | undefined;
  getBackendInfo(name?: string): BackendInfo | BackendInfo[] | undefined {
    if (name !== undefined) {
      const state = this.backends.get(name);
      if (!state) {
        return undefined;
      }
      return this.createBackendInfo(name, state);
    }

    const infos: BackendInfo[] = [];
    for (const [backendName, state] of this.backends.entries()) {
      infos.push(this.createBackendInfo(backendName, state));
    }
    return infos;
  }

  // ==========================================================================
  // Routing Configuration
  // ==========================================================================

  /**
   * Set fallback chain for sequential failover.
   */
  setFallbackChain(chain: readonly string[]): Router {
    // Validate all backends exist
    for (const name of chain) {
      if (!this.backends.has(name)) {
        throw new AdapterError({
          code: ErrorCode.ROUTING_FAILED,
          message: `Backend '${name}' in fallback chain is not registered`,
          isRetryable: false,
          provenance: { router: this.metadata.name },
        });
      }
    }
    this.fallbackChain = [...chain];
    return this;
  }

  /**
   * Get current fallback chain.
   */
  getFallbackChain(): readonly string[] {
    return this.fallbackChain;
  }

  /**
   * Set model to backend mapping.
   */
  setModelMapping(mapping: ModelMapping): Router {
    this.modelMapping.clear();
    for (const [model, backend] of Object.entries(mapping)) {
      if (!this.backends.has(backend)) {
        throw new AdapterError({
          code: ErrorCode.ROUTING_FAILED,
          message: `Backend '${String(backend)}' in model mapping is not registered`,
          isRetryable: false,
          provenance: { router: this.metadata.name },
        });
      }
      this.modelMapping.set(model, backend);
    }
    return this;
  }

  /**
   * Get current model mapping.
   */
  getModelMapping(): ModelMapping {
    const mapping: ModelMapping = {};
    for (const [model, backend] of this.modelMapping.entries()) {
      mapping[model] = backend;
    }
    return mapping;
  }

  /**
   * Set model name translation mapping (for fallback scenarios).
   * Maps source model names to target model names.
   *
   * @example
   * ```typescript
   * router.setModelTranslationMapping({
   *   'gpt-4': 'claude-3-5-sonnet-20241022',
   *   'gpt-3.5-turbo': 'claude-3-5-haiku-20241022'
   * });
   * ```
   */
  setModelTranslationMapping(mapping: ModelMapping): Router {
    this.modelTranslationMapping.clear();
    for (const [sourceModel, targetModel] of Object.entries(mapping)) {
      this.modelTranslationMapping.set(sourceModel, targetModel);
    }
    return this;
  }

  /**
   * Get current model translation mapping.
   */
  getModelTranslationMapping(): ModelMapping {
    const mapping: ModelMapping = {};
    for (const [source, target] of this.modelTranslationMapping.entries()) {
      mapping[source] = target;
    }
    return mapping;
  }

  /**
   * Set backend-specific model translation mapping.
   * This takes priority over global model translation mapping.
   *
   * @example
   * ```typescript
   * router.setBackendTranslationMapping('anthropic', {
   *   'gpt-4': 'claude-3-5-sonnet-20241022',
   *   'gpt-3.5-turbo': 'claude-3-5-haiku-20241022'
   * });
   * ```
   */
  setBackendTranslationMapping(backendName: string, mapping: ModelMapping): Router {
    // Validate backend exists
    if (!this.backends.has(backendName)) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${backendName}' is not registered`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // Create or get existing backend mapping
    let backendMapping = this.backendTranslationMappings.get(backendName);
    if (!backendMapping) {
      backendMapping = new Map();
      this.backendTranslationMappings.set(backendName, backendMapping);
    }

    // Clear and populate mapping
    backendMapping.clear();
    for (const [sourceModel, targetModel] of Object.entries(mapping)) {
      backendMapping.set(sourceModel, targetModel);
    }

    return this;
  }

  /**
   * Get backend-specific model translation mapping.
   */
  getBackendTranslationMapping(backendName: string): ModelMapping {
    const backendMapping = this.backendTranslationMappings.get(backendName);
    if (!backendMapping) {
      return {};
    }

    const mapping: ModelMapping = {};
    for (const [source, target] of backendMapping.entries()) {
      mapping[source] = target;
    }
    return mapping;
  }

  /**
   * Clear all model translation mappings.
   *
   * @returns This router for chaining
   */
  clearModelTranslationMapping(): Router {
    this.modelTranslationMapping.clear();
    return this;
  }

  /**
   * Clear backend-specific model translation mappings.
   *
   * @param backendName Optional backend name to clear. If not provided, clears all.
   * @returns This router for chaining
   */
  clearBackendTranslationMapping(backendName?: string): Router {
    if (backendName) {
      const backendMapping = this.backendTranslationMappings.get(backendName);
      if (backendMapping) {
        backendMapping.clear();
      }
    } else {
      for (const mapping of this.backendTranslationMappings.values()) {
        mapping.clear();
      }
    }
    return this;
  }

  /**
   * Set model pattern mappings.
   */
  setModelPatterns(patterns: readonly ModelPatternMapping[]): Router {
    // Validate all backends exist
    for (const pattern of patterns) {
      if (!this.backends.has(pattern.backend)) {
        throw new AdapterError({
          code: ErrorCode.ROUTING_FAILED,
          message: `Backend '${pattern.backend}' in model pattern is not registered`,
          isRetryable: false,
          provenance: { router: this.metadata.name },
        });
      }
    }
    this.modelPatterns = [...patterns];
    return this;
  }

  /**
   * Get current model patterns.
   */
  getModelPatterns(): readonly ModelPatternMapping[] {
    return this.modelPatterns;
  }

  // ==========================================================================
  // Routing Operations
  // ==========================================================================

  /**
   * Select backend for a request.
   */
  async selectBackend(request: IRChatRequest, preferredBackend?: string): Promise<string> {
    const context: RoutingContext = {
      stats: this.getStats(),
      metadata: request.metadata?.custom ?? {},
      preferredBackend,
    };

    // Try explicit preference first
    if (preferredBackend && this.isChatBackendAvailable(preferredBackend)) {
      return preferredBackend;
    }

    // Try capability-based routing if enabled
    if (this.config.capabilityBasedRouting) {
      const capabilityBackend = await this.selectBackendByCapabilities(request);
      if (capabilityBackend) {
        return capabilityBackend;
      }
    }

    // Apply routing strategy
    const strategy = this.config.routingStrategy ?? 'explicit';
    let selectedBackend: string | null = null;

    switch (strategy) {
      case 'explicit':
        selectedBackend = this.routeExplicit(preferredBackend);
        break;

      case 'model-based':
        selectedBackend = this.routeByModel(request);
        break;

      case 'cost-optimized':
        selectedBackend = this.routeByCost(request);
        break;

      case 'latency-optimized':
        selectedBackend = this.routeByLatency();
        break;

      case 'round-robin':
        selectedBackend = this.routeRoundRobin();
        break;

      case 'random':
        selectedBackend = this.routeRandom();
        break;

      case 'custom':
        if (this.config.customRouter) {
          selectedBackend = await this.config.customRouter(
            request,
            this.getAvailableBackends(),
            context
          );
        }
        break;
    }

    // Fallback to default backend
    // (A decision-only default is skipped: it cannot serve chat.)
    if (
      !selectedBackend &&
      this.config.defaultBackend &&
      !this.isDecisionOnly(this.config.defaultBackend)
    ) {
      selectedBackend = this.config.defaultBackend;
    }

    // A named preference that could not be honoured is a *substitution*, and
    // `fallbackStrategy: 'none'` ("fail immediately") is the caller opting out
    // of exactly that. Before this guard, an open circuit made the named
    // backend fail `isBackendAvailable()`, `routeExplicit()` returned null,
    // and the final-fallback branch below served the request from whichever
    // backend happened to be registered first -- silently, successfully, and
    // with no signal that the destination had changed (#134).
    //
    // The guard is deliberately limited to a named preference. When the caller
    // named nothing there is no substitution to refuse: the branch below is
    // simply how a router without a `defaultBackend` resolves at all, and
    // suppressing it there would leave a single-backend `'none'` router unable
    // to route anything.
    const refusesSubstitution =
      this.config.fallbackStrategy === 'none' && preferredBackend !== undefined;

    // Final fallback: first available backend
    if (!selectedBackend && !refusesSubstitution) {
      const available = this.getAvailableBackends();
      selectedBackend = available[0] ?? null;
    }

    if (!selectedBackend) {
      throw new AdapterError({
        code: ErrorCode.NO_BACKEND_AVAILABLE,
        message: 'No available backend for routing',
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    return selectedBackend;
  }

  /**
   * Execute request with automatic backend selection and fallback.
   *
   * An answer with the finish reason `error` is a failure, as in a stream: the next backend is
   * tried. When none of them answers in full, the last such answer is returned.
   *
   * `options.onBackendEvent` is told about each backend that is tried.
   */
  async execute(
    request: IRChatRequest,
    signal?: AbortSignal,
    options?: BackendCallOptions
  ): Promise<IRChatResponse> {
    this.stats.totalRequests++;
    const report = attemptReporter(request, options);

    const preferredBackend = request.metadata?.custom?.backend as string | undefined;
    const attemptedBackends: string[] = [];
    const failedAnswers: IRChatResponse[] = [];

    try {
      // Select primary backend
      const primaryBackend = await this.selectBackend(request, preferredBackend);
      attemptedBackends.push(primaryBackend);
      report(primaryBackend);

      // Translate model for this backend (attaches substitution warnings)
      const translatedRequest = this.applyModelTranslation(request, primaryBackend);

      // Try primary backend
      const response = await this.executeOnBackend(
        primaryBackend,
        translatedRequest,
        signal,
        failedAnswers
      );
      this.stats.successfulRequests++;
      return response;
    } catch (primaryError) {
      // A revoked call is cut, not failed: no other backend answers it.
      if (this.isRevocation(primaryError)) {
        this.stats.failedRequests++;
        throw primaryError;
      }

      // Handle fallback. Nobody waits for the answer of an aborted request.
      if (this.config.fallbackStrategy === 'none' || signal?.aborted) {
        this.countUnanswered(signal);
        const answer = failedAnswers.at(-1);
        if (answer) {
          return answer;
        }
        throw primaryError;
      }

      try {
        const response = await this.executeFallback(
          request,
          attemptedBackends,
          primaryError as AdapterError,
          report,
          signal,
          failedAnswers
        );
        this.stats.successfulRequests++;
        this.stats.totalFallbacks++;
        return response;
      } catch (fallbackError) {
        this.countUnanswered(signal);
        // Nobody could answer in full. The text so far is paid for, so the caller gets it, with
        // its finish reason `error`.
        const answer = failedAnswers.at(-1);
        if (answer && !signal?.aborted && !this.isRevocation(fallbackError)) {
          return answer;
        }
        throw fallbackError;
      }
    }
  }

  /**
   * Execute streaming request with automatic backend selection and fallback.
   *
   * ## Fallback is bounded by what the consumer has already seen
   *
   * Once model output has reached the consumer, no other backend can take
   * over: restarting would duplicate or contradict text the user is already
   * reading. From that point a failure surfaces as an `error` chunk, exactly
   * as it did before this method had fallback at all.
   *
   * *Before* that point nothing is observable, so failing over is both safe
   * and invisible. Chunks that carry no model output (`start`, `metadata`)
   * are therefore held back and flushed the instant the first committing
   * chunk -- `content`, `tool_use` or `done` -- arrives. The buffer never
   * waits on a timer or a chunk count, so it adds nothing to
   * time-to-first-token; it only defers chunks the consumer cannot render
   * anyway. A backend that dies mid-preamble is replaced without the caller
   * ever learning that it existed. See {@link MAX_HELD_STREAM_CHUNKS} for the
   * bound on that buffer.
   *
   * An `error` chunk that arrives before the stream has committed is treated
   * exactly like a thrown error: an in-band failure nobody has seen yet is
   * just as recoverable as an out-of-band one.
   *
   * ## Strategy
   *
   * Streaming fallback is always *sequential*, including under
   * `fallbackStrategy: 'parallel'`. Racing streams would start N generations
   * and abandon N-1 of them -- billable output for no latency gain, given
   * that a stream can only be moved before its first token anyway.
   * `'none'` disables fallback, and `'custom'` consults
   * {@link RouterConfig.customFallback}, both as they do for
   * {@link Router.execute}.
   *
   * An aborted request is never failed over: the caller asked to stop, not
   * for a different backend.
   *
   * `options.onBackendEvent` is told about each backend that is tried.
   */
  async *executeStream(
    request: IRChatRequest,
    signal?: AbortSignal,
    options?: BackendCallOptions
  ): IRChatStream {
    this.stats.totalRequests++;
    const report = attemptReporter(request, options);

    const preferredBackend = request.metadata?.custom?.backend as string | undefined;
    const attemptedBackends: string[] = [];

    let lastError: unknown;
    /** A backend's own error chunk, preferred over a synthesized one. */
    let lastErrorChunk: StreamErrorChunk | undefined;
    let currentBackend: string | null;
    /** Why the next attempt is a failover. Not set for the first one. */
    let failover: Parameters<AttemptReporter>[1];
    /**
     * Highest `sequence` handed to the consumer, so the terminal error chunk
     * continues this stream's numbering instead of restarting at 0 (#120).
     */
    let lastSequence = -1;
    /** Whether a new attempt can help: with one of the backends that failed is enough. */
    let canRetry = false;

    try {
      currentBackend = await this.selectBackend(request, preferredBackend);
    } catch (selectionError) {
      // execute() falls back when selection itself fails, so this does too.
      lastError = selectionError;
      failover = { from: undefined, errors: [selectionError] };
      currentBackend = await this.nextStreamFallbackBackend(
        request,
        attemptedBackends,
        selectionError
      );
    }

    while (currentBackend !== null) {
      const backendName = currentBackend;
      attemptedBackends.push(backendName);
      report(backendName, failover);

      /** Preamble chunks withheld while fallback is still possible. */
      const held: IRStreamChunk[] = [];
      let counted = 0;
      /** True once anything has been yielded to the consumer. */
      let committed = false;
      /** This attempt's in-band error chunk, if it produced one. */
      let attemptErrorChunk: StreamErrorChunk | undefined;

      try {
        // Translate model for this backend (attaches substitution warnings)
        const translatedRequest = this.applyModelTranslation(request, backendName);
        const stream = this.executeStreamOnBackend(backendName, translatedRequest, signal);

        let aborted = false;

        for await (const chunk of stream) {
          // Check AbortSignal before yielding each chunk
          if (signal?.aborted) {
            aborted = true;
            break;
          }

          if (chunk.type === 'error' && !committed) {
            attemptErrorChunk = chunk;
            throw new AdapterError({
              code: ErrorCode.PROVIDER_ERROR,
              message: chunk.error.message,
              isRetryable: true,
              provenance: { router: this.metadata.name, backend: backendName },
            });
          }

          const ofProvider = chunk.type === 'metadata' && chunk.providerMetadata !== undefined;
          if (
            !committed &&
            !COMMITTING_CHUNK_TYPES.has(chunk.type) &&
            (ofProvider || counted < MAX_HELD_STREAM_CHUNKS)
          ) {
            held.push(chunk);
            counted += ofProvider ? 0 : 1;
            continue;
          }

          if (!committed) {
            committed = true;
            for (const heldChunk of held) {
              lastSequence = Math.max(lastSequence, heldChunk.sequence);
              yield heldChunk;
            }
            held.length = 0;
          }

          lastSequence = Math.max(lastSequence, chunk.sequence);
          yield chunk;
        }

        // A stream that produced nothing but preamble still owes the
        // consumer that preamble.
        if (!aborted) {
          for (const heldChunk of held) {
            lastSequence = Math.max(lastSequence, heldChunk.sequence);
            yield heldChunk;
          }
        }

        if (attemptedBackends.length > 1) {
          this.stats.totalFallbacks++;
        }
        if (aborted) {
          this.countUnanswered(signal);
        } else {
          this.stats.successfulRequests++;
        }
        return;
      } catch (thrown) {
        // A revoked stream is cut, not failed: it ends with the abort error and
        // no other backend takes over.
        if (this.isRevocation(thrown)) {
          this.stats.failedRequests++;
          throw thrown;
        }

        const error = timeoutOf(thrown, signal);
        lastError = error;
        lastErrorChunk = attemptErrorChunk;
        failover = { from: backendName, errors: [attemptErrorChunk?.error, error] };
        canRetry =
          !committed &&
          (canRetry ||
            (attemptErrorChunk
              ? attemptErrorChunk.error.details?.retryable === true
              : isRetryableError(error)));

        // A committed stream cannot be moved, and a cancelled request is not
        // a backend failure. Neither may be failed over.
        if (committed || signal?.aborted) {
          break;
        }

        currentBackend = await this.nextStreamFallbackBackend(request, attemptedBackends, error);
      }
    }

    this.countUnanswered(signal);
    // A backend's own error chunk is numbered against the stream *it* produced,
    // whose preamble this router may have withheld or replaced by failing over.
    // Renumber it onto the stream the consumer actually received, so the
    // terminal chunk is contiguous with what came before it (#120).
    const last = lastErrorChunk ?? this.createStreamErrorChunk(lastError);
    yield {
      ...last,
      ...(canRetry && {
        error: { ...last.error, details: { ...last.error.details, retryable: true } },
      }),
      sequence: lastSequence + 1,
    };
  }

  /**
   * Dispatch request to multiple backends in parallel.
   */
  async dispatchParallel(
    request: IRChatRequest,
    options: ParallelDispatchOptions = {},
    signal?: AbortSignal
  ): Promise<ParallelDispatchResult> {
    this.stats.totalRequests++;
    this.stats.parallelRequests++;

    const {
      backends: targetBackends,
      strategy = 'first',
      timeout,
      cancelOnFirstSuccess = true,
      customAggregator,
    } = options;

    if (strategy === 'custom' && typeof customAggregator !== 'function') {
      throw new AdapterError({
        code: ErrorCode.INVALID_REQUEST,
        message: "dispatchParallel strategy 'custom' requires a customAggregator function",
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // Determine which backends to use
    const backendsToUse =
      targetBackends && targetBackends.length > 0
        ? targetBackends.filter((name) => this.isChatBackendAvailable(name))
        : this.getAvailableBackends();

    if (backendsToUse.length === 0) {
      throw new AdapterError({
        code: ErrorCode.NO_BACKEND_AVAILABLE,
        message: 'No available backends for parallel dispatch',
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    const startTime = Date.now();
    const abortController = new AbortController();
    const link = linkSignals(signal, abortController.signal);
    const combinedSignal = link.signal;

    // Create timeout if specified
    let timeoutId: NodeJS.Timeout | undefined;
    if (timeout) {
      // A TimeoutError, so that a leg that was too slow counts as a failure.
      const reason = new DOMException(`No answer within ${timeout} ms`, 'TimeoutError');
      timeoutId = setTimeout(() => abortController.abort(reason), timeout);
    }

    try {
      const promises = backendsToUse.map(async (backendName) => {
        const backendStartTime = Date.now();
        try {
          // Each leg gets the model name its own backend knows (previously the
          // untranslated name went to every backend), with any substitution
          // warning attached, as dispatch() and dispatchStream() do.
          const translatedRequest = this.applyModelTranslation(request, backendName);
          const response = await this.executeOnBackend(
            backendName,
            translatedRequest,
            combinedSignal
          );
          return {
            backend: backendName,
            response,
            latencyMs: Date.now() - backendStartTime,
            success: true,
          };
        } catch (error) {
          return {
            backend: backendName,
            error: error instanceof AdapterError ? error : this.wrapError(error),
            success: false,
          };
        }
      });

      // Not when the first one has answered: the others may go on, and can still be aborted.
      void Promise.all(promises).then(link.release);

      let results: Awaited<(typeof promises)[0]>[];

      if (strategy === 'first') {
        // Return the first *successful* response -- racing on settlement
        // (Promise.race) would abort the whole dispatch if the fastest
        // backend happened to fail, even though a slower backend might
        // still succeed.
        const { winner, settled } = await this.raceFirstSuccess(promises);
        if (cancelOnFirstSuccess && winner) {
          abortController.abort();
        }
        results = winner ? [winner] : settled;
      } else {
        // Wait for all responses
        results = await Promise.all(promises);
      }

      // Process results
      const successful = results.filter((r) => r.success);
      const failed = results
        .filter((r) => !r.success)
        .map((r) => ({
          backend: r.backend,
          error: r.error as AdapterError,
        }));

      if (successful.length === 0) {
        // Every leg failed, and each leg's error is right here - so the
        // composite reports what they actually were rather than asserting
        // retryable (#70). `RouterError` derives the classification.
        throw new RouterError({
          code: ErrorCode.ALL_BACKENDS_FAILED,
          message: `All parallel backends failed: ${failed.map((f) => f.backend).join(', ')}`,
          attemptedBackends: failed.map((f) => f.backend),
          backendErrors: failed.map((f) => f.error),
          provenance: { router: this.metadata.name },
        });
      }

      const allResponses = successful.map((s) => ({
        backend: s.backend,
        response: s.response!,
        latencyMs: s.latencyMs!,
      }));

      let primaryResponse: IRChatResponse | undefined;
      if (strategy === 'custom') {
        // The caller's aggregator sees every successful leg and decides the answer.
        try {
          primaryResponse = await customAggregator!(allResponses);
        } catch (error) {
          throw new AdapterError({
            code: ErrorCode.INTERNAL_ERROR,
            message: `dispatchParallel customAggregator failed: ${error instanceof Error ? error.message : String(error)}`,
            isRetryable: false,
            provenance: { router: this.metadata.name },
            cause: error instanceof Error ? error : undefined,
          });
        }
      } else {
        // 'fastest' picks the lowest-latency success; others take the first
        const primary =
          strategy === 'fastest'
            ? successful.reduce((best, candidate) =>
                (candidate.latencyMs ?? Infinity) < (best.latencyMs ?? Infinity) ? candidate : best
              )
            : successful[0];
        primaryResponse = primary?.response;
      }
      if (!primaryResponse) {
        throw new AdapterError({
          code: ErrorCode.INTERNAL_ERROR,
          message: 'No successful response in parallel dispatch',
          isRetryable: false,
          provenance: { router: this.metadata.name },
        });
      }

      return {
        response: primaryResponse,
        allResponses: strategy === 'all' || strategy === 'custom' ? allResponses : undefined,
        successfulBackends: successful.map((s) => s.backend),
        failedBackends: failed,
        totalTimeMs: Date.now() - startTime,
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  // ==========================================================================
  // Health & Circuit Breaking
  // ==========================================================================

  /**
   * Check health of all or specific backend.
   */
  async checkHealth(): Promise<Record<string, boolean>>;
  async checkHealth(name: string): Promise<boolean>;
  async checkHealth(name?: string): Promise<boolean | Record<string, boolean>> {
    if (name !== undefined) {
      const state = this.backends.get(name);
      if (!state) {
        return false;
      }

      try {
        const healthy = state.adapter.healthCheck ? await state.adapter.healthCheck() : true;
        state.isHealthy = healthy;
        state.lastHealthCheck = Date.now();
        if (healthy) {
          await this.refreshCapabilities(state.adapter);
        }
        return healthy;
      } catch {
        state.isHealthy = false;
        state.lastHealthCheck = Date.now();
        return false;
      }
    }

    // Check all backends
    const results: Record<string, boolean> = {};
    const promises = Array.from(this.backends.entries()).map(async ([backendName, state]) => {
      try {
        const healthy = state.adapter.healthCheck ? await state.adapter.healthCheck() : true;
        state.isHealthy = healthy;
        state.lastHealthCheck = Date.now();
        results[backendName] = healthy;
        if (healthy) {
          await this.refreshCapabilities(state.adapter);
        }
      } catch {
        state.isHealthy = false;
        state.lastHealthCheck = Date.now();
        results[backendName] = false;
      }
    });

    await Promise.all(promises);
    return results;
  }

  /**
   * Capabilities this router should judge `adapter` by right now (#127).
   *
   * An adapter without `discoverCapabilities()` (or one that marks its
   * metadata `capabilitiesResolved`) is judged by its static
   * `metadata.capabilities`, exactly as before. One that can discover is
   * asked, and the answer is cached for `capabilityCacheDuration` ms.
   * A discovery that throws never fails the request: the router uses the last
   * known answer (or the static value) and retries after a short back-off
   * rather than on every call, so an unreachable peer cannot add a failing
   * round trip to each request.
   */
  private async capabilitiesOf(
    adapter: BackendAdapter,
    signal?: AbortSignal
  ): Promise<IRCapabilities> {
    if (
      typeof adapter.discoverCapabilities !== 'function' ||
      adapter.metadata.capabilitiesResolved === true
    ) {
      return adapter.metadata.capabilities;
    }

    const ttl = this.config.capabilityCacheDuration ?? 3600000;
    const cached = this.capabilityCache.get(adapter);
    const now = Date.now();
    if (cached && now - cached.at < ttl) {
      return cached.caps;
    }

    try {
      const caps = await resolveCapabilities(adapter, signal);
      this.capabilityCache.set(adapter, { caps, at: Date.now() });
      return caps;
    } catch {
      const fallback = cached?.caps ?? adapter.metadata.capabilities;
      const retryAfter = Math.min(ttl, 5000);
      this.capabilityCache.set(adapter, { caps: fallback, at: Date.now() - ttl + retryAfter });
      return fallback;
    }
  }

  /** Drop the cached answer and discover again; used when a health check passes. */
  private async refreshCapabilities(adapter: BackendAdapter): Promise<void> {
    if (typeof adapter.discoverCapabilities !== 'function') {
      return;
    }
    this.capabilityCache.delete(adapter);
    await this.capabilitiesOf(adapter);
  }

  /**
   * Resolve capabilities for every candidate that has the method `has` names,
   * concurrently, so one slow peer does not serialize the rest.
   */
  private async capabilitiesFor(
    names: readonly string[],
    has: (adapter: BackendAdapter) => boolean,
    signal?: AbortSignal
  ): Promise<Map<string, IRCapabilities>> {
    const resolved = new Map<string, IRCapabilities>();
    await Promise.all(
      names.map(async (name) => {
        const adapter = this.backends.get(name)?.adapter;
        if (adapter && has(adapter)) {
          resolved.set(name, await this.capabilitiesOf(adapter, signal));
        }
      })
    );
    return resolved;
  }

  /**
   * Cancel a backend's pending open -> half-open transition, if one is armed.
   *
   * Called wherever a breaker stops being the open breaker that timer was
   * scheduled for: closed by hand, reset, replaced, unregistered, or opened
   * again with a fresh rest period.
   *
   * Leaving an old timer armed is not harmless. It carries no record of the
   * open it belongs to, so when it fires it half-opens whichever open the
   * breaker happens to be in -- ending a later rest period early and letting
   * a trial request through before the backend has had the time the caller
   * asked for. It also keeps this `BackendState`, and through it the adapter,
   * reachable after {@link Router.unregister} has dropped the backend.
   */
  private clearCircuitTimer(state: BackendState): void {
    if (state.circuitTimer !== undefined) {
      clearTimeout(state.circuitTimer);
      state.circuitTimer = undefined;
    }
  }

  /**
   * Manually open circuit breaker for a backend.
   *
   * Any transition still pending from an earlier open is cancelled first, so
   * the rest period this call starts is the one that is honoured.
   */
  openCircuitBreaker(name: string, timeoutMs?: number): void {
    const state = this.backends.get(name);
    if (!state) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' not found`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // A transition armed by an earlier open would fire against this one.
    this.clearCircuitTimer(state);

    state.circuitBreakerState = 'open';
    state.circuitOpenedAt = Date.now();

    // Rest for the period asked for, else the backend's own, else the
    // router's. Recorded so `checkCircuitBreaker` honours the same period the
    // timer is armed with, rather than re-reading the router-wide one.
    const timeout = timeoutMs ?? this.breakerPolicy(state).timeout;
    state.circuitRestMs = timeout;
    if (timeout) {
      state.circuitTimer = setTimeout(() => {
        state.circuitTimer = undefined;
        if (state.circuitBreakerState === 'open') {
          state.circuitBreakerState = 'half-open';
        }
      }, timeout);
    }
  }

  /**
   * Manually close circuit breaker for a backend.
   */
  closeCircuitBreaker(name: string): void {
    const state = this.backends.get(name);
    if (!state) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' not found`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    this.clearCircuitTimer(state);
    state.circuitBreakerState = 'closed';
    state.consecutiveFailures = 0;
    state.failureTimes = [];
    state.circuitOpenedAt = undefined;
    state.circuitRestMs = undefined;
  }

  /**
   * Reset circuit breaker statistics.
   */
  resetCircuitBreaker(name?: string): void {
    if (name) {
      const state = this.backends.get(name);
      if (state) {
        this.clearCircuitTimer(state);
        state.consecutiveFailures = 0;
        state.failureTimes = [];
        state.circuitBreakerState = 'closed';
        state.circuitOpenedAt = undefined;
      }
    } else {
      for (const state of this.backends.values()) {
        this.clearCircuitTimer(state);
        state.consecutiveFailures = 0;
        state.failureTimes = [];
        state.circuitBreakerState = 'closed';
        state.circuitOpenedAt = undefined;
      }
    }
  }

  /**
   * Check if circuit breaker is open for a backend.
   *
   * @param name Backend name
   * @returns true if circuit breaker is open, false otherwise
   */
  isCircuitBreakerOpen(name: string): boolean {
    const state = this.backends.get(name);
    if (!state) {
      return false;
    }
    return state.circuitBreakerState === 'open';
  }

  // ==========================================================================
  // Statistics & Monitoring
  // ==========================================================================

  /**
   * Get router statistics.
   */
  getStats(): RouterStats {
    const backendStats: Record<string, BackendStats> = {};

    for (const [name, state] of this.backends.entries()) {
      backendStats[name] = this.calculateBackendStats(state);
    }

    return {
      totalRequests: this.stats.totalRequests,
      successfulRequests: this.stats.successfulRequests,
      failedRequests: this.stats.failedRequests,
      totalFallbacks: this.stats.totalFallbacks,
      parallelRequests: this.stats.parallelRequests,
      backendStats,
      sinceTimestamp: this.stats.sinceTimestamp,
    };
  }

  /**
   * Reset router statistics.
   */
  resetStats(): void {
    this.stats = {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      totalFallbacks: 0,
      parallelRequests: 0,
      sinceTimestamp: Date.now(),
    };

    for (const state of this.backends.values()) {
      state.totalRequests = 0;
      state.successfulRequests = 0;
      state.failedRequests = 0;
      state.latencies = [];
      state.totalCost = 0;
      state.pricedRequests = 0;
    }
  }

  /**
   * Get statistics for specific backend.
   */
  getBackendStats(name: string): BackendStats | undefined {
    const state = this.backends.get(name);
    if (!state) {
      return undefined;
    }
    return this.calculateBackendStats(state);
  }

  // ==========================================================================
  // Utility Methods
  // ==========================================================================

  /**
   * Clone this router with a modified configuration.
   *
   * A clone is *this router with different settings*, not a fresh router
   * that happens to share adapters. It therefore inherits everything that
   * describes this router except the fields `config` overrides:
   *
   * - **Routing configuration** — backend registrations (in the same order,
   *   sharing the same adapter instances), the fallback chain, model
   *   mappings and model patterns, and — previously dropped, which is what
   *   made cross-provider fallback break in a clone — the global and
   *   per-backend *model translation* mappings.
   * - **Routing state** — the round-robin cursor, so a clone continues the
   *   rotation rather than restarting it.
   * - **Accounting** — router-level and per-backend request counts, latency
   *   samples and `totalCost`, on the same reasoning as
   *   {@link Router.replace}: this is a cumulative record of traffic that was
   *   really sent and money that was really spent, and a configuration change
   *   does not un-spend it.
   * - **Health verdict** — `isHealthy`, `lastHealthCheck`,
   *   `consecutiveFailures` and the circuit-breaker state.
   *
   * That last point is where `clone()` deliberately differs from
   * {@link Router.replace}, which *resets* the health verdict. The two agree
   * on the underlying rule: a health verdict survives exactly as long as the
   * thing it judged. `replace()` swaps in a different adapter, so the verdict
   * is stale by construction. `clone()` carries the *same adapter instances*
   * across, so an open circuit is still an accurate statement about them —
   * and silently re-arming a backend the breaker had just taken out of
   * rotation, merely because the caller cloned to change an unrelated
   * setting, is the more dangerous default.
   *
   * One exception: a clone that turns the circuit breaker *off* starts with
   * every circuit closed. Nothing in such a router calls the breaker, so an
   * inherited open circuit would never move back to half-open and the backend
   * would be unroutable forever.
   *
   * Callers who do want a fresh slate can follow this with
   * {@link Router.resetStats} and {@link Router.resetCircuitBreaker}.
   */
  clone(config: Partial<RouterConfig>): Router {
    const newRouter = new Router({ ...this.config, ...config });

    // Copy backend registrations, along with the state that describes the
    // adapter instance being shared rather than the config being changed.
    for (const [name, state] of this.backends.entries()) {
      newRouter.register(name, state.adapter, state.options);

      const clonedState = newRouter.backends.get(name);
      /* c8 ignore next 3 -- register() just created it */
      if (!clonedState) {
        continue;
      }

      // Accounting: traffic already sent, money already spent.
      clonedState.totalRequests = state.totalRequests;
      clonedState.successfulRequests = state.successfulRequests;
      clonedState.failedRequests = state.failedRequests;
      clonedState.latencies = [...state.latencies];
      clonedState.totalCost = state.totalCost;
      clonedState.pricedRequests = state.pricedRequests;

      // Health verdict: still a statement about this same adapter instance.
      clonedState.isHealthy = state.isHealthy;
      clonedState.lastHealthCheck = state.lastHealthCheck;
      clonedState.consecutiveFailures = state.consecutiveFailures;
      clonedState.failureTimes = [...state.failureTimes];

      // An open circuit is only inherited by a router that can reopen and
      // recover it; otherwise it would be permanent.
      if (newRouter.breakerPolicy(clonedState).enabled) {
        clonedState.circuitBreakerState = state.circuitBreakerState;
        clonedState.circuitOpenedAt = state.circuitOpenedAt;
        // `circuitRestMs` is deliberately not inherited: the clone's own
        // (possibly different) timeout governs how long an inherited open
        // circuit rests, which is what "clone to change the timeout" means.
      }
    }

    // Copy model mappings, including the translation mappings that make a
    // cross-provider fallback send a model name the target recognises.
    newRouter.modelMapping = new Map(this.modelMapping);
    newRouter.modelTranslationMapping = new Map(this.modelTranslationMapping);
    newRouter.backendTranslationMappings = new Map(
      Array.from(
        this.backendTranslationMappings,
        ([backend, mapping]): [string, Map<string, string>] => [backend, new Map(mapping)]
      )
    );
    newRouter.modelPatterns = [...this.modelPatterns];
    newRouter.fallbackChain = [...this.fallbackChain];
    newRouter.roundRobinIndex = this.roundRobinIndex;

    // Router-level accounting, kept consistent with the per-backend counters.
    newRouter.stats = { ...this.stats };

    return newRouter;
  }

  /**
   * Clean up resources.
   */
  dispose(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = undefined;
    }
  }

  // ==========================================================================
  // Private Helper Methods
  // ==========================================================================

  /**
   * Generate embeddings via the best available backend.
   *
   * Candidates are registered backends that implement embeddings and whose
   * circuit is not open, tried in fallback-chain order (default backend
   * first). Success/failure and cost are tracked like chat requests.
   *
   * If a backend needs the request to name a model and it does not, no further backend is
   * tried: a local backend may come first so that the texts stay on the machine.
   *
   * A long input is split by the limit of the backend that is asked. If a part fails, the next
   * backend gets the whole input, so a response never has vectors of two backends. For the
   * statistics and the circuit breaker, all parts together are one request.
   *
   * If another backend than the first one answers, the response has a `model-substituted`
   * warning, because its vectors do not fit those of the first one.
   */
  async embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    // Here too, so that no backend gets the blame
    const maxBatchSize = request.parameters?.maxBatchSize;
    if (maxBatchSize !== Infinity) {
      assertPositiveInteger('maxBatchSize', maxBatchSize);
    }
    const { ordered, primary, resolved } = await this.embedOrder(signal);

    if (ordered.length === 0) {
      throw new AdapterError({
        code: ErrorCode.UNSUPPORTED_FEATURE,
        message: 'No registered backend supports embeddings',
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    const failures: Error[] = [];
    const attempted: string[] = [];
    let lastThrown: unknown;

    for (const name of ordered) {
      const state = this.backends.get(name);
      if (!state) {
        continue;
      }

      // Policy-aware: a backend exempted from (or opted into) the breaker is
      // decided inside the check, not by the router-wide flag.
      try {
        this.checkCircuitBreaker(name, state);
      } catch {
        continue;
      }

      state.totalRequests++;
      const startTime = Date.now();
      const call = this.beginCall(state, request.metadata?.requestId, signal);
      // What the backend answered, also if it fails later
      const paid: IREmbedRequest[] = [];

      try {
        const adapter = state.adapter;
        if (!supportsEmbeddings(adapter, resolved.get(name))) {
          continue;
        }
        const response = await this.raceRevocation(
          call,
          this.embedParts(adapter, resolved.get(name), request, call.signal, paid)
        );

        state.successfulRequests++;
        state.consecutiveFailures = 0;
        if (this.config.trackLatency) {
          state.latencies.push(Date.now() - startTime);
          if (state.latencies.length > 100) {
            state.latencies.shift();
          }
        }
        if (state.circuitBreakerState === 'half-open') {
          state.circuitBreakerState = 'closed';
          state.failureTimes = [];
        }

        return await this.markSubstitute(name, primary, request, response);
      } catch (error) {
        // A revoked call fails with the abort error, whatever the adapter threw,
        // and is never failed over to the next candidate.
        const failure = call.revocation ?? timeoutOf(error, signal);
        failures.push(asError(failure));
        attempted.push(name);
        lastThrown = failure;
        if (!call.revocation && isMissingModel(error, request)) {
          // A mistake of the caller, which says nothing about the backend: it must not open
          // the circuit either, or the next such request would skip this backend.
          if (!state.detached) {
            state.failedRequests++;
          }
          break;
        }
        this.recordOutcome(name, state, call.revocation ?? error, signal);
        // Fall through to the next candidate (sequential fallback)
        if (call.revocation || signal?.aborted || this.config.fallbackStrategy === 'none') {
          throw failure;
        }
      } finally {
        this.endCall(state, call);
        await this.addEmbedCost(state, paid);
      }
    }

    if (failures.length === 1) {
      throw lastThrown;
    }
    if (failures.length > 1) {
      throw this.allFailed(failures, attempted);
    }

    // Only reached when every candidate was skipped before it was invoked
    // (circuit open, or the adapter lost embeddings support), so there is no
    // leaf failure to classify from and nothing was actually attempted.
    // `RouterError` answers non-retryable for that, which is the value this
    // site already had - see the same shape in `fallbackSequential` (#70).
    throw new RouterError({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      message: 'All embedding-capable backends failed',
      provenance: { router: this.metadata.name },
    });
  }

  /** Call the `onWarning` hook. Its errors are ignored, so that a finished answer is not lost. */
  private warn(warning: IRWarning): void {
    this.callHook('onWarning', () => this.config.onWarning?.(warning));
  }

  /**
   * Count the cost of the parts of one input that a backend answered, as one request. Of an input
   * that an adapter splits itself, it is known only whether all of it was answered.
   */
  private async addEmbedCost(state: BackendState, paid: readonly IREmbedRequest[]): Promise<void> {
    const { adapter } = state;
    if (!this.config.trackCost || !adapter.estimateEmbedCost || paid.length === 0) {
      return;
    }
    try {
      const costs: unknown[] = [];
      for (const part of paid) {
        costs.push(await adapter.estimateEmbedCost(part));
      }
      const known = costs.filter((cost): cost is number => Number.isFinite(cost));
      if (known.length > 0) {
        this.addCost(
          state,
          known.reduce((sum, cost) => sum + cost)
        );
      }
    } catch {
      // The vectors are there, or the error of the request is more important
    }
  }

  /** Ask one backend for the whole input, in parts that fit its limit. They are added to `paid`. */
  private async embedParts(
    adapter: BackendAdapter & Required<Pick<BackendAdapter, 'embed'>>,
    capabilities: IRCapabilities | undefined,
    request: IREmbedRequest,
    signal: AbortSignal,
    paid: IREmbedRequest[]
  ): Promise<IREmbedResponse> {
    const { splitsEmbeddings, maxEmbeddingBatchSize, maxEmbeddingTokens } =
      capabilities ?? adapter.metadata.capabilities;
    const ask = async (part: IREmbedRequest): Promise<IREmbedResponse> => {
      const response = await adapter.embed(part, signal);
      paid.push(part);
      return response;
    };
    if (splitsEmbeddings) {
      return ask(request);
    }
    const { maxBatchSize, ...parameters } = request.parameters ?? {};
    const limit = Math.min(maxBatchSize ?? Infinity, maxEmbeddingBatchSize ?? Infinity);
    return embedInBatches(
      maxBatchSize === undefined ? request : { ...request, parameters },
      limit,
      ask,
      signal,
      maxEmbeddingTokens
    );
  }

  /** See {@link BackendAdapter.embedSource}: the source of the backend that is preferred. */
  async embedSource(request: IREmbedRequest, signal?: AbortSignal): Promise<string> {
    const { primary } = await this.embedOrder(signal);
    const adapter = primary && this.backends.get(primary)?.adapter;
    return adapter ? embedSourceOf(adapter, request, signal) : this.metadata.name;
  }

  /**
   * Backends for embeddings: fallback-chain order, then default backend, then registration
   * order. `primary` is the first one even if it is down, `ordered` has those to ask now.
   */
  private async embedOrder(signal?: AbortSignal): Promise<{
    ordered: string[];
    primary: string | undefined;
    resolved: Map<string, IRCapabilities>;
  }> {
    const available = this.getAvailableBackends('any');
    const resolved = await this.capabilitiesFor(
      available,
      (adapter) => typeof adapter.embed === 'function',
      signal
    );
    const { defaultBackend } = this.config;
    const all = [
      ...this.fallbackChain,
      ...(defaultBackend ? [defaultBackend] : []),
      ...this.backends.keys(),
    ].filter((name, index, names) => {
      const adapter = this.backends.get(name)?.adapter;
      if (!adapter || names.indexOf(name) !== index) {
        return false;
      }
      // One that is down is not asked what it can do now
      const caps = resolved.get(name) ?? this.capabilityCache.get(adapter)?.caps;
      return supportsEmbeddings(adapter, caps);
    });
    return { ordered: all.filter((name) => available.includes(name)), primary: all[0], resolved };
  }

  /** Vectors of two models do not fit together, so say when another backend answered. */
  private async markSubstitute(
    name: string,
    primary: string | undefined,
    request: IREmbedRequest,
    response: IREmbedResponse
  ): Promise<IREmbedResponse> {
    const used = this.backends.get(name)?.adapter;
    const preferred = primary && this.backends.get(primary)?.adapter;
    if (name === primary || !used || !preferred) {
      return response;
    }
    if ((await embedSourceOf(used, request)) === (await embedSourceOf(preferred, request))) {
      return response;
    }
    const warning = createWarning(
      'model-substituted',
      `Backend '${name}' made these embeddings instead of '${primary}'. Do not compare them with those of another model`,
      { source: this.metadata.name, details: { from: primary, to: name } }
    );
    this.warn(warning);
    return {
      ...response,
      metadata: {
        ...response.metadata,
        warnings: [...(response.metadata.warnings ?? []), warning],
      },
    };
  }

  /**
   * Answer typed decision questions via the best available backend.
   *
   * Mirrors {@link Router.embed}: candidates are registered backends that
   * implement `decide()`, whose circuit is not open, and that can serve this
   * request -- a backend whose `decisionTypes`, `decisionLimits` or
   * `decisionImages` rule it out is skipped (reported through
   * `config.onWarning`), not failed. Candidates are tried in fallback-chain
   * order, then the default backend, then registration order; success,
   * failure, latency and cost are tracked per backend like chat requests (and,
   * like `embed()`, not in the router-level totals).
   *
   * `request.parameters.model` is a hint: a candidate that declares
   * `decisionModels` without it is tried after the rest, not excluded.
   *
   * @throws AdapterError UNSUPPORTED_FEATURE when no backend supports decisions
   * @throws ValidationError when decision backends exist but none can serve the request
   */
  async decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
    let firstRejection: Error | undefined;
    const advisories = new Map<string, readonly IRWarning[]>();

    const resolved = await this.capabilitiesFor(
      this.getAvailableBackends('any'),
      (adapter) => typeof adapter.decide === 'function',
      signal
    );
    const candidates = this.getAvailableBackends('any').filter((name) => {
      const adapter = this.backends.get(name)?.adapter;
      const caps = resolved.get(name);
      if (adapter === undefined || caps === undefined || !supportsDecisions(adapter, caps)) {
        return false;
      }
      try {
        advisories.set(name, validateDecisionRequest(request, caps));
        return true;
      } catch (error) {
        firstRejection ??= error as Error;
        this.warn(
          createWarning(
            'capability-unsupported',
            `Backend '${name}' skipped for this decision request: ${(error as Error).message}`,
            { severity: 'info', source: this.metadata.name }
          )
        );
        return false;
      }
    });

    // Prefer fallback-chain order, then default backend, then registration order
    const ordered = [
      ...this.fallbackChain.filter((name) => candidates.includes(name)),
      ...(this.config.defaultBackend && candidates.includes(this.config.defaultBackend)
        ? [this.config.defaultBackend]
        : []),
      ...candidates,
    ].filter((name, index, all) => all.indexOf(name) === index);

    // A hinted model a backend does not declare sorts last (stable).
    const hint = request.parameters?.model;
    if (hint) {
      const declares = (name: string): boolean => {
        const models = resolved.get(name)?.decisionModels;
        return !models || models.length === 0 || models.includes(hint);
      };
      ordered.sort((a, b) => Number(!declares(a)) - Number(!declares(b)));
    }

    if (ordered.length === 0) {
      // Decision backends exist but none can serve this request: say why.
      if (firstRejection) {
        throw firstRejection;
      }
      throw new AdapterError({
        code: ErrorCode.UNSUPPORTED_FEATURE,
        message: 'No registered backend supports decisions',
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    const failures: Error[] = [];
    const attempted: string[] = [];
    let lastThrown: unknown;

    for (const name of ordered) {
      const state = this.backends.get(name);
      if (!state) {
        continue;
      }

      // Policy-aware: a backend exempted from (or opted into) the breaker is
      // decided inside the check, not by the router-wide flag.
      try {
        this.checkCircuitBreaker(name, state);
      } catch {
        continue;
      }

      state.totalRequests++;
      const startTime = Date.now();
      const call = this.beginCall(state, request.metadata?.requestId, signal);

      try {
        const adapter = state.adapter;
        if (!supportsDecisions(adapter, resolved.get(name))) {
          continue;
        }
        const warnings = advisories.get(name) ?? [];
        const attempt: IRDecisionRequest =
          warnings.length === 0
            ? request
            : {
                ...request,
                metadata: {
                  ...request.metadata,
                  warnings: [...(request.metadata.warnings ?? []), ...warnings],
                },
              };
        const response = await this.raceRevocation(call, adapter.decide(attempt, call.signal));

        state.successfulRequests++;
        state.consecutiveFailures = 0;
        if (this.config.trackLatency) {
          state.latencies.push(Date.now() - startTime);
          if (state.latencies.length > 100) {
            state.latencies.shift();
          }
        }
        if (this.config.trackCost && adapter.estimateDecisionCost) {
          this.addCost(state, await adapter.estimateDecisionCost(request));
        }
        if (state.circuitBreakerState === 'half-open') {
          state.circuitBreakerState = 'closed';
          state.failureTimes = [];
        }

        return response;
      } catch (error) {
        // A revoked call fails with the abort error, whatever the adapter threw,
        // and is never failed over to the next candidate.
        const failure = call.revocation ?? timeoutOf(error, signal);
        failures.push(asError(failure));
        attempted.push(name);
        lastThrown = failure;
        this.recordOutcome(name, state, call.revocation ?? error, signal);
        // Fall through to the next candidate (sequential fallback)
        if (call.revocation || signal?.aborted || this.config.fallbackStrategy === 'none') {
          throw failure;
        }
      } finally {
        this.endCall(state, call);
      }
    }

    if (failures.length === 1) {
      throw lastThrown;
    }
    if (failures.length > 1) {
      throw this.allFailed(failures, attempted);
    }

    // Only reached when every candidate was skipped before it was invoked
    // (circuit open, or the adapter lost decision support), so nothing was
    // attempted: same non-retryable RouterError as `embed()`.
    throw new RouterError({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      message: 'All decision-capable backends failed',
      provenance: { router: this.metadata.name },
    });
  }

  /**
   * Execute request on specific backend.
   *
   * @param failedAnswers Gets an answer with the finish reason `error`, before the error for it is
   *   thrown
   */
  private async executeOnBackend(
    name: string,
    request: IRChatRequest,
    signal?: AbortSignal,
    failedAnswers?: IRChatResponse[]
  ): Promise<IRChatResponse> {
    const state = this.backends.get(name);
    if (!state) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' not found`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // Check circuit breaker (policy-aware: a no-op for an exempt backend)
    this.checkCircuitBreaker(name, state);

    // A blob reference this backend cannot resolve is the request's fault, not
    // the backend's: refuse it before it is counted, so it can neither trip the
    // breaker nor skew the backend's failure rate (#122).
    assertNoUnresolvedBlobRefs(request, name, state.adapter.metadata.capabilities);

    state.totalRequests++;
    const startTime = Date.now();

    if (!supportsChat(state.adapter)) {
      throw new AdapterError({
        code: ErrorCode.UNSUPPORTED_FEATURE,
        message: `Backend '${state.adapter.metadata.name}' does not support chat`,
        isRetryable: false,
        provenance: { backend: state.adapter.metadata.name },
      });
    }

    // The call holds `state` (and so the adapter) for as long as it runs, even
    // if the backend is unregistered underneath it.
    const call = this.beginCall(state, request.metadata?.requestId, signal);
    try {
      const response = await this.raceRevocation(call, state.adapter.execute(request, call.signal));
      if (response.finishReason === 'error') {
        failedAnswers?.push(response);
        throw new AdapterError({
          code: ErrorCode.PROVIDER_ERROR,
          message: `Backend '${name}' could not finish its answer`,
          isRetryable: true,
          provenance: { router: this.metadata.name, backend: name },
          irState: { response },
        });
      }
      await this.recordSuccess(state, request, startTime);
      return response;
    } catch (error) {
      // A revoked call fails with the abort error, whatever the adapter threw.
      this.recordOutcome(name, state, call.revocation ?? error, signal);
      throw call.revocation ?? timeoutOf(error, signal);
    } finally {
      this.endCall(state, call);
    }
  }

  /**
   * Count the cost of a request, if the backend knows it. A custom backend can also return
   * undefined or NaN.
   */
  private addCost(state: BackendState, cost: number | null | undefined): void {
    if (typeof cost === 'number' && Number.isFinite(cost)) {
      state.totalCost += cost;
      state.pricedRequests++;
    }
  }

  /**
   * Record a completed backend call that produced no fault.
   *
   * Shared by the streaming and non-streaming paths so that both report the
   * same shape through {@link Router.getBackendStats}: a success counted, the
   * consecutive-failure run broken, a latency sample taken, cost accrued, and
   * a half-open circuit closed by the evidence of a working request.
   *
   * `startTime` is the moment the request was handed to the adapter, so for a
   * stream the sample is full-response wall time -- the same quantity
   * `execute()` measures, which keeps `averageLatencyMs` coherent for a
   * backend serving both kinds of traffic. (Time-to-first-token is a
   * different, also useful metric; it would need its own field rather than
   * being mixed into this one.)
   */
  private async recordSuccess(
    state: BackendState,
    request: IRChatRequest,
    startTime: number
  ): Promise<void> {
    // A backend that has left the router is not accounted: see `detached`.
    if (state.detached) {
      return;
    }

    state.successfulRequests++;
    state.consecutiveFailures = 0;

    if (this.config.trackLatency) {
      const latency = Date.now() - startTime;
      state.latencies.push(latency);
      // Keep only last 100 latencies
      if (state.latencies.length > 100) {
        state.latencies.shift();
      }
    }

    // Track cost
    if (this.config.trackCost && state.adapter.estimateCost) {
      this.addCost(state, await state.adapter.estimateCost(request));
    }

    // Update circuit breaker
    if (state.circuitBreakerState === 'half-open') {
      state.circuitBreakerState = 'closed';
      state.failureTimes = [];
    }
  }

  /**
   * Record a failed backend call, tripping the circuit breaker once the
   * policy's threshold is reached.
   *
   * Shared by the streaming and non-streaming paths, so a backend that only
   * ever fails streamed requests trips its breaker just like one that fails
   * unary requests.
   *
   * Every failure is a failed request, but only one the policy's
   * `countAsFailure` accepts counts toward the breaker: a backend reporting
   * `MODEL_LOADING` is slow, not sick, and must not be tripped for it. Without
   * a `window` the breaker counts consecutive failures; with one, failures
   * inside the window, whatever succeeded between them.
   *
   * @param error What the call failed with: the thrown value, or the `error`
   *   payload of an in-band stream error chunk.
   */
  private recordFailure(name: string, state: BackendState, error: unknown): void {
    // A backend that has left the router is not accounted: see `detached`.
    // Without this guard `openCircuitBreaker(name)` would resolve the *name*
    // and open the breaker of whichever backend was registered under it next.
    if (state.detached) {
      return;
    }

    state.failedRequests++;

    const policy = this.breakerPolicy(state);
    let counts = true;
    try {
      counts = policy.countAsFailure(error);
    } catch {
      // A predicate that cannot decide must not hide a failure.
    }
    if (!counts) {
      return;
    }

    state.consecutiveFailures++;

    let tripped: boolean;
    if (policy.window === undefined) {
      tripped = state.consecutiveFailures >= policy.threshold;
    } else {
      const now = Date.now();
      state.failureTimes.push(now);
      state.failureTimes = state.failureTimes.filter((at) => now - at < policy.window!);
      // A half-open probe that fails reopens at once: the window that the
      // earlier failures sat in may well have passed during the rest period.
      tripped =
        state.circuitBreakerState === 'half-open' || state.failureTimes.length >= policy.threshold;
    }

    if (policy.enabled && tripped) {
      this.openCircuitBreaker(name);
    }
  }

  /** Count a request without a full answer: as a failure, unless the caller cancelled it. */
  private countUnanswered(signal: AbortSignal | undefined): void {
    this.stats[isCancelled(signal) ? 'successfulRequests' : 'failedRequests']++;
  }

  /**
   * Record a call that threw: a failure, or, if the caller cancelled it, a request
   * without fault that leaves the breaker as it is, like an abandoned stream
   * ({@link Router.trackStream}).
   */
  private recordOutcome(
    name: string,
    state: BackendState,
    error: unknown,
    signal: AbortSignal | undefined
  ): void {
    if (!isCancelled(signal)) {
      this.recordFailure(name, state, error);
    } else if (!state.detached) {
      state.successfulRequests++;
    }
  }

  /**
   * Execute streaming request on specific backend.
   *
   * Backend lookup and the circuit-breaker check happen eagerly, before the
   * returned stream is iterated, so that a rejected backend throws while the
   * caller can still fail over to another one. Everything else is deferred to
   * {@link Router.trackStream}.
   */
  private executeStreamOnBackend(
    name: string,
    request: IRChatRequest,
    signal?: AbortSignal
  ): IRChatStream {
    const state = this.backends.get(name);
    if (!state) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `Backend '${name}' not found`,
        isRetryable: false,
        provenance: { router: this.metadata.name },
      });
    }

    // Check circuit breaker. Note this runs before totalRequests is counted
    // (in trackStream), so a request the breaker refuses is never counted as
    // one this router sent.
    this.checkCircuitBreaker(name, state);

    // See executeOnBackend(): an unresolved blob reference is not a backend fault (#122).
    assertNoUnresolvedBlobRefs(request, name, state.adapter.metadata.capabilities);

    return this.trackStream(name, state, request, signal);
  }

  /**
   * Wrap a backend stream so its outcome reaches the same per-backend
   * accounting and circuit breaker as a non-streaming call.
   *
   * Three outcomes, all of which count one `totalRequests`:
   *
   * - **Success** -- a `done` chunk is seen. {@link Router.recordSuccess}.
   * - **Failure** -- the iterator throws, yields an in-band `error` chunk, or
   *   *finishes without a terminal chunk at all* (#126). The last is a
   *   truncation -- a socket that closed cleanly mid-answer looks exactly like
   *   an adapter that forgot `done`, and the router cannot tell them apart --
   *   so the stream contract (`IRChatStream`: exactly one `done` or `error`)
   *   is enforced here by `withTerminationGuard()`, which closes it with a
   *   `stream-truncated` error chunk that is counted like any other.
   *   {@link Router.recordFailure}, which may trip the breaker.
   * - **Abandoned** -- the consumer stops reading (`break`, `return()`,
   *   `throw()`, or an aborted request). Counted as a completed request
   *   without fault, because cancelling a stream must never be able to trip a
   *   circuit breaker on a backend that did nothing wrong. It contributes no
   *   latency sample and no cost estimate: neither the elapsed time nor the
   *   generated output is the backend's, and it deliberately leaves
   *   `consecutiveFailures` and the breaker state untouched -- a stream the
   *   consumer walked away from is not evidence that a suspect backend has
   *   recovered.
   *
   * `totalRequests` is counted here rather than in
   * {@link Router.executeStreamOnBackend} so that a stream which is created
   * but never iterated is not counted as sent.
   */
  private async *trackStream(
    name: string,
    state: BackendState,
    request: IRChatRequest,
    signal?: AbortSignal
  ): IRChatStream {
    state.totalRequests++;
    const startTime = Date.now();

    if (!supportsChatStream(state.adapter)) {
      throw new AdapterError({
        code: ErrorCode.UNSUPPORTED_FEATURE,
        message: `Backend '${state.adapter.metadata.name}' does not support streaming chat`,
        isRetryable: false,
        provenance: { backend: state.adapter.metadata.name },
      });
    }

    let settled = false;

    // An open stream is a call in flight until it ends, fails, or is abandoned.
    const call = this.beginCall(state, request.metadata?.requestId, signal);
    try {
      const guarded = withTerminationGuard(state.adapter.executeStream(request, call.signal), {
        signal: call.signal,
        backend: name,
      });
      for await (const chunk of this.revocable(call, guarded)) {
        if (!settled && chunk.type === 'error' && !isCancelled(signal)) {
          settled = true;
          this.recordFailure(name, state, chunk.error);
        } else if (!settled && chunk.type === 'done') {
          // Recorded before the chunk is handed over: a consumer that stops
          // reading at `done` is a normal, complete stream.
          settled = true;
          await this.recordSuccess(state, request, startTime);
        }

        yield chunk;
      }

      // Reaching here unsettled means the guard ended the stream silently, which
      // it does only for a cancelled request: abandoned, handled in `finally`.
    } catch (error) {
      // A revoked stream fails with the abort error, whatever the adapter threw.
      const failure = call.revocation ?? error;
      if (!settled && !isCancelled(signal)) {
        settled = true;
        this.recordFailure(name, state, failure);
      }
      throw failure;
    } finally {
      if (!settled) {
        // Reached only when the consumer abandoned the iterator or cancelled the request.
        settled = true;
        if (!state.detached) {
          state.successfulRequests++;
        }
      }
      this.endCall(state, call);
    }
  }

  /**
   * Execute fallback strategy.
   */
  private async executeFallback(
    request: IRChatRequest,
    attemptedBackends: string[],
    error: AdapterError,
    report: AttemptReporter,
    signal?: AbortSignal,
    failedAnswers?: IRChatResponse[]
  ): Promise<IRChatResponse> {
    const strategy = this.config.fallbackStrategy ?? 'sequential';

    if (strategy === 'sequential') {
      return this.fallbackSequential(
        request,
        attemptedBackends,
        asError(error),
        report,
        signal,
        failedAnswers
      );
    } else if (strategy === 'parallel') {
      return this.fallbackParallel(
        request,
        attemptedBackends,
        asError(error),
        report,
        signal,
        failedAnswers
      );
    } else if (strategy === 'custom' && this.config.customFallback) {
      const available = this.getAvailableBackends().filter(
        (name) => !attemptedBackends.includes(name)
      );
      const nextBackend = await this.config.customFallback(
        request,
        attemptedBackends[attemptedBackends.length - 1]!,
        error,
        attemptedBackends,
        available
      );

      if (nextBackend && !attemptedBackends.includes(nextBackend)) {
        report(nextBackend, { from: attemptedBackends.at(-1), errors: [error] });
        attemptedBackends.push(nextBackend);
        try {
          const translatedRequest = this.applyModelTranslation(request, nextBackend);
          return await this.executeOnBackend(nextBackend, translatedRequest, signal, failedAnswers);
        } catch (nextError) {
          if (this.isRevocation(nextError) || signal?.aborted) {
            throw nextError;
          }
          throw this.allFailed([asError(error), asError(nextError)], attemptedBackends);
        }
      }
    }

    throw error;
  }

  /**
   * Pick the next backend to try for a stream, or `null` to stop.
   *
   * The streaming counterpart of {@link Router.executeFallback}. It returns
   * one candidate at a time instead of driving the attempt itself, because
   * {@link Router.executeStream} has to interleave attempts with yielding.
   *
   * `'sequential'` and `'parallel'` resolve to the same candidate order --
   * the fallback chain, filtered to what is available, or every available
   * backend when no chain is configured. Streams are never raced: N parallel
   * generations of which N-1 are abandoned cost real money and buy no
   * latency, since a stream can only be moved before its first token anyway.
   */
  private async nextStreamFallbackBackend(
    request: IRChatRequest,
    attemptedBackends: readonly string[],
    error: unknown
  ): Promise<string | null> {
    const strategy = this.config.fallbackStrategy ?? 'sequential';

    if (strategy === 'none') {
      return null;
    }

    const available = this.getAvailableBackends().filter(
      (name) => !attemptedBackends.includes(name)
    );

    if (strategy === 'custom') {
      if (!this.config.customFallback) {
        return null;
      }

      const nextBackend = await this.config.customFallback(
        request,
        attemptedBackends[attemptedBackends.length - 1] ?? '',
        this.wrapError(error),
        [...attemptedBackends],
        available
      );

      return nextBackend && !attemptedBackends.includes(nextBackend) ? nextBackend : null;
    }

    const candidates =
      this.fallbackChain.length > 0
        ? this.fallbackChain.filter((name) => available.includes(name))
        : available;

    return candidates[0] ?? null;
  }

  /**
   * Build the terminal `error` chunk for a stream that could not be served.
   */
  private createStreamErrorChunk(error: unknown): StreamErrorChunk {
    return {
      type: 'error',
      // Overwritten by the caller with this stream's next sequence number.
      sequence: 0,
      error: {
        code: error instanceof AdapterError ? error.code : 'UNKNOWN_ERROR',
        message: error instanceof Error ? error.message : String(error),
        // As the backends' own error chunks do, so that a retry can tell (#420).
        ...(isRetryableError(error) && { details: { retryable: true } }),
      },
    };
  }

  /**
   * Translate a request's model for a backend and return the request to send.
   *
   * When hybrid translation falls back to the backend's default model (a
   * silent substitution) and `modelTranslation.warnOnDefault` is not
   * disabled, a `model-substituted` warning is attached to the request
   * metadata and `config.onWarning` is invoked.
   */
  private applyModelTranslation(request: IRChatRequest, backendName: string): IRChatRequest {
    const originalModel = request.parameters?.model ?? '';
    const translationResult = this.translateModelForBackend(originalModel, backendName);

    let translatedRequest: IRChatRequest = {
      ...request,
      parameters: {
        ...request.parameters,
        model: translationResult.translated,
      },
    };

    const warnOnDefault = this.config.modelTranslation?.warnOnDefault ?? true;
    if (translationResult.source === 'default' && warnOnDefault) {
      const warning = createWarning(
        'model-substituted',
        `Model '${originalModel}' has no translation for backend '${backendName}'; using its default model '${translationResult.translated}'`,
        {
          field: 'parameters.model',
          originalValue: originalModel,
          transformedValue: translationResult.translated,
          source: this.metadata.name,
        }
      );

      translatedRequest = {
        ...translatedRequest,
        metadata: {
          ...translatedRequest.metadata,
          warnings: [...(translatedRequest.metadata.warnings ?? []), warning],
        },
      };

      this.warn(warning);
    }

    return translatedRequest;
  }

  /**
   * Translate model name for a specific backend.
   *
   * Applies translation strategy: backend-specific exact → global exact → pattern → default → passthrough
   */
  private translateModelForBackend(modelName: string, backendName: string): TranslationResult {
    const strategy = this.config.modelTranslation?.strategy ?? 'hybrid';
    const strictMode = this.config.modelTranslation?.strictMode ?? false;

    // 0. Try backend-specific exact match (highest priority)
    if (strategy !== 'none') {
      const backendMapping = this.backendTranslationMappings.get(backendName);
      if (backendMapping) {
        const backendExactMatch = backendMapping.get(modelName);
        if (backendExactMatch) {
          return {
            translated: backendExactMatch,
            source: 'exact',
            wasTranslated: true,
          };
        }
      }
    }

    // 1. Try global exact match (all strategies except 'none')
    if (strategy !== 'none') {
      const exactMatch = this.modelTranslationMapping.get(modelName);
      if (exactMatch) {
        return {
          translated: exactMatch,
          source: 'exact',
          wasTranslated: true,
        };
      }
    }

    // 2. Try pattern match (pattern and hybrid strategies)
    if (strategy === 'pattern' || strategy === 'hybrid') {
      // Sort patterns by priority (higher priority first)
      const sortedPatterns = [...this.modelPatterns].sort((a, b) => {
        const priorityA = a.priority ?? 0;
        const priorityB = b.priority ?? 0;
        return priorityB - priorityA;
      });

      for (const patternMapping of sortedPatterns) {
        if (patternMapping.pattern.test(modelName)) {
          // Use targetModel if specified, otherwise original model
          const translated = patternMapping.targetModel ?? modelName;
          return {
            translated,
            source: 'pattern',
            wasTranslated: patternMapping.targetModel !== undefined,
          };
        }
      }
    }

    // 3. Try backend default (hybrid strategy only)
    if (strategy === 'hybrid') {
      const backendState = this.backends.get(backendName);
      const adapter = backendState?.adapter as { config?: { defaultModel?: string } } | undefined;
      const defaultModel = adapter?.config?.defaultModel;

      if (defaultModel) {
        // Warning emission happens in applyModelTranslation (which sees the
        // full request context); the result's source flags the substitution
        return {
          translated: defaultModel,
          source: 'default',
          wasTranslated: true,
        };
      }
    }

    // 4. No translation found
    if (strictMode) {
      throw new AdapterError({
        code: ErrorCode.ROUTING_FAILED,
        message: `No translation found for model: ${modelName}`,
        isRetryable: false,
        provenance: { router: this.metadata.name, backend: backendName },
      });
    }

    // Return original model (passthrough)
    return {
      translated: modelName,
      source: 'none',
      wasTranslated: false,
    };
  }

  /**
   * Sequential fallback: try backends one by one.
   */
  private async fallbackSequential(
    request: IRChatRequest,
    attemptedBackends: string[],
    primaryError: Error,
    report: AttemptReporter,
    signal?: AbortSignal,
    failedAnswers?: IRChatResponse[]
  ): Promise<IRChatResponse> {
    const available = this.getAvailableBackends().filter(
      (name) => !attemptedBackends.includes(name)
    );

    // Use fallback chain if configured
    const candidates =
      this.fallbackChain.length > 0
        ? this.fallbackChain.filter((name) => available.includes(name))
        : available;

    const failures: Error[] = [];

    for (const backendName of candidates) {
      try {
        report(backendName, {
          from: attemptedBackends.at(-1),
          errors: [failures.at(-1) ?? primaryError],
        });
        attemptedBackends.push(backendName);

        // Translate model for this backend (attaches substitution warnings)
        const translatedRequest = this.applyModelTranslation(request, backendName);

        return await this.executeOnBackend(backendName, translatedRequest, signal, failedAnswers);
      } catch (error) {
        if (this.isRevocation(error) || signal?.aborted) {
          throw error;
        }
        failures.push(asError(error));
      }
    }

    throw this.allFailed([primaryError, ...failures], attemptedBackends);
  }

  /**
   * The error for a request that no backend could answer. It has every failure, the first one
   * first, and a retry can help if it can for one of them (#70, #440). The first can be that no
   * backend could be selected.
   */
  private allFailed(failures: readonly Error[], attemptedBackends: readonly string[]): RouterError {
    return new RouterError({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      message: `All backends failed: ${failures.map((error) => error.message).join(', ')}`,
      attemptedBackends: [...attemptedBackends],
      backendErrors: failures,
      cause: failures[0],
      provenance: { router: this.metadata.name },
    });
  }

  /**
   * Parallel fallback: try all remaining backends at once.
   */
  private async fallbackParallel(
    request: IRChatRequest,
    attemptedBackends: string[],
    primaryError: Error,
    report: AttemptReporter,
    signal?: AbortSignal,
    failedAnswers?: IRChatResponse[]
  ): Promise<IRChatResponse> {
    const available = this.getAvailableBackends().filter(
      (name) => !attemptedBackends.includes(name)
    );

    if (available.length === 0) {
      throw new AdapterError({
        code: ErrorCode.NO_BACKEND_AVAILABLE,
        message: 'No available fallback backends',
        // The primary failed and there is nobody else: its failure decides.
        isRetryable: isRetryableError(primaryError),
        provenance: { router: this.metadata.name },
        cause: primaryError,
      });
    }

    // Create promises with model translation for each backend
    const from = attemptedBackends.at(-1);
    const promises = available.map((backendName) => {
      report(backendName, { from, errors: [primaryError] });
      const translatedRequest = this.applyModelTranslation(request, backendName);
      return this.executeOnBackend(backendName, translatedRequest, signal, failedAnswers);
    });

    try {
      // Promise.any() resolves with the first *fulfilled* promise and only
      // rejects once every promise has rejected -- unlike Promise.race(),
      // a fast failure does not preempt a slower backend that would have
      // succeeded.
      return await Promise.any(promises);
    } catch (error) {
      // `Promise.any` only rejects once every leg has rejected, and it hands
      // back every rejection - so the composite is built from the actual
      // failures rather than asserting retryable (#70). A thrown non-Error
      // carries no classification, and becomes a non-retryable leaf.
      const raised: unknown[] = error instanceof AggregateError ? error.errors : [error];

      // A leg that was cut did not fail. The request ends with that, and the
      // failure of the primary must not make it look worth a retry.
      const revocation = raised.find((e) => this.isRevocation(e));
      if (revocation) {
        throw revocation as Error;
      }
      signal?.throwIfAborted();

      const fallbackErrors = raised.map(asError);
      // The primary failed first. It counts too: if it can be retried, so can the
      // request, also when every fallback failed for good.
      const backendErrors = [primaryError, ...fallbackErrors];

      throw new RouterError({
        code: ErrorCode.ALL_BACKENDS_FAILED,
        message: `All parallel fallback backends failed: ${fallbackErrors.map((e) => e.message).join(', ')}`,
        attemptedBackends: [...attemptedBackends, ...available],
        backendErrors,
        cause: primaryError,
        provenance: { router: this.metadata.name },
      });
    }
  }

  /**
   * Check circuit breaker state.
   */
  private checkCircuitBreaker(name: string, state: BackendState): void {
    const policy = this.breakerPolicy(state);
    if (!policy.enabled) {
      return;
    }

    if (state.circuitBreakerState === 'open') {
      // Check if the rest period of *this open* has passed.
      const timeout = state.circuitRestMs ?? policy.timeout;
      if (state.circuitOpenedAt && Date.now() - state.circuitOpenedAt > timeout) {
        state.circuitBreakerState = 'half-open';
      } else {
        throw new AdapterError({
          code: ErrorCode.PROVIDER_UNAVAILABLE,
          message: `Circuit breaker is open for backend '${name}'`,
          isRetryable: true,
          provenance: { router: this.metadata.name, backend: name },
        });
      }
    }
  }

  /**
   * Get list of available backends.
   *
   * `'chat'` (default) leaves out backends with no chat support -- decision-
   * or embedding-only adapters would only fail a chat request with
   * `UNSUPPORTED_FEATURE`. `embed()` and `decide()` ask for `'any'` and
   * filter by their own capability.
   */
  private getAvailableBackends(capability: 'chat' | 'any' = 'chat'): string[] {
    const available: string[] = [];

    for (const [name, state] of this.backends.entries()) {
      if (
        state.isHealthy &&
        state.circuitBreakerState !== 'open' &&
        (capability === 'any' || this.hasChat(state.adapter))
      ) {
        available.push(name);
      }
    }

    return available;
  }

  /** Whether the adapter can serve chat (streaming or not). */
  private hasChat(adapter: BackendAdapter): boolean {
    return supportsChat(adapter) || supportsChatStream(adapter);
  }

  /** A registered backend that cannot serve chat (decision-/embedding-only). */
  private isDecisionOnly(name: string): boolean {
    const state = this.backends.get(name);
    return state !== undefined && !this.hasChat(state.adapter);
  }

  /** {@link Router.isBackendAvailable}, and able to serve chat. */
  private isChatBackendAvailable(name: string): boolean {
    const state = this.backends.get(name);
    return this.isBackendAvailable(name) && state !== undefined && this.hasChat(state.adapter);
  }

  /**
   * Check if a backend is available to be routed to.
   *
   * This is the exact predicate routing uses, so it is the only reliable way
   * to pre-flight "will a request actually go where I ask?". It is stricter
   * than {@link Router.isCircuitBreakerOpen}, which answers only the circuit
   * half: a backend that failed its last health check is unhealthy and will
   * not be routed to even though its circuit is closed.
   *
   * Returns `false` for a name that is not registered.
   */
  isBackendAvailable(name: string): boolean {
    const state = this.backends.get(name);
    if (!state) {
      return false;
    }
    return state.isHealthy && state.circuitBreakerState !== 'open';
  }

  /**
   * Routing: explicit backend selection.
   */
  private routeExplicit(preferredBackend?: string): string | null {
    if (preferredBackend && this.isChatBackendAvailable(preferredBackend)) {
      return preferredBackend;
    }
    return null;
  }

  /**
   * Routing: model-based selection.
   */
  private routeByModel(request: IRChatRequest): string | null {
    const model = request.parameters?.model;
    if (!model) {
      return null;
    }

    // Check exact mapping
    const exactMatch = this.modelMapping.get(model);
    if (exactMatch && this.isChatBackendAvailable(exactMatch)) {
      return exactMatch;
    }

    // Check pattern matching
    for (const pattern of this.modelPatterns) {
      if (pattern.pattern.test(model) && this.isChatBackendAvailable(pattern.backend)) {
        return pattern.backend;
      }
    }

    return null;
  }

  /**
   * Routing: cost-optimized selection. A backend without requests costs 0, so it is tried
   * first. A backend whose cost is not known comes after those with a known cost.
   */
  private routeByCost(_request: IRChatRequest): string | null {
    if (!this.config.trackCost) {
      return null;
    }

    let bestBackend: string | null = null;
    let lowestAvgCost = Infinity;

    for (const [name, state] of this.backends.entries()) {
      if (!this.isChatBackendAvailable(name)) {
        continue;
      }

      const stats = this.calculateBackendStats(state);
      const avgCost = stats.averageCost ?? Infinity;

      if (bestBackend === null || avgCost < lowestAvgCost) {
        lowestAvgCost = avgCost;
        bestBackend = name;
      }
    }

    return bestBackend;
  }

  /**
   * Routing: latency-optimized selection.
   */
  private routeByLatency(): string | null {
    if (!this.config.trackLatency) {
      return null;
    }

    let bestBackend: string | null = null;
    let lowestLatency = Infinity;

    for (const [name, state] of this.backends.entries()) {
      if (!this.isChatBackendAvailable(name)) {
        continue;
      }

      const stats = this.calculateBackendStats(state);
      const avgLatency = stats.averageLatencyMs;

      if (avgLatency < lowestLatency) {
        lowestLatency = avgLatency;
        bestBackend = name;
      }
    }

    return bestBackend;
  }

  /**
   * Routing: round-robin selection.
   */
  private routeRoundRobin(): string | null {
    const available = this.getAvailableBackends();
    if (available.length === 0) {
      return null;
    }

    const backend = available[this.roundRobinIndex % available.length];
    this.roundRobinIndex++;

    return backend ?? null;
  }

  /**
   * Routing: random selection.
   */
  private routeRandom(): string | null {
    const available = this.getAvailableBackends();
    if (available.length === 0) {
      return null;
    }

    const index = Math.floor(Math.random() * available.length);
    return available[index] ?? null;
  }

  /**
   * Select backend based on capability requirements.
   * Returns the backend name with the best matching model, or null if none match.
   */
  private async selectBackendByCapabilities(request: IRChatRequest): Promise<string | null> {
    // Extract capability requirements from request metadata
    const capabilityRequirements = request.metadata?.custom?.capabilityRequirements as
      | CapabilityRequirements
      | undefined;

    // Build requirements from config if not provided
    const requirements: CapabilityRequirements = {
      required: capabilityRequirements?.required,
      preferred: capabilityRequirements?.preferred,
      optimization: capabilityRequirements?.optimization ?? this.config.optimization ?? 'balanced',
      weights: capabilityRequirements?.weights ?? this.config.optimizationWeights,
    };

    // Collect available models from all backends
    const availableModels: BackendModel[] = [];

    for (const backendName of this.getAvailableBackends()) {
      const backend = this.backends.get(backendName)?.adapter;
      if (!backend) {
        continue;
      }

      // Try to get models from backend's listModels()
      if (typeof backend.listModels === 'function') {
        try {
          const result = await backend.listModels();
          for (const model of result.models) {
            availableModels.push({ model, backend: backendName });
          }
        } catch {
          // If listModels fails, try to infer from requested model
          const requestedModel = request.parameters?.model;
          if (requestedModel) {
            const inferredModel: AIModel = {
              id: requestedModel,
              name: requestedModel,
              capabilities: inferCapabilities(requestedModel),
            };
            availableModels.push({ model: inferredModel, backend: backendName });
          }
        }
      } else {
        // Backend doesn't support listModels, try to infer from requested model
        const requestedModel = request.parameters?.model;
        if (requestedModel) {
          const inferredModel: AIModel = {
            id: requestedModel,
            name: requestedModel,
            capabilities: inferCapabilities(requestedModel),
          };
          availableModels.push({ model: inferredModel, backend: backendName });
        }
      }
    }

    if (availableModels.length === 0) {
      return null;
    }

    // Find best match
    const bestMatch = findBestModel(requirements, availableModels);

    if (!bestMatch?.meetsRequirements) {
      return null;
    }

    return bestMatch.backend;
  }

  /**
   * Calculate backend statistics.
   */
  private calculateBackendStats(state: BackendState): BackendStats {
    const successRate =
      state.totalRequests > 0 ? (state.successfulRequests / state.totalRequests) * 100 : 0;

    const sortedLatencies = [...state.latencies].sort((a, b) => a - b);
    const avgLatency =
      sortedLatencies.length > 0
        ? sortedLatencies.reduce((a, b) => a + b, 0) / sortedLatencies.length
        : 0;

    const p50 = sortedLatencies[Math.floor(sortedLatencies.length * 0.5)] ?? 0;
    const p95 = sortedLatencies[Math.floor(sortedLatencies.length * 0.95)] ?? 0;
    const p99 = sortedLatencies[Math.floor(sortedLatencies.length * 0.99)] ?? 0;

    // Unknown, not 0, when requests were answered and none of them had a known cost.
    const costKnown =
      this.config.trackCost && (state.pricedRequests > 0 || state.successfulRequests === 0);

    return {
      totalRequests: state.totalRequests,
      successfulRequests: state.successfulRequests,
      failedRequests: state.failedRequests,
      successRate,
      averageLatencyMs: avgLatency,
      p50LatencyMs: p50,
      p95LatencyMs: p95,
      p99LatencyMs: p99,
      totalCost: costKnown ? state.totalCost : undefined,
      averageCost: costKnown ? state.totalCost / (state.pricedRequests || 1) : undefined,
    };
  }

  /**
   * Create backend info from state.
   */
  private createBackendInfo(name: string, state: BackendState): BackendInfo {
    return {
      name,
      adapter: state.adapter,
      metadata: state.adapter.metadata,
      isHealthy: state.isHealthy,
      lastHealthCheck: state.lastHealthCheck,
      circuitBreakerState: state.circuitBreakerState,
      consecutiveFailures: state.consecutiveFailures,
      circuitBreaker: this.breakerPolicy(state),
      inFlight: state.inFlight,
      stats: this.calculateBackendStats(state),
    };
  }

  /**
   * Start periodic health checking.
   */
  private startHealthChecking(): void {
    if (this.healthCheckInterval) {
      return;
    }

    const interval = this.config.healthCheckInterval ?? 0;
    if (interval <= 0) {
      return;
    }

    this.healthCheckInterval = setInterval(() => {
      this.checkHealth().catch(() => {
        // Ignore errors in background health checks
      });
    }, interval);
  }

  /**
   * Wait for the first promise to fulfill with `.success === true`, only
   * settling on failure once *every* promise has settled unsuccessfully.
   *
   * Unlike `Promise.race()`, a fast failure does not preempt a slower
   * backend that would have succeeded -- the whole point of "first success"
   * parallel dispatch / fallback is to race on success, not on settlement.
   */
  private async raceFirstSuccess<T extends { success: boolean }>(
    promises: Promise<T>[]
  ): Promise<{ winner: T | null; settled: T[] }> {
    return new Promise((resolve) => {
      const settled: T[] = [];
      let remaining = promises.length;
      let resolved = false;

      for (const p of promises) {
        void p.then((result) => {
          settled.push(result);

          if (result.success) {
            if (!resolved) {
              resolved = true;
              resolve({ winner: result, settled });
            }
            return;
          }

          remaining -= 1;
          if (remaining === 0 && !resolved) {
            resolved = true;
            resolve({ winner: null, settled });
          }
        });
      }
    });
  }

  /**
   * Wrap unknown error as AdapterError.
   */
  private wrapError(error: unknown): AdapterError {
    if (error instanceof AdapterError) {
      return error;
    }

    return new AdapterError({
      code: ErrorCode.INTERNAL_ERROR,
      message: error instanceof Error ? error.message : String(error),
      isRetryable: false,
      provenance: { router: this.metadata.name },
      cause: error instanceof Error ? error : undefined,
    });
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Create a new Router instance.
 */
export function createRouter(config?: Partial<RouterConfig>): Router {
  return new Router(config);
}
