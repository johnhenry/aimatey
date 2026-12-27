/**
 * Replicate Backend Adapter
 *
 * Adapts Universal IR to Replicate Predictions API.
 * Replicate has per-model API variations and async prediction workflow.
 *
 * @module
 */

import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  FinishReason,
} from '@johnhenry/aimatey-types';
import { ProviderError, ErrorCode, AdapterError } from '@johnhenry/aimatey-errors';
import { normalizeSystemMessages } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  mediaToNotes,
  withMediaWarning,
  buildStructuredOutputFallbackMessages,
  extractStructuredOutputJSON,
  buildResponseFormatFallbackWarning,
  buildToolWarnings,
  toolBlocksToText,
  streamErrorDetails,
} from '../shared.js';
import { httpError, redactorOf, safeFetch } from '../safe-fetch.js';
import { linkRequest } from '../stream-abort.js';

// ============================================================================
// Replicate API Types (Predictions API)
// ============================================================================

export interface ReplicateInput {
  prompt?: string; // For most chat models
  system_prompt?: string; // System message
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  top_k?: number;
  // Note: Input format varies significantly per model
}

export interface ReplicatePrediction {
  id: string;
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled' | 'aborted';
  input: ReplicateInput;
  output?: string | string[]; // Can be string or array of strings
  error?: string;
  metrics?: {
    predict_time?: number;
  };
  urls?: {
    get: string;
    cancel: string;
  };
}

export interface ReplicateRequest {
  version: string; // Model version ID
  input: ReplicateInput;
  stream?: boolean;
}

// ============================================================================
// Replicate Backend Adapter
// ============================================================================

export interface ReplicateConfig extends ApiKeyBackendAdapterConfig {
  /**
   * How long to wait for a prediction, in milliseconds. After that the request fails and
   * the prediction is canceled.
   *
   * Replicate starts a model that is not warm first, which can take minutes. The time
   * counts from when the prediction was created. `Infinity` waits until the `signal` of
   * the request is aborted.
   *
   * @default 60000
   */
  readonly maxWaitMs?: number;
}

/** The states in which a prediction does not change any more. */
const ENDED = new Set<ReplicatePrediction['status']>([
  'succeeded',
  'failed',
  'canceled',
  'aborted',
]);

/** Wait, but not longer than until the abort. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal!.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Backend adapter for Replicate Predictions API.
 *
 * Features:
 * - Async prediction workflow
 * - Per-model API variations
 * - Streaming gives the whole output as one chunk, once the prediction has ended
 * - Text-only (vision varies by model)
 * - No function calling
 * - Variable pricing per model
 *
 * Note: This adapter uses a simplified synchronous approach by polling.
 * For production, consider using webhooks or proper async patterns.
 */
export class ReplicateBackendAdapter implements BackendAdapter<
  ReplicateRequest,
  ReplicatePrediction
