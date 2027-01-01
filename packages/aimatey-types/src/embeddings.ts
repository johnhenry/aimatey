/**
 * Embedding Types
 *
 * IR types for embedding generation across providers. Mirrors the chat IR:
 * a universal request/response pair with provenance metadata and warnings,
 * executed by backend adapters that opt in via the optional `embed()`
 * method on `BackendAdapter`.
 *
 * @module
 */

import type { IRMetadata } from './ir.js';

/**
 * Parameters for an embedding request.
 */
export interface IREmbedParameters {
  /** Embedding model id (falls back to the backend's default). */
  readonly model?: string;

  /**
   * Requested output dimensions. Passed natively when the provider supports
   * it (`supportsEmbeddingDimensions` capability); otherwise the Bridge can
   * normalize vectors client-side (see `EmbedOptions.dimensionStrategy`).
   */
  readonly dimensions?: number;

  /**
   * Intended downstream use of the embeddings. Mapped to provider-specific
   * hints (Cohere and NVIDIA `input_type`, Gemini `taskType`) when supported.
   */
  readonly inputType?: 'query' | 'document' | 'classification' | 'clustering';

  /** Truncate over-long inputs provider-side when supported. */
  readonly truncate?: boolean;

  /**
   * Most inputs that one request to a provider may have. Only for a backend that splits long
   * inputs itself (`splitsEmbeddings`); it also keeps the limit of each provider.
   */
  readonly maxBatchSize?: number;

  /**
   * How often a part of a long input after the first is tried again when the provider has too much
   * to do. Only for a backend that splits long inputs itself (`splitsEmbeddings`). `Bridge` sets
   * it to its own `retries`.
   * @default 0
   */
  readonly retries?: number;

  /** End-user identifier for abuse monitoring (providers that accept it). */
  readonly user?: string;

  /** Provider-specific passthrough parameters. */
  readonly custom?: Record<string, unknown>;
}

/**
 * Universal embedding request.
 */
export interface IREmbedRequest {
  /** One input string or a batch. Order is preserved in the response. */
  readonly input: string | readonly string[];

  readonly parameters?: IREmbedParameters;

  /** Request metadata (requestId, provenance, warnings). */
  readonly metadata: IRMetadata;
}

/**
 * A single embedding vector, positionally linked to its input.
 */
export interface IREmbedding {
  /** Index of the corresponding input (stable across batch chunking). */
  readonly index: number;

  /** The embedding vector. */
  readonly vector: readonly number[];
}

/**
 * Token usage for an embedding request.
 */
export interface IREmbedUsage {
  readonly promptTokens: number;
  readonly totalTokens: number;
  readonly details?: Record<string, unknown>;
}

/**
 * Universal embedding response.
 */
export interface IREmbedResponse {
  /** Embeddings in input order. */
  readonly embeddings: readonly IREmbedding[];

  /** Model that produced the embeddings. */
  readonly model: string;

  /** Dimensionality of the returned vectors. */
  readonly dimensions: number;

  readonly usage?: IREmbedUsage;

  /** Response metadata (provenance, warnings — e.g. dimension normalization). */
  readonly metadata: IRMetadata;

  /** Raw provider response for debugging. */
  readonly raw?: Record<string, unknown>;
}

// ============================================================================
// Bridge Embedding API
// ============================================================================

/**
 * Options for `Bridge.embed()`.
 */
export interface EmbedOptions {
  /** Embedding model id. */
  readonly model?: string;

  /** Target output dimensions, a whole number above 0. */
  readonly dimensions?: number;

  /**
   * How to reach the target dimensions when the provider lacks native
   * support:
   * - 'truncate' (default): drop trailing components + L2 re-normalize; shorter vectors stay
   *   as they are, with a warning, and `dimensions` of the response is their real length
   * - 'pad': zero-pad shorter vectors
   * - 'native-only': error if the provider cannot do it natively
   */
  readonly dimensionStrategy?: 'truncate' | 'pad' | 'native-only';

  /** Intended downstream use (mapped to provider hints when supported). */
  readonly inputType?: IREmbedParameters['inputType'];

  /**
   * Override the per-request batch size (defaults to the backend's limit). Behind a router,
   * and for a backend with `splitsEmbeddings`, it can only lower the limit of the backend.
   */
  readonly maxBatchSize?: number;

  /** Abort signal. */
  readonly signal?: AbortSignal;

  /** Extra metadata merged into the request's custom metadata. */
  readonly metadata?: Record<string, unknown>;

  /**
   * Caller this request is made on behalf of; becomes
   * `metadata.principal` on the IR request.
   *
   * Required for embedding requests to be cacheable when a deployment
   * serves more than one user or tenant -- see {@link IRMetadata.principal}.
   */
  readonly principal?: string;

  /** Provider-specific passthrough parameters. */
  readonly custom?: Record<string, unknown>;
}

/**
 * What `Bridge.embed()` tells its middleware next to the request.
 */
export interface EmbedContext {
  /**
   * Which backend a request belongs to; vectors of two sources must not be mixed. Behind a
   * router it is the first backend that the router prefers, also while that one is down.
   */
  readonly source: (request: IREmbedRequest) => Promise<string>;
}

/**
 * Middleware for embedding requests.
 *
 * A lightweight functional chain, separate from the chat middleware stack
 * (whose context types are chat-specific). Registered via
 * `bridge.useEmbed()`; runs outermost-first.
 */
export type EmbedMiddleware = (
  request: IREmbedRequest,
  next: (request: IREmbedRequest) => Promise<IREmbedResponse>,
  /** Missing if something other than `Bridge.embed()` calls the middleware. */
  context?: EmbedContext
) => Promise<IREmbedResponse>;
