/**
 * HTTP Core Types
 *
 * Unified type definitions for the HTTP adapter system.
 * These types allow us to write core logic once and adapt it to any framework.
 *
 * @module
 */

import type { StreamFraming } from './stream-framing.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Bridge } from '@johnhenry/aimatey-core';
import type { FrontendAdapter } from '@johnhenry/aimatey-types';

// ============================================================================
// Configuration Types (Must be defined first - no circular dependencies)
// ============================================================================

/**
 * CORS configuration options
 */
export interface CORSOptions {
  /**
   * Allowed origins (default: '*', every website). A function has to return `true`, not a
   * promise. Regular expressions are not supported; use a function.
   */
  origin?: string | string[] | ((origin: string) => boolean);

  /**
   * Allowed HTTP methods (default: 'GET, POST, OPTIONS')
   */
  methods?: string | string[];

  /**
   * Allowed headers (default: 'Content-Type, Authorization')
   */
  allowedHeaders?: string | string[];

  /**
   * Exposed headers
   */
  exposedHeaders?: string | string[];

  /**
   * Allow credentials, such as cookies (default: true). Only sent for origins from a list
   * or a function, never when `origin` allows every website.
   */
  credentials?: boolean;

  /**
   * Max age for preflight cache in seconds (default: 86400)
   */
  maxAge?: number;
}

/**
 * Route matching configuration
 */
export interface RouteConfig {
  /**
   * Path pattern to match (supports simple wildcards)
   * Examples: '/v1/chat/completions', '/v1/messages', '/v1/*'
   */
  path: string;

  /**
   * HTTP methods to match (default: ['POST'])
   */
  methods?: string[];

  /**
   * Frontend adapter to use for this route
   */
  frontend: FrontendAdapter;

  /**
   * Optional bridge to use (overrides default)
   */
  bridge?: Bridge;

  /**
   * Per-route rate limit. Replaces the handler's global rate limit for
   * requests matching this route.
   */
  rateLimit?: GenericRateLimitOptions;
}

/**
 * Matched route information
 */
export interface MatchedRoute {
  /**
   * Route configuration
   */
  config: RouteConfig;

  /**
   * Path parameters (if any)
   */
  params: Record<string, string>;
}

// ============================================================================
// Generic Request/Response Interfaces (Framework-agnostic)
// ============================================================================

/**
 * Generic HTTP request interface (framework-agnostic)
 */
export interface GenericRequest {
  /**
   * HTTP method (GET, POST, etc.)
   */
  method: string;

  /**
   * Full request URL
   */
  url: string;

  /**
   * Request headers (normalized to lowercase keys)
   */
  headers: Record<string, string>;

  /**
   * Parsed request body (null if not yet parsed)
   */
  body: any;

  /**
   * URL parameters (e.g., /users/:id -> { id: '123' })
   */
  params?: Record<string, string>;

  /**
   * Query string parameters
   */
  query?: Record<string, string>;

  /**
   * Client IP address
   */
  ip?: string;
}

/**
 * Options for {@link GenericResponse.stream}.
 */
export interface GenericStreamOptions {
  /** Wire framing for the stream (default `'generic'`: SSE ending in `data: [DONE]`). */
  framing?: StreamFraming;
}

/**
 * Generic HTTP response interface (framework-agnostic)
 */
export interface GenericResponse {
  /**
   * Set HTTP status code
   */
  status(code: number): void;

  /**
   * Set response header
   */
  header(name: string, value: string): void;

  /**
   * Get a response header, also one that the application set before the handler
   */
  getHeader?(name: string): string | undefined;

  /**
   * Send JSON response
   */
  send(data: any): void;

  /**
   * Send a streaming response. `options.framing` picks the wire format
   * (SSE with `[DONE]` for OpenAI/generic, Gemini SSE or JSON array, Ollama
   * NDJSON...); without it the response is SSE `data:` lines ending in
   * `data: [DONE]`, as before.
   */
  stream(
    generator: AsyncGenerator<any, void, undefined>,
    options?: GenericStreamOptions
  ): Promise<void>;