> {
  readonly metadata: AdapterMetadata;
  private readonly config: ReplicateConfig;
  private readonly baseURL: string;
  private readonly maxWaitMs: number;
  private readonly pollInterval: number = 1000; // Poll every 1 second

  /** @throws {RangeError} If `maxWaitMs` is not a positive number. */
  constructor(config: ReplicateConfig) {
    this.config = config;
    this.maxWaitMs = config.maxWaitMs ?? 60_000;
    if (typeof this.maxWaitMs !== 'number' || !(this.maxWaitMs > 0)) {
      throw new RangeError('ReplicateBackendAdapter: `maxWaitMs` must be a positive number');
    }
    this.baseURL = config.baseURL || 'https://api.replicate.com/v1';
    this.metadata = {
      name: 'replicate-backend',
      version: '1.0.0',
      provider: 'Replicate',
      capabilities: {
        streaming: true, // The output comes as one chunk
        multiModal: false, // Varies by model
        tools: false, // No function calling
        structuredOutput: 'fallback',
        maxContextTokens: 4096, // Varies by model
        systemMessageStrategy: 'separate-parameter', // Uses system_prompt
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: true,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 0,
      },
      config: {
        baseURL: this.baseURL,
      },
    };
  }

  /**
   * Convert IR to Replicate format.
   */
  public fromIR(request: IRChatRequest): ReplicateRequest {
    const { messages, systemParameter } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(
        mediaToNotes(toolBlocksToText(request.messages)),
        request.responseFormat
      ),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    // Build prompt from conversation history
    const prompt = messages
      .map((msg) => {
        const content =
          typeof msg.content === 'string'
            ? msg.content
            : msg.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
        return `${msg.role === 'user' ? 'User' : 'Assistant'}: ${content}`;
      })
      .join('\n\n');

    const input: ReplicateInput = {
      prompt,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      top_k: request.parameters?.topK,
    };

    // Add system prompt
    if (systemParameter) {
      input.system_prompt =
        typeof systemParameter === 'string'
          ? systemParameter
          : (systemParameter as any[])
              .map((msg: any) => (msg.type === 'text' ? msg.text : ''))
              .join('');
    }

    return {
      version:
        request.parameters?.model || this.config.defaultModel || 'meta/meta-llama-3-8b-instruct',
      input,
      stream: request.stream || false,
    };
  }

  /**
   * Convert Replicate prediction to IR.
   */
  public toIR(
    prediction: ReplicatePrediction,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    let content = '';

    if (typeof prediction.output === 'string') {
      content = prediction.output;
    } else if (Array.isArray(prediction.output)) {
      content = prediction.output.join('');
    }

    if (originalRequest.responseFormat) {
      content = extractStructuredOutputJSON(content);
    }

    const message: IRMessage = {
      role: 'assistant',
      content,
    };

    const finishReasonMap: Record<string, FinishReason> = {
      succeeded: 'stop',
      failed: 'error',
      canceled: 'cancelled',
      // The deadline passed before it started.
      aborted: 'cancelled',
    };

    const extraWarnings = [
      ...(originalRequest.responseFormat
        ? [buildResponseFormatFallbackWarning(this.metadata.name)]
        : []),
      ...buildToolWarnings(originalRequest, this.metadata.name),
    ];

    return {
      message,
      finishReason: finishReasonMap[prediction.status] || 'stop',
      usage: undefined, // Replicate doesn't provide token counts
      metadata: {
        ...originalRequest.metadata,
        providerResponseId: prediction.id,
        provenance: {
          ...originalRequest.metadata.provenance,
          backend: this.metadata.name,
          locality: 'external',
          // This provider does not report a served model. Setting it explicitly
          // stops an upstream hop's value, spread in above, from being
          // re-attributed to this backend — absent is acceptable, wrong is not.
          servedModel: undefined,
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs: prediction.metrics?.predict_time
            ? prediction.metrics.predict_time * 1000
            : latencyMs,
          ...(originalRequest.responseFormat ? { responseFormatEnforced: false } : {}),
        },
        warnings: extraWarnings.length
          ? [...(originalRequest.metadata.warnings ?? []), ...extraWarnings]
          : originalRequest.metadata.warnings,
      },
      raw: prediction as unknown as Record<string, unknown>,
    };
  }

  /**
   * Execute non-streaming request.
   * Uses polling to wait for async prediction.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {});
    try {
      const startTime = Date.now();
      const prediction = await this.predict({ ...this.fromIR(request), stream: false }, signal);
      return this.toIR(prediction, request, Date.now() - startTime);
    } catch (error) {
      if (error instanceof AdapterError) {
        throw error;
      }

      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Replicate request failed: ${error instanceof Error ? error.message : String(error)}`,
        isRetryable: true,
        provenance: { backend: this.metadata.name },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Execute streaming request.
   *
   * Waits for the prediction like {@link execute}, and yields its output as one chunk.
   * A failed or canceled prediction ends the stream with an error.
   *
   * Pass a `signal` to stop early. A reader that leaves without one is noticed only
   * when the prediction has ended, because nothing is yielded before.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {});
    let sequence = 0;
    const extraWarnings = [
      ...(request.responseFormat ? [buildResponseFormatFallbackWarning(this.metadata.name)] : []),
      ...buildToolWarnings(request, this.metadata.name),
    ];

    // Before the prediction exists: a consumer that stops here has nothing to pay for.
    yield {
      type: 'start',
      sequence: sequence++,
      metadata: {
        ...request.metadata,
        warnings: extraWarnings.length
          ? [...(request.metadata.warnings ?? []), ...extraWarnings]
          : request.metadata.warnings,
        provenance: {
          ...request.metadata.provenance,
          backend: this.metadata.name,
          locality: 'external',
        },
      },
    };

    const link = linkRequest(signal);
    try {
      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const prediction = await this.predict(
        { ...this.fromIR(request), stream: false },
        link.signal
      );
      if (prediction.status !== 'succeeded') {
        throw new ProviderError({
          code: ErrorCode.PROVIDER_ERROR,
          message: `Replicate prediction was ${redactorOf(prediction).text(prediction.status)}`,
          isRetryable: false,
          provenance: { backend: this.metadata.name },
        });
      }

      const { message, finishReason } = this.toIR(prediction, request, 0);
      const text = message.content as string;
      if (text) {
        yield {
          type: 'content',
          sequence: sequence++,
          delta: text,
          role: 'assistant',
          ...(includeBoth && { accumulated: text }),
        };
      }
      yield { type: 'done', sequence: sequence++, finishReason, message };
    } catch (error) {
      yield {
        type: 'error',
        sequence: sequence++,
        error: {
          // A warm-up has its own code, so that a router can tell it from a fault.
          code:
            error instanceof ProviderError && error.code === ErrorCode.MODEL_LOADING
              ? error.code
              : error instanceof Error
                ? error.name
                : 'UNKNOWN_ERROR',
          message: error instanceof Error ? error.message : String(error),
          details: streamErrorDetails(error),
        },
      };
    } finally {
      link.close();
    }
  }

  /**
   * Create a prediction and wait until it has ended.
   *
   * When waiting stops earlier (an abort, a failed poll, or `maxWaitMs`), the
   * prediction is canceled: Replicate would go on with it, and charge for it.
   *
   * One that had not left `starting` by then fails as `MODEL_LOADING`: Replicate was still
   * bringing up the model. A router goes to another backend, and its breaker does not
   * count that as a failure of this one.
   *
   * @throws when it failed. One that was canceled is returned.
   */
  private async predict(
    body: ReplicateRequest,
    signal: AbortSignal | undefined
  ): Promise<ReplicatePrediction> {
    const send = async (
      url: string,
      init: { method: string; body?: string }
    ): Promise<ReplicatePrediction> => {
      const response = await safeFetch(url, {
        baseURL: this.baseURL,
        headers: this.getHeaders(),
        signal,
        ...init,
      });
      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }
      return (await response.json()) as ReplicatePrediction;
    };

    let prediction = await send(`${this.baseURL}/predictions`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const url = `${this.baseURL}/predictions/${encodeURIComponent(prediction.id)}`;

    const deadline = performance.now() + this.maxWaitMs;

    try {
      while (!ENDED.has(prediction.status)) {
        const left = deadline - performance.now();
        if (left <= 0) {
          const loading = prediction.status === 'starting';
          throw new ProviderError({
            code: loading ? ErrorCode.MODEL_LOADING : ErrorCode.PROVIDER_ERROR,
            message: loading
              ? 'Replicate prediction timed out: the model was still starting (see `maxWaitMs`)'
              : 'Replicate prediction timed out (see `maxWaitMs`)',
            isRetryable: true,
            provenance: { backend: this.metadata.name },
          });
        }
        await pause(Math.min(this.pollInterval, Math.ceil(left)), signal);
        prediction = await send(prediction.urls?.get ?? url, { method: 'GET' });
      }
    } catch (error) {
      // Not awaited: the caller should not wait for it.
      void safeFetch(`${url}/cancel`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
      throw error;
    }

    if (prediction.status === 'failed') {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Replicate prediction failed: ${redactorOf(prediction).text(
          String(prediction.error || 'Unknown error')
        )}`,
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }
    return prediction;
  }

  /**
   * Get HTTP headers.
   */
  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Token ${this.config.apiKey}`,
    };

    return { ...headers, ...this.config.headers };
  }

  /**
   * Health check.
   */
  async healthCheck(): Promise<boolean> {
    try {
      const response = await safeFetch(`${this.baseURL}/models`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Estimate cost.
   * Replicate pricing varies significantly per model.
   */
  estimateCost(_request: IRChatRequest): Promise<number | null> {
    // Replicate pricing is complex and per-second, not per-token
    // Returning null as cost estimation is not reliable
    return Promise.resolve(null);
  }
}
