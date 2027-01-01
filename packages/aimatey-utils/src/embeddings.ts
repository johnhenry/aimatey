/**
 * Embedding Utilities
 *
 * Shared helpers for embedding support: batch chunking, dimension
 * normalization, similarity, capability detection, and OpenAI wire-format
 * conversion (used by the HTTP layer's /v1/embeddings route).
 *
 * @module
 */

import { AdapterError, ErrorCode, ValidationError } from '@johnhenry/aimatey-errors';
import type {
  BackendAdapter,
  IRCapabilities,
  IREmbedding,
  IREmbedRequest,
  IREmbedResponse,
  IREmbedUsage,
  IRWarning,
} from '@johnhenry/aimatey-types';
import { MAX_RETRY_AFTER, retryAfterOf, retryDelay, waitFor } from './retry.js';

// ============================================================================
// Capability Detection
// ============================================================================

/**
 * Type guard: does this backend implement embeddings?
 *
 * Reads the adapter's static `metadata.capabilities` unless `capabilities` is
 * given -- pass the result of `resolveCapabilities()` to judge a backend by
 * what its far side currently offers.
 */
export function supportsEmbeddings(
  adapter: BackendAdapter,
  capabilities: IRCapabilities = adapter.metadata.capabilities
): adapter is BackendAdapter & Required<Pick<BackendAdapter, 'embed'>> {
  // An inherited embed() can be explicitly opted out of via the capability
  // flag (e.g. providers subclassing the OpenAI adapter without an
  // embeddings endpoint set `capabilities.embeddings: false`)
  return typeof adapter.embed === 'function' && capabilities.embeddings !== false;
}

const instances = new WeakMap<BackendAdapter, string>();
// Random, because the ESM and the CommonJS build can be in one process and both count from 0
const instancePrefix = Math.random().toString(36).slice(2);
let instanceCount = 0;

/**
 * Name the backend whose vectors a request should get. Two adapters have the same source if
 * they have the same name and `baseURL` and the request names its model. Without a model, the
 * default of each adapter may differ, so each instance is a source of its own; so is an adapter
 * that has no `metadata.config.baseURL`. Keys and headers are not looked at.
 */
export async function embedSourceOf(
  backend: BackendAdapter,
  request: IREmbedRequest,
  signal?: AbortSignal
): Promise<string> {
  if (backend.embedSource) {
    return backend.embedSource(request, signal);
  }
  const { name, config } = backend.metadata;
  if (request.parameters?.model && typeof config?.baseURL === 'string') {
    return JSON.stringify([name, config.baseURL]);
  }
  const instance = instances.get(backend) ?? `${instancePrefix}-${++instanceCount}`;
  instances.set(backend, instance);
  return JSON.stringify([name, instance]);
}

// ============================================================================
// Batch Chunking
// ============================================================================

/**
 * Split embedding inputs into provider-sized batches.
 *
 * @param inputs - Input strings
 * @param options - maxBatchSize: max inputs per request; maxTokensPerBatch:
 *   optional token budget per batch using estimateTokens (default ~4 chars
 *   per token)
 * @returns Batches in original order
 */
export function chunkEmbedInputs(
  inputs: readonly string[],
  options: {
    maxBatchSize: number;
    maxTokensPerBatch?: number;
    estimateTokens?: (text: string) => number;
  }
): string[][] {
  const { maxBatchSize, maxTokensPerBatch, estimateTokens } = options;
  const tokensOf = estimateTokens ?? ((text: string) => Math.ceil(text.length / 4));

  const batches: string[][] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const input of inputs) {
    const inputTokens = maxTokensPerBatch ? tokensOf(input) : 0;
    const wouldOverflow =
      current.length >= maxBatchSize ||
      (maxTokensPerBatch !== undefined &&
        current.length > 0 &&
        currentTokens + inputTokens > maxTokensPerBatch);

    if (wouldOverflow) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }

    current.push(input);
    currentTokens += inputTokens;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}

/**
 * Check an option such as `dimensions` or `maxBatchSize`.
 *
 * @throws ValidationError unless it is undefined or a whole number above 0
 */
export function assertPositiveInteger(field: string, value: number | undefined): void {
  if (value === undefined || (Number.isInteger(value) && value > 0)) {
    return;
  }
  const expected = 'a whole number above 0';
  throw new ValidationError({
    code: ErrorCode.INVALID_REQUEST,
    message: `${field} must be ${expected}, got ${value}`,
    validationDetails: [{ field, value, reason: `not ${expected}`, expected }],
    provenance: {},
  });
}

/** What tells the vectors of two parts apart, as far as the responses say it. */
function originOf({ model, dimensions, metadata }: IREmbedResponse): string {
  const substitute = metadata.warnings?.find(({ category }) => category === 'model-substituted');
  const { backend, servedBy } = metadata.provenance ?? {};
  return JSON.stringify([model, dimensions, backend, servedBy, substitute?.details]);
}