  /**
   * Check if response is writable
   */
  isWritable(): boolean;

  /**
   * Whether the status and the headers are sent, also by code that does not use this object
   */
  readonly headersSent?: boolean;

  /**
   * Called before `onError`. The function that it returns is called after it, and tells what
   * `onError` did. If it touched nothing, the handler sends the built-in answer. Without this
   * method, an `onError` that sends nothing leaves the request without an answer.
   */
  watch?(): () => ResponseUse;

  /**
   * Aborted when the client disconnects before the response is complete. The
   * handler passes it to the provider request, which then stops at once.
   * Without it, a disconnect is noticed only when the next chunk is written.
   */
  readonly signal?: AbortSignal;
}

/**
 * Parsed HTTP request (after body parsing)
 */
export interface ParsedGenericRequest extends GenericRequest {
  /**
   * Parsed request body (guaranteed to be parsed)
   */
  body: any;

  /**
   * Whether streaming is requested
   */
  stream?: boolean;
}

// ============================================================================
// Generic Handler Types (Framework-agnostic)
// ============================================================================

/** What `onError` did with a response, see {@link GenericResponse.watch}. */
export interface ResponseUse {
  /** An answer was sent or begun, or the response of the server was used. A status alone is none. */
  readonly touched: boolean;
  /** The status that was set without an answer. */
  readonly status?: number;
}

/**
 * Auth validator for generic requests
 */
export type GenericAuthValidator = (req: GenericRequest) => boolean | Promise<boolean>;

/**
 * Error handler for generic requests/responses
 */
export type GenericErrorHandler = (
  error: Error,
  req: GenericRequest,
  res: GenericResponse
) => void | Promise<void>;

/**
 * Rate limit key generator for generic requests
 */
export type GenericRateLimitKeyGenerator = (req: GenericRequest) => string;

/**
 * Rate limit handler for generic requests/responses
 */
export type GenericRateLimitHandler = (
  req: GenericRequest,
  res: GenericResponse,
  retryAfter: number
) => void | Promise<void>;

/**
 * Generic rate limit options
 */
export interface GenericRateLimitOptions {
  /**
   * Maximum number of requests per window
   */
  max: number;

  /**
   * Time window in milliseconds (default: 60000 = 1 minute)
   */
  windowMs?: number;

  /**
   * Generate rate limit key from request (default: IP address)
   */
  keyGenerator?: GenericRateLimitKeyGenerator;

  /**
   * Handler called when rate limit exceeded
   */
  handler?: GenericRateLimitHandler;

  /**
   * Skip rate limiting for certain requests
   */
  skip?: (req: GenericRequest) => boolean | Promise<boolean>;

  /**
   * Custom headers to include in rate limit responses
   */
  headers?: boolean;
}

/**
 * Core handler options
 */
export interface CoreHandlerOptions {
  /**
   * Bridge instance connecting frontend and backend adapters
   */
  bridge: Bridge;

  /**
   * Which pages of other origins may use the handler. Off by default: a request from such
   * a page is answered with 403, unless the application already set
   * `Access-Control-Allow-Origin` for it. See {@link HTTPListenerOptions.cors}.
   */
  cors?: boolean | CORSOptions;

  /**
   * Host names of the server, for a server that only programs and pages on your computer or
   * in your network use. A request under another name gets a 403. `localhost` and IP
   * addresses are always allowed, so `[]` is enough for a server on localhost.
   *
   * Without it, a website can give a name of its own the address of your server (DNS
   * rebinding), and its pages count as pages of the server. Off by default, because a
   * deployed server needs its public name here.
   */
  allowedHosts?: readonly string[];

  /**
   * Authentication validator
   */
  validateAuth?: GenericAuthValidator;

