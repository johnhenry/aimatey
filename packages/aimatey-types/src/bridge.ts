/**
 * Bridge Types and Interfaces
 *
 * The Bridge is the primary developer-facing API for the Universal AI Adapter System.
 * It connects a frontend adapter to one or more backend adapters, with embedded
 * router and middleware stack for orchestration and cross-cutting concerns.
 *
 * @module
 */

import type {
  FrontendAdapter,
  BackendAdapter,
  InferFrontendRequest,
  InferFrontendResponse,
  InferFrontendStreamChunk,
} from './adapters.js';
import type { Router, RouterConfig } from './router.js';
import type { Middleware, StreamingMiddleware } from './middleware.js';
import type { IRChatRequest, IRChatResponse, StreamContractViolation } from './ir.js';
import type { ErrorCode } from './errors.js';

// ============================================================================
// Bridge Configuration
// ============================================================================

/**
 * Configuration options for Bridge.
 */
export interface BridgeConfig {
  /**
   * Enable debug mode with detailed logging.
   * @default false
   */
  readonly debug?: boolean;

  /**
   * Time limit in milliseconds for each `chat()` and `executeIR()`, and for `chatStream()` and
   * `executeIRStream()` until the first chunk. It is for the whole call, with all retries, all
   * backends of a router and the middleware. The call then fails with a retryable
   * `PROVIDER_TIMEOUT`. `0` is no limit. Not for `embed()` and `decide()`.
   * @default none
   */
  readonly timeout?: number;

  /**
   * Maximum retries for transient failures. The wait before each is 1 second, then 2, 4, 8 and at
   * last 10, or the `retry-after` of the provider if that is longer, up to 60 seconds. `embed()` uses it for a long input that is sent in
   * parts: a part after the first is tried again after a 429, or a 503 with `retry-after`, before
   * a router gives the whole input to the next backend. All waits together are 60
   * seconds at most for each backend. Not for `decide()`.
   * @default 0
   */
  readonly retries?: number;

  /**
   * Default model to use if not specified in request.
   */
  readonly defaultModel?: string;

  /**
   * Router configuration (if using router as backend).
   */
  readonly routerConfig?: Partial<RouterConfig>;

  /**
   * Automatically add request ID to metadata if not present.
   * @default true
   */
  readonly autoRequestId?: boolean;

  /**
   * Called when a streamed response breaks the `IRChatStream` contract
   * (#126, #119, #125): it ended without a terminal chunk (the bridge then
   * synthesizes a `stream-truncated` error chunk), `accumulated` or
   * `done.message` disagrees with the sum of the deltas, or a resumption marker
   * does not continue the numbering.
   *
   * Setting it is the dev/test-mode switch: the text-consistency checks cost a
   * string comparison per chunk, so they run only when a callback is supplied.
   * The termination guard always runs; this callback is merely told when it
   * fired. A callback that throws is ignored -- a diagnostic hook must not be
   * able to fail a stream. The first error of a hook is shown with `console.warn`.
   */
  readonly onContractViolation?: (violation: StreamContractViolation) => void;

  /**
   * Custom configuration options.
   */
  readonly custom?: Record<string, unknown>;
}

// ============================================================================
// Request Options
// ============================================================================

/**
 * Per-request options for overriding defaults.
 */
export interface RequestOptions {
  /**
   * Time limit of this call in milliseconds, instead of that of the bridge. `0` is no limit. See
   * {@link BridgeConfig.timeout}.
   */
  readonly timeout?: number;

  /**
   * AbortSignal for request cancellation.
   */
  readonly signal?: AbortSignal;

  /**
   * Per-request backend override, by the name the backend was registered under.
   *
   * Only meaningful when the bridge's backend is a `Router`; with a single backend
   * adapter there is no routing to override and the option is ignored.
   *
   * The bridge folds this into `metadata.custom.backend`, which is the channel the
   * router reads its explicit routing decision from. It is applied last, so it wins
   * over both a `metadata.custom.backend` already on the request and a `backend` key
   * passed through {@link RequestOptions.metadata}.
   *
   * An unregistered name is rejected up front with an `AdapterError` carrying
   * `ErrorCode.ROUTING_FAILED`, so a typo cannot be silently served by a different
   * provider. A name that *is* registered but is currently unhealthy or has an open
   * circuit breaker is not an error - the router's normal fallback applies.
   *
   * @example
   * ```typescript
   * await bridge.chat(request, { backend: 'anthropic' });
   * ```
   */
  readonly backend?: string;