const encoder = new TextEncoder();
const bytes = (text: string): number => encoder.encode(text).length;

/**
 * All but the characters that have up to one token for each byte: digits, emoji, symbols, phonetic
 * ones, capitals of Greek and Cyrillic, rare Chinese ones, and the scripts for Armenian, Hebrew, Urdu, Bengali, Punjabi, Gujarati, Tamil,
 * Telugu, Kannada, Malayalam, Sinhala, Lao, Tibetan, Burmese, Georgian, Amharic, Khmer and others.
 */
const LIGHT =
  /[^0-9\u0250-\u036f\u0386-\u03ab\u0400-\u042f\u0530-\u05ff\u0671-\u08ff\u0980-\u0dff\u0e80-\u1dff\u1f00-\u1fff\u2070-\u2dff\u3400-\u4dbf\ua000-\uabff\ud800-\udfff]+/g;

/** All but the common Chinese characters. */
const NOT_CHINESE = /[^\u4e00-\u9fff]+/g;

/**
 * About how many tokens a text has, on the high side, for the token limit of a provider: one for
 * two bytes of UTF-8, 0.7 for each byte of Chinese, and about one for each byte of the characters
 * that are not {@link LIGHT}.
 *
 * Measured with OpenAI's cl100k_base, English and code have more than 4 bytes in one token, Japanese,
 * Arabic and Simplified Chinese about 2.5, Traditional Chinese 1.5 to 2, Armenian 1. Too low for old
 * Chinese texts with rare characters, Base64, chemical formulas, rows of punctuation marks, and
 * single letters or digits with spaces between them.
 */
function highTokenEstimate(text: string): number {
  const heavy = text.replace(LIGHT, '');
  const chinese = text.replace(NOT_CHINESE, '');
  return Math.ceil(bytes(text) * 0.5 + bytes(heavy) * 0.6 + bytes(chinese) * 0.2);
}

/** The wait that a provider asks for when it has too much to do, or undefined for other errors. */
function overloadWait(error: unknown): number | undefined {
  const { isRetryable, statusCode, code } = (error ?? {}) as Partial<AdapterError>;
  const wait = retryAfterOf(error);
  if (isRetryable !== true) {
    return undefined;
  }
  return statusCode === 429 || code === ErrorCode.RATE_LIMIT_EXCEEDED
    ? (wait ?? 0)
    : statusCode === 503
      ? wait
      : undefined;
}

/**
 * Embed a long input in parts, one after the other, and put the answers together.
 *
 * `parameters.retries` says how often a part after the first is tried again when the provider has
 * too much to do: a 429, or a 503 with `retry-after`. It waits as long as a `Bridge` before a
 * retry, or longer if the provider asks for it, and at most 60 seconds in all. The
 * first part is not tried again, because nothing is lost when it fails.
 *
 * @param maxBatchSize - Most inputs of one part. Without it, the number does not matter.
 * @param embed - Embeds one part. Any other error of it ends the whole.
 * @param maxTokens - Most tokens of one part. They are estimated, on the high side for most texts.
 * @throws ValidationError if `maxBatchSize` is not a whole number above 0, nor `Infinity`
 * @throws AdapterError if two parts were answered by different backends or models
 */
export async function embedInBatches(
  { parameters: { retries = 0, ...parameters } = {}, ...rest }: IREmbedRequest,
  maxBatchSize: number | undefined,
  embed: (part: IREmbedRequest) => Promise<IREmbedResponse>,
  signal?: AbortSignal,
  maxTokens?: number
): Promise<IREmbedResponse> {
  if (maxBatchSize !== Infinity) {
    assertPositiveInteger('maxBatchSize', maxBatchSize);
  }
  const request: IREmbedRequest = { ...rest, parameters };
  const inputs = typeof request.input === 'string' ? [request.input] : request.input;
  const parts = chunkEmbedInputs(inputs, {
    maxBatchSize: maxBatchSize ?? Infinity,
    maxTokensPerBatch: maxTokens,
    estimateTokens: highTokenEstimate,
  });
  if (parts.length <= 1) {
    return embed(request);
  }

  const embeddings: IREmbedding[] = [];
  const warnings: IRWarning[] = [];
  let usage: IREmbedUsage | undefined;
  let first: IREmbedResponse | undefined;
  let offset = 0;
  let waited = 0;

  const embedPart = async (part: IREmbedRequest): Promise<IREmbedResponse> => {
    for (let retry = 1; ; retry++) {
      try {
        return await embed(part);
      } catch (error) {
        const asked = overloadWait(error);
        const wait = Math.max(retryDelay(retry), asked ?? 0);
        if (
          !first ||
          asked === undefined ||
          !(retry <= retries) ||
          waited + wait > MAX_RETRY_AFTER ||
          signal?.aborted
        ) {
          throw error;
        }
        waited += wait;
        await waitFor(wait, signal);
        signal?.throwIfAborted();
      }
    }
  };

  for (const input of parts) {
    signal?.throwIfAborted();
    const response = await embedPart({ ...request, input });
    first ??= response;
    if (originOf(response) !== originOf(first)) {
      throw new AdapterError({
        code: ErrorCode.PROVIDER_ERROR,
        message:
          'Two backends or models answered parts of one input, and their vectors do not fit together',
        isRetryable: true,
        provenance: { backend: response.metadata.provenance?.backend },
      });
    }
    for (const { index, vector } of response.embeddings) {
      embeddings.push({ index: offset + index, vector });
    }
    if (response.usage) {
      usage = {
        promptTokens: (usage?.promptTokens ?? 0) + response.usage.promptTokens,
        totalTokens: (usage?.totalTokens ?? 0) + response.usage.totalTokens,
      };
    }
    for (const warning of response.metadata.warnings ?? []) {
      if (!warnings.some(({ message }) => message === warning.message)) {
        warnings.push(warning);
      }
    }
    offset += input.length;
  }

  return {
    embeddings: embeddings.sort((a, b) => a.index - b.index),
    model: first?.model ?? '',
    dimensions: first?.dimensions ?? 0,
    usage,
    metadata: {
      ...(first?.metadata ?? request.metadata),
      ...(warnings.length > 0 && { warnings }),
    },
  };
}