  /**
   * Error handler: makes the answer. It gets the error with its full text. It is also called for
   * an error in a stream that has begun. `res.headersSent` is `true` then, and `res` sends
   * nothing: the client gets the error in the stream.
   *
   * If it sends nothing, for example because it only logs, the client gets the built-in answer. If
   * it only sets a status (400 or higher), that answer has it, with a general text. If it answers
   * later, return a promise that waits for that. If it uses `res.raw`, it has to answer itself.
   */
  onError?: GenericErrorHandler;

  /**
   * When `onError` throws an error: log it and send the built-in answer, with a general text.
   * Default `false`: `handle()` rejects with that error, for a framework that has error handling
   * of its own. It also rejects, with either setting, when the headers are already sent.
   * Always catch the promise of `handle()`; in Node.js an unhandled rejection ends the process.
   */
  answerFailedOnError?: boolean;

  /**
   * Custom response headers
   */
  headers?: Record<string, string>;

  /**
   * Request timeout in milliseconds
   */
  timeout?: number;

  /**
   * Path prefix for all routes
   */
  pathPrefix?: string;

  /**
   * Rate limiting configuration
   */
  rateLimit?: GenericRateLimitOptions;

  /**
   * Route configurations for multi-endpoint support
   */
  routes?: RouteConfig[];

  /**
   * Built-in health endpoints. When enabled, GET {path}, {path}/ready,
   * and {path}/live are served before route matching.
   * @default disabled
   */
  health?: {
    enabled: boolean;
    /** Base path. @default '/health' */
    path?: string;
  };

  /**
   * Built-in Prometheus metrics endpoint (GET, text exposition format).
   * @default disabled
   */
  metrics?: {
    enabled: boolean;
    /** Endpoint path. @default '/metrics' */
    path?: string;
    /** Require validateAuth for scrapes. @default true when validateAuth is set */
    auth?: boolean;
    /** Metric name prefix. @default 'ai_matey' */
    prefix?: string;
  };

  /**
   * OpenAI-compatible embeddings endpoint (POST {path}), executed via the
   * bridge's backend `embed()` capability.
   * @default disabled
   */
  embeddings?: {
    enabled: boolean;
    /** Endpoint path. @default '/v1/embeddings' */
    path?: string;
  };

  /**
   * Enable request/response logging
   */
  logging?: boolean;

  /**
   * Log function
   */
  log?: (message: string, ...args: any[]) => void;

  /**
   * Maximum request body size in bytes
   */
  maxBodySize?: number;

  /**
   * Enable streaming support
   */
  streaming?: boolean;

  /**
   * Let clients use what is up to the owner of the key: tools that the provider runs, such as web
   * search and code execution, files of the workspace, and fields that change the price or where
   * the data goes, such as `service_tier`, `store` and `inference_geo`. Without it they are left
   * out, with a warning in the IR; you can set them yourself in a middleware. Default: `false`.
   */
  providerTools?: boolean;
}

// ============================================================================
// Node.js-Specific Types (Backward Compatibility)
// ============================================================================

/**
 * HTTP request handler compatible with Node.js http.createServer
 */
export type HTTPRequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

/**
 * Auth validator function (Node.js-specific)
 * @deprecated Use GenericAuthValidator for framework-agnostic code
 */
export type AuthValidator = (req: IncomingMessage) => boolean | Promise<boolean>;

/**
 * Error handler function (Node.js-specific)
 * @deprecated Use GenericErrorHandler for framework-agnostic code
 */
export type ErrorHandler = (
  error: Error,
  req: IncomingMessage,
  res: ServerResponse
) => void | Promise<void>;

/**
 * Rate limit key generator (Node.js-specific)
 * @deprecated Use GenericRateLimitKeyGenerator for framework-agnostic code
 */
export type RateLimitKeyGenerator = (req: IncomingMessage) => string;

/**
 * Rate limit handler (called when limit exceeded) (Node.js-specific)
 * @deprecated Use GenericRateLimitHandler for framework-agnostic code
 */
export type RateLimitHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  retryAfter: number
) => void | Promise<void>;

/**
 * Rate limiting configuration (Node.js-specific)
 */
export interface RateLimitOptions {
  /**
   * Maximum number of requests per window
   */
  max: number;