  /**
   * `chatStream()` only: throw when the backend fails before its first chunk
   * (it throws, or its first chunk is an IR `error` chunk), as `chat()` does,
   * instead of yielding the frontend's in-band error frame. The error keeps
   * its code and status, so an HTTP server can still answer with a real
   * error response (429, 401, ...) rather than a 200 stream that fails.
   * Failures after the first chunk are yielded as error frames either way.
   *
   * @default false
   */
  readonly throwBeforeFirstChunk?: boolean;

  /**
   * Changes the text of the answer, after all middleware and before the
   * frontend converts it, so it works the same with every frontend.
   *
   * `chat()` gives it the whole text, `chatStream()` the text of each chunk,
   * which can end anywhere, also in the middle of a word. A simple
   * `text.replace(...)` is therefore no safe filter for a stream: a word that
   * comes in two chunks passes.
   *
   * Tool calls, their arguments, and reasoning do not pass through it. Middleware
   * and bridge events, for example for a cache or a log, get the text from before.
   * `raw` and citations are not in the answer then, because they have the old text.
   *
   * It must return a string. Anything else, also a promise, fails the request.
   */
  readonly transformText?: (text: string) => string;

  /**
   * Streams only: gives the text for an error that goes to the client in the stream. It
   * gets the error with its full text, so this is also the place to log it. Of its `details`,
   * the client gets only the codes, the status, the request id and what is said about a retry.
   *
   * Without it, the client gets the text of the error, which can be the one of the provider.
   * `maskIdentifiers()` and `toUserMessage()` of `@johnhenry/aimatey-errors` give a text for
   * clients. An error that is thrown, as with `throwBeforeFirstChunk`, does not pass through it.
   */
  readonly describeError?: (error: Error) => string;

  /**
   * `false`: leave out what is up to the owner of the key, with a warning. That is, tools that the
   * provider runs, such as web search and code execution, files of the workspace by `file_id`, and
   * every field in `parameters.custom` that is not known to do without them. So `service_tier`,
   * `store: true` and `inference_geo` are left out too, and so is a choice of the router's backend
   * in `metadata.custom`. Set it when the request comes from someone
   * else; the HTTP servers of this library do that by default. Middleware runs after it, and can
   * set these fields.
   *
   * @default true
   */
  readonly providerTools?: boolean;

  /**
   * Additional metadata to attach to request.
   */
  readonly metadata?: Record<string, unknown>;

  /**
   * Caller this request is made on behalf of; becomes
   * `metadata.principal` on the IR request, overriding any principal the
   * frontend adapter already put there.
   *
   * Set it on every request in a deployment that serves more than one user
   * or tenant. Middleware that shares state between requests -- the caching
   * middleware above all -- keys on it to keep callers apart, and the cache
   * declines to store a request that has no principal rather than risk
   * serving it to somebody else (#44).
   *
   * @example
   * ```typescript
   * await bridge.chat(request, { principal: `tenant-${tenantId}:user-${userId}` });
   * ```
   */
  readonly principal?: string;

  /**
   * Skip middleware execution for this request.
   * @default false
   */
  readonly skipMiddleware?: boolean;

  /**
   * Custom request options.
   */
  readonly custom?: Record<string, unknown>;
}

// ============================================================================
// Bridge Events
// ============================================================================

/**
 * Event types emitted by Bridge.
 */
export const BridgeEventType = {
  REQUEST_START: 'request:start',
  REQUEST_SUCCESS: 'request:success',
  REQUEST_ERROR: 'request:error',
  REQUEST_CANCELLED: 'request:cancelled',
  STREAM_START: 'stream:start',
  STREAM_CHUNK: 'stream:chunk',
  STREAM_COMPLETE: 'stream:complete',
  STREAM_ERROR: 'stream:error',
  BACKEND_SELECTED: 'backend:selected',
  BACKEND_FAILOVER: 'backend:failover',
  MIDDLEWARE_EXECUTED: 'middleware:executed',
} as const;