// ============================================================================
// Dimension Normalization
// ============================================================================

/**
 * Normalize a vector to a target dimensionality.
 *
 * - `truncate` (default): drop trailing components and re-normalize to unit
 *   length (valid for Matryoshka-trained models; approximate otherwise)
 * - `pad`: zero-pad to the target length
 *
 * @param vector - Source vector
 * @param dimensions - Target dimensionality
 * @param strategy - 'truncate' | 'pad'
 */
export function normalizeDimensions(
  vector: readonly number[],
  dimensions: number,
  strategy: 'truncate' | 'pad' = 'truncate'
): number[] {
  if (vector.length === dimensions) {
    return [...vector];
  }

  if (vector.length > dimensions) {
    const truncated = vector.slice(0, dimensions);
    const norm = Math.sqrt(truncated.reduce((sum, value) => sum + value * value, 0));
    return norm === 0 ? truncated : truncated.map((value) => value / norm);
  }

  if (strategy === 'pad') {
    return [...vector, ...new Array<number>(dimensions - vector.length).fill(0)];
  }

  // Truncate strategy with a shorter source: return as-is (cannot invent data)
  return [...vector];
}

/**
 * Cosine similarity between two vectors (also the seed primitive for
 * semantic caching).
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) {
    throw new Error(`Vector length mismatch: ${a.length} vs ${b.length}`);
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator === 0 ? 0 : dot / denominator;
}

// ============================================================================
// OpenAI Wire-Format Conversion
// ============================================================================

/**
 * OpenAI /v1/embeddings request shape.
 */
export interface OpenAIEmbedWireRequest {
  model: string;
  input: string | string[];
  dimensions?: number;
  encoding_format?: 'float' | 'base64';
  user?: string;
  /** Not OpenAI's: NVIDIA's field for what the text is for. Other values are ignored. */
  input_type?: 'query' | 'passage';
}

/**
 * OpenAI /v1/embeddings response shape.
 */
export interface OpenAIEmbedWireResponse {
  object: 'list';
  data: Array<{
    object: 'embedding';
    index: number;
    embedding: number[];
  }>;
  model: string;
  usage: {
    prompt_tokens: number;
    total_tokens: number;
  };
}

/**
 * Convert an OpenAI-format embeddings request body to IR.
 */
export function openaiEmbedRequestToIR(body: OpenAIEmbedWireRequest): IREmbedRequest {
  return {
    input: body.input,
    parameters: {
      model: body.model,
      // `null` stands for the default, as the SDKs of some languages send it
      dimensions: body.dimensions ?? undefined,
      user: body.user,
      ...(body.input_type === 'query' && { inputType: 'query' as const }),
      ...(body.input_type === 'passage' && { inputType: 'document' as const }),
    },
    metadata: {
      requestId: crypto.randomUUID(),
      timestamp: Date.now(),
      provenance: { frontend: 'openai-embed' },
    },
  };
}

/**
 * Convert an IR embedding response to the OpenAI wire format.
 */
export function irToOpenAIEmbedResponse(response: IREmbedResponse): OpenAIEmbedWireResponse {
  return {
    object: 'list',
    data: response.embeddings.map((embedding) => ({
      object: 'embedding' as const,
      index: embedding.index,
      embedding: [...embedding.vector],
    })),
    model: response.model,
    usage: {
      prompt_tokens: response.usage?.promptTokens ?? 0,
      total_tokens: response.usage?.totalTokens ?? 0,
    },
  };
}