  /**
   * Time window in milliseconds (default: 60000 = 1 minute)
   */
  windowMs?: number;

  /**
   * Generate rate limit key from request (default: IP address)
   */
  keyGenerator?: RateLimitKeyGenerator;

  /**
   * Handler called when rate limit exceeded
   */
  handler?: RateLimitHandler;

  /**
   * Skip rate limiting for certain requests
   */
  skip?: (req: IncomingMessage) => boolean | Promise<boolean>;

  /**
   * Custom headers to include in rate limit responses
   */
  headers?: boolean;
}

/**
 * HTTP listener configuration options
 * Supports both Node.js-specific and generic types for framework compatibility
 */
export interface HTTPListenerOptions {
  /**
   * Which pages of other origins may use the server (default: none)
   *
   * - Without it, or `false`: no CORS headers. A request from a page of another origin is
   *   answered with 403, unless the application already set `Access-Control-Allow-Origin`
   *   for it, for example with a CORS middleware before this handler.
   * - `{ origin: ['https://app.example.com'] }`: pages of these origins.
   * - `true`: every website that a user of the server visits. They can send requests and
   *   read the answers, also on localhost, so only with authentication or for a public API.
   *
   * Requests that do not come from a web page are not affected.
   */
  cors?: boolean | CORSOptions;

  /**
   * Host names of the server, for a server that only programs and pages on your computer or
   * in your network use. A request under another name gets a 403. `localhost` and IP
   * addresses are always allowed, so `[]` is enough for a server on localhost.
   *
   * Without it, a website can give a name of its own the address of your server (DNS
   * rebinding), and its pages count as pages of the server. Off by default, because a
   * deployed server needs its public name here.
   */
  allowedHosts?: readonly string[];

  /**
   * Authentication validator (accepts both Node.js and generic types)
   */
  validateAuth?: AuthValidator | GenericAuthValidator;

  /**
   * Error handler (accepts both Node.js and generic types)
   */
  onError?: ErrorHandler | GenericErrorHandler;

  /**
   * Custom response headers
   */
  headers?: Record<string, string>;

  /**
   * Request timeout in milliseconds (default: 30000)
   */
  timeout?: number;

  /**
   * Path prefix for all routes (e.g., '/v1')
   */
  pathPrefix?: string;

  /**
   * Rate limiting configuration (accepts both Node.js and generic types)
   */
  rateLimit?: RateLimitOptions | GenericRateLimitOptions;

  /**
   * Route configurations for multi-endpoint support
   */
  routes?: RouteConfig[];

  /**
   * Enable request/response logging (default: false)
   */
  logging?: boolean;

  /**
   * Log function (default: console.log)
   */
  log?: (message: string, ...args: any[]) => void;

  /**
   * Maximum request body size in bytes (default: 10MB)
   */
  maxBodySize?: number;

  /**
   * Enable streaming support (default: true)
   */
  streaming?: boolean;

  /**
   * Let clients use what is up to the owner of the key: tools that the provider runs, such as web
   * search and code execution, files of the workspace, and fields that change the price or where
   * the data goes, such as `service_tier`, `store` and `inference_geo`. Without it they are left
   * out, with a warning in the IR; you can set them yourself in a middleware. Default: `false`.
   */
  providerTools?: boolean;
}

// ============================================================================
// Internal Types
// ============================================================================

/**
 * Parsed HTTP request
 */
export interface ParsedRequest {
  /**
   * Request body (parsed JSON)
   */
  body: any;

  /**
   * Request headers
   */
  headers: Record<string, string>;

  /**
   * Request path (without query string)
   */
  path: string;

  /**
   * HTTP method
   */
  method: string;

  /**
   * Query parameters
   */
  query: Record<string, string>;

  /**
   * Whether streaming is requested
   */
  stream?: boolean;
}

/**
 * Rate limit state
 */
export interface RateLimitState {
  /**
   * Number of requests in current window
   */
  count: number;

  /**
   * Window start timestamp
   */
  resetTime: number;
}