export type BridgeEventType = (typeof BridgeEventType)[keyof typeof BridgeEventType];

/**
 * Base event interface.
 */
export interface BridgeEvent {
  readonly type: BridgeEventType;
  readonly timestamp: number;
  readonly requestId?: string;
}

/**
 * Request event with request details.
 */
export interface RequestEvent extends BridgeEvent {
  readonly type:
    | typeof BridgeEventType.REQUEST_START
    | typeof BridgeEventType.REQUEST_SUCCESS
    | typeof BridgeEventType.REQUEST_ERROR
    | typeof BridgeEventType.REQUEST_CANCELLED;
  readonly request: IRChatRequest;
  readonly response?: IRChatResponse;
  readonly error?: Error;
  readonly durationMs?: number;
}

/**
 * Stream event with stream details.
 */
export interface StreamEvent extends BridgeEvent {
  readonly type:
    | typeof BridgeEventType.STREAM_START
    | typeof BridgeEventType.STREAM_CHUNK
    | typeof BridgeEventType.STREAM_COMPLETE
    | typeof BridgeEventType.STREAM_ERROR;
  readonly request: IRChatRequest;
  readonly response?: IRChatResponse;
  readonly chunkSequence?: number;
  readonly error?: Error;
  readonly durationMs?: number;
}

/**
 * A router tries a backend for a request.
 *
 * Each attempt gives one `backend:selected`, just before it. If the backend takes over
 * from one that failed, a `backend:failover` comes first.
 *
 * The event has names and codes only, so that it can go to a log as it is: no request, no
 * error object and no text of an error, which can quote a message or a key.
 */
export interface BackendEvent extends BridgeEvent {
  readonly type: typeof BridgeEventType.BACKEND_SELECTED | typeof BridgeEventType.BACKEND_FAILOVER;
  /** The name under which the backend is registered in the router. */
  readonly backend: string;
  /**
   * `backend:failover`: the backend that was tried before. Not set if no backend could be
   * selected at first.
   */
  readonly previousBackend?: string;
  /** `backend:failover`: the code of the failure, `UNKNOWN_ERROR` if it had none. */
  readonly reason?: ErrorCode;
  /** Never set. */
  readonly request?: IRChatRequest;
  /** Never set. */
  readonly response?: IRChatResponse;
  /** Never set, see `reason`. */
  readonly error?: Error;
}

/**
 * Middleware event with middleware details.
 */
export interface MiddlewareEvent extends BridgeEvent {
  readonly type: typeof BridgeEventType.MIDDLEWARE_EXECUTED;
  readonly middlewareName: string;
  readonly durationMs: number;
  readonly phase: 'request' | 'response';
  readonly request?: IRChatRequest;
  readonly response?: IRChatResponse;
  readonly error?: Error;
}

/**
 * Union of all event types.
 */
export type BridgeEventData = RequestEvent | StreamEvent | BackendEvent | MiddlewareEvent;

/**
 * Event listener function.
 */
export type BridgeEventListener = (event: BridgeEventData) => void | Promise<void>;

// ============================================================================
// Bridge Statistics
// ============================================================================

/**
 * Runtime statistics collected by Bridge.
 */
export interface BridgeStats {
  /**
   * Total requests processed.
   */
  readonly totalRequests: number;

  /**
   * Successful requests.
   */
  readonly successfulRequests: number;

  /**
   * Failed requests.
   */
  readonly failedRequests: number;

  /**
   * Success rate (0-100).
   */
  readonly successRate: number;

  /**
   * Total streaming requests.
   */
  readonly streamingRequests: number;

  /**
   * Average request latency in milliseconds.
   */
  readonly averageLatencyMs: number;

  /**
   * P50 latency in milliseconds.
   */
  readonly p50LatencyMs: number;

  /**
   * P95 latency in milliseconds.
   */
  readonly p95LatencyMs: number;

  /**
   * P99 latency in milliseconds.
   */
  readonly p99LatencyMs: number;

  /**
   * Backend usage breakdown (backend name → request count).
   */
  readonly backendUsage: Record<string, number>;

  /**
   * Error breakdown (error code → count).
   */
  readonly errorBreakdown: Record<string, number>;

  /**
   * When statistics were last reset.
   */
  readonly sinceTimestamp: number;
}

// ============================================================================
// Main Bridge Interface
// ============================================================================

/**
 * The Bridge connects frontend and backend adapters with routing and middleware.
 *
 * @template TFrontend Frontend adapter type
 */
export interface Bridge<TFrontend extends FrontendAdapter = FrontendAdapter> {
  /**
   * Frontend adapter for this bridge.
   */
  readonly frontend: TFrontend;

  /**
   * Backend adapter or router.
   */
  readonly backend: BackendAdapter | Router;

  /**
   * Bridge configuration.
   */
  readonly config: BridgeConfig;

  // ==========================================================================
  // Core Request Methods
  // ==========================================================================

  /**
   * Execute a non-streaming chat completion request.
   */
  chat(
    request: InferFrontendRequest<TFrontend>,
    options?: RequestOptions
  ): Promise<InferFrontendResponse<TFrontend>>;

  /**
   * Execute a streaming chat completion request.
   */
  chatStream(
    request: InferFrontendRequest<TFrontend>,
    options?: RequestOptions
  ): AsyncGenerator<InferFrontendStreamChunk<TFrontend>, void, undefined>;

  // ==========================================================================
  // Middleware Management
  // ==========================================================================

  /**
   * Add middleware to the bridge's middleware stack.
   *
   * Runs on both `chat()` and `chatStream()`; on the streaming path the
   * middleware is adapted (request phase before the backend, response phase
   * after the stream is consumed).
   */
  use(middleware: Middleware): Bridge<TFrontend>;

  /**
   * Add stream-native middleware to the bridge's middleware stack.
   *
   * Runs on `chatStream()` only, interleaved with `use()` middleware in
   * registration order.
   */
  useStreaming(middleware: StreamingMiddleware): Bridge<TFrontend>;

  /**
   * Remove middleware from the stack.
   */
  removeMiddleware(middleware: Middleware): Bridge<TFrontend>;

  /**
   * Remove stream-native middleware from the stack.
   */
  removeStreamingMiddleware(middleware: StreamingMiddleware): Bridge<TFrontend>;

  /**
   * Clear all middleware from the stack (both standard and streaming).
   */
  clearMiddleware(): Bridge<TFrontend>;

  /**
   * Get all middleware registered through `use()`.
   */
  getMiddleware(): readonly Middleware[];

  /**
   * Get all stream-native middleware registered through `useStreaming()`.
   */
  getStreamingMiddleware(): readonly StreamingMiddleware[];

  // ==========================================================================
  // Event Handling
  // ==========================================================================

  /**
   * Register event listener.
   */
  on(event: BridgeEventType | '*', listener: BridgeEventListener): Bridge<TFrontend>;

  /**
   * Unregister event listener.
   */
  off(event: BridgeEventType | '*', listener: BridgeEventListener): Bridge<TFrontend>;

  /**
   * Register one-time event listener.
   */
  once(event: BridgeEventType, listener: BridgeEventListener): Bridge<TFrontend>;

  // ==========================================================================
  // Statistics & Monitoring
  // ==========================================================================

  /**
   * Get runtime statistics.
   */
  getStats(): BridgeStats;

  /**
   * Reset statistics.
   */
  resetStats(): void;

  // ==========================================================================
  // Utility Methods
  // ==========================================================================

  /**
   * Get router instance (if backend is a router).
   */
  getRouter(): Router | null;

  /**
   * Clone bridge with new configuration.
   */
  clone(config: Partial<BridgeConfig>): Bridge<TFrontend>;

  /**
   * Clean up resources.
   */
  dispose(): void;
}

// ============================================================================
// Bridge Factory Functions
// ============================================================================

/**
 * Bridge builder for fluent API.
 */
export interface BridgeBuilder<TFrontend extends FrontendAdapter = FrontendAdapter> {
  withFrontend<T extends FrontendAdapter>(frontend: T): BridgeBuilder<T>;
  withBackend(backend: BackendAdapter | Router): BridgeBuilder<TFrontend>;
  withConfig(config: Partial<BridgeConfig>): BridgeBuilder<TFrontend>;
  withMiddleware(middleware: Middleware): BridgeBuilder<TFrontend>;
  build(): Bridge<TFrontend>;
}
