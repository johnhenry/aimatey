/**
 * OpenAI Backend Adapter
 *
 * Adapts Universal IR to OpenAI Chat Completions API.
 * Handles OpenAI's in-messages system message strategy and 0-2 temperature range.
 *
 * @module
 */

import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  AdapterMetadata,
  IRUsage,
} from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRStreamChunk,
  StreamDoneChunk,
  FinishReason,
} from '@johnhenry/aimatey-types';
import type { AIModel, ListModelsOptions, ListModelsResult } from '@johnhenry/aimatey-types';
import type { IREmbedRequest, IREmbedResponse } from '@johnhenry/aimatey-types';
import type { IRDecisionRequest, IRDecisionResponse } from '@johnhenry/aimatey-types';
import {
  AdapterConversionError,
  ProviderError,
  StreamError,
  ErrorCode,
  AdapterError,
} from '@johnhenry/aimatey-errors';
import {
  audioFormat,
  contentToNote,
  normalizeSystemMessages,
  requireResolvedContent,
  toolResultText,
  type MediaContent,
} from '@johnhenry/aimatey-utils';
import {
  acceptNativeFields,
  getModelCache,
  isStrictTool,
  nativeFields,
  imageDetail,
} from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import { localityForBaseURL, servedByForBaseURL } from '@johnhenry/aimatey-utils';
import { postSystemOne, estimateSystemOneCost } from '../decisions/systemone-client.js';
import {
  buildOpenAIDecisionsRequest,
  parseOpenAIDecisionsResponse,
} from '../decisions/openai-decisions.js';
import { getModelPricingInfo } from '@johnhenry/aimatey-utils';
import {
  withMediaWarning,
  buildStaticResult,
  applyModelFilter,
  buildStreamDoneMessage,
  executeOpenAICompatibleEmbed,
  buildOpenAICompatResponseMessage,
  ToolCallAssembler,
  caughtErrorChunk,
  readOpenAICompatSSE,
  streamFailureChunk,
  streamInterruptedFailure,
  mapOpenAICompatFinishReason,
  requestError,
  promptCacheDetails,
} from '../shared.js';
import { modelOf } from '../model-of.js';
import { peekModel } from '../stream-model.js';
import { estimateListedCost } from '../pricing.js';
import { httpError, redactorOf, safeFetch } from '../safe-fetch.js';
import { linkRequest } from '../stream-abort.js';

/** The model without one in the request or the configuration. */
const DEFAULT_MODEL = 'gpt-5.6-luna';

// ============================================================================
// OpenAI API Types
// ============================================================================

/**
 * OpenAI message content.
 */
export type OpenAIMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }
      | { type: 'input_audio'; input_audio: { data: string; format: string } }
    >;

/**
 * OpenAI message.
 */
export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: OpenAIMessageContent;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

/**
 * OpenAI Chat Completions API request.
 */
export interface OpenAIRequest {
  model: string;
  messages: OpenAIMessage[];
  temperature?: number;
  max_tokens?: number;
  /**
   * Replaces `max_tokens` for gpt-5+ and the o-series reasoning-model
   * families, which reject `max_tokens` outright. See
   * `requiresMaxCompletionTokens`.
   */
  max_completion_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  stream?: boolean;
  stream_options?: {
    include_usage?: boolean;
  };
  user?: string;
  seed?: number;
  tools?: Array<{
    type: 'function';
    function: {
      name: string;
      description?: string;
      parameters?: Record<string, unknown>;
      strict?: boolean;
    };
  }>;
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  response_format?: {
    type: 'json_schema';
    json_schema: { name: string; schema: Record<string, unknown>; strict?: boolean };
  };
}

/**
 * OpenAI Chat Completions API response.
 */
export interface OpenAIResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: OpenAIMessage;
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/**
 * OpenAI streaming chunk.
 */
export interface OpenAIStreamChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: 'assistant';
      content?: string;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: 'function';
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
  }>;
  /** Final usage chunk (sent when stream_options.include_usage is set). */
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  } | null;
}

/**
 * OpenAI model object from /v1/models endpoint.
 */
export interface OpenAIModel {
  id: string;
  object: 'model';
  created: number;
  owned_by: string;
}

/**
 * OpenAI models list response.
 */
export interface OpenAIModelsResponse {
  object: 'list';
  data: OpenAIModel[];
}

/**
 * Whether a model requires `max_completion_tokens` instead of the legacy
 * `max_tokens` parameter.
 *
 * `max_tokens` is the legacy name, kept by the older chat families (gpt-3.x,
 * gpt-4.x including gpt-4o and gpt-4.1). Every newer OpenAI family rejects it
 * with a 400 ("Use 'max_completion_tokens' instead"): the reasoning o-series
 * (`o1`, `o3`, `o4-mini`, ...) and every `gpt-N` with N >= 5 (gpt-5.x,
 * gpt-6-luna, ...). So the rule names the legacy generations as the
 * exception and treats a version-numbered OpenAI family as modern, instead
 * of listing each new family as it ships (#19, #292).
 *
 * A name that is not an OpenAI family at all (`llama-3`, `mistral-large`,
 * `gpt-oss-120b`) is never matched: this adapter is also pointed at
 * OpenAI-compatible servers, which keep taking `max_tokens`. A routing
 * prefix (`openai/gpt-6-luna`) or a fine-tune (`ft:gpt-5-mini:org::id`) is
 * read through.
 */
export function requiresMaxCompletionTokens(model: string): boolean {
  const normalized = model.toLowerCase();
  const gpt = /(?:^|[^a-z0-9]|chat)gpt-(\d+)/.exec(normalized);
  if (gpt) {
    return Number(gpt[1]) >= 5;
  }
  return /(?:^|[/:])o\d+(?=$|[-.:@_/])/.test(normalized);
}

// ============================================================================
// OpenAI Backend Adapter
// ============================================================================

/** The Decisions API model (preview). */
export const OPENAI_DECISION_MODEL = 'gpt-6-luna';

/**
 * Config for {@link OpenAIBackendAdapter}.
 */
export type OpenAIBackendAdapterConfig = ApiKeyBackendAdapterConfig & {
  /**
   * Serve typed decisions via `POST <baseURL>/decisions` (OpenAI's Decisions
   * API). Defaults to `true` when `baseURL` is api.openai.com or one of its
   * regional hosts, and `false` otherwise, so OpenAI-compatible servers and
   * the adapters that extend this one keep reporting `decisions: false`; set
   * it `true` for a proxy that forwards `/decisions`.
   */
  readonly decisions?: boolean;
  /**
   * Whether fields that only OpenAI knows, such as `store`, go from an OpenAI client to this
   * server. Defaults to `true` when `baseURL` is api.openai.com or one of OpenAI's regional hosts,
   * such as eu.api.openai.com, and `false` otherwise, as others may refuse them, and should not get
   * to know `metadata`; set it `true` for a proxy to OpenAI.
   */
  readonly clientFields?: boolean;
};

/**
 * The hosts of the OpenAI API: the usual one, and those of projects in a region.
 *
 * @see https://developers.openai.com/api/docs/guides/data-residency
 */
const OPENAI_HOSTS: ReadonlySet<string> = new Set([
  'api.openai.com',
  ...['ae', 'au', 'ca', 'eu', 'gb', 'in', 'jp', 'kr', 'sg', 'us'].map(
    (region) => `${region}.api.openai.com`
  ),
]);

function isOpenAIHost(baseURL: string): boolean {
  try {
    return OPENAI_HOSTS.has(new URL(baseURL).hostname);
  } catch {
    return false;
  }
}

/**
 * Backend adapter for OpenAI Chat Completions API (and, on api.openai.com or
 * with `decisions: true`, the Decisions API via `decide()`).
 */
export class OpenAIBackendAdapter implements BackendAdapter<OpenAIRequest, OpenAIResponse> {
  readonly metadata: AdapterMetadata;
  protected readonly config: OpenAIBackendAdapterConfig;
  protected readonly baseURL: string;
  private readonly modelCache: ReturnType<typeof getModelCache>;

  /**
   * Create a new OpenAI backend adapter.
   *
   * @param config Backend adapter configuration
   * @param metadataOverride Optional metadata to override defaults (used by subclasses)
   */
  constructor(config: OpenAIBackendAdapterConfig, metadataOverride?: Partial<AdapterMetadata>) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://api.openai.com/v1';
    const decisions = config.decisions ?? isOpenAIHost(this.baseURL);
    this.modelCache = getModelCache(config.modelsCacheScope || 'global');

    // Default OpenAI metadata
    const defaultMetadata: AdapterMetadata = {
      name: 'openai-backend',
      version: '1.0.0',
      provider: 'OpenAI',
      capabilities: {
        streaming: true,
        multiModal: true,
        tools: true,
        structuredOutput: 'native',
        embeddings: true,
        embeddingModels: ['text-embedding-3-small', 'text-embedding-3-large'],
        maxEmbeddingBatchSize: 2048,
        // Documented for OpenAI itself, not for the servers that take the same requests:
        // https://developers.openai.com/api/reference/resources/embeddings/methods/create
        ...(isOpenAIHost(this.baseURL) && { maxEmbeddingTokens: 300_000 }),
        supportsEmbeddingDimensions: true,
        maxContextTokens: 128000,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false, // OpenAI prefers single system message
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: true,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
        ...(decisions && {
          // Typed decisions via `/decisions`; every limit below was enforced
          // by the live API on 2026-10-06 (fixtures/decisions-openai/).
          decisions: true,
          decisionModels: [OPENAI_DECISION_MODEL],
          decisionTypes: ['choice', 'score', 'noul'] as const,
          decisionImages: true,
          decisionLimits: { maxQuestions: 200, maxChoiceOptions: 255, maxScoreLevels: 10 },
        }),
      },
      config: {
        baseURL: this.baseURL,
      },
    };

    // Apply metadata overrides if provided (for subclasses)
    this.metadata = metadataOverride
      ? {
          ...defaultMetadata,
          ...metadataOverride,
          capabilities: {
            ...defaultMetadata.capabilities,
            ...metadataOverride.capabilities,
          },
          config: {
            ...defaultMetadata.config,
            ...metadataOverride.config,
          },
        }
      : defaultMetadata;

    // Not a decision backend: hide the methods, so `typeof adapter.decide`
    // (what the router and `supportsDecisions` test) is not 'function'. A
    // subclass that brings its own `decide()` (Inception) is left alone.
    if (!decisions && this.decide === OpenAIBackendAdapter.prototype.decide) {
      Object.defineProperty(this, 'decide', { value: undefined });
      Object.defineProperty(this, 'estimateDecisionCost', { value: undefined });
    }
  }

  /**
   * Answer a typed-decision request via OpenAI's Decisions API,
   * `POST <baseURL>/decisions` (default model `gpt-6-luna`). Uses the same
   * auth and `config.headers` as chat. Only present when decisions are
   * enabled (see {@link OpenAIBackendAdapterConfig.decisions}). Images go as
   * `data:` URLs; a `url` source throws. An object or array `state` is sent
   * as JSON text.
   */
  decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
    const model = request.parameters?.model || this.config.defaultModel || OPENAI_DECISION_MODEL;
    const wire = buildOpenAIDecisionsRequest(request, { model, backendName: this.metadata.name });
    return postSystemOne(`${this.baseURL.replace(/\/+$/, '')}/decisions`, wire, {
      baseURL: this.baseURL,
      headers: this.getHeaders(),
      signal,
      backendName: this.metadata.name,
    }).then((json) =>
      parseOpenAIDecisionsResponse(json, request, {
        backendName: this.metadata.name,
        locality: localityForBaseURL(this.baseURL),
        servedBy: servedByForBaseURL(this.baseURL),
      })
    );
  }

  /**
   * Input-token cost from the model registry. OpenAI does not charge for the output of decisions.
   */
  estimateDecisionCost(request: IRDecisionRequest): Promise<number | null> {
    return Promise.resolve(
      estimateSystemOneCost(
        request,
        request.parameters?.model || this.config.defaultModel || OPENAI_DECISION_MODEL
      )
    );
  }

  /**
   * The name of the format for `input_audio`, which takes no URL. OpenAI itself only has MP3 and
   * WAV; another server gets the name of any format, as some take more.
   */
  private audioFormatOf(source: MediaContent['source']): string | undefined {
    if (source.type !== 'base64') {
      return undefined;
    }
    const other = /^\s*audio\/(?:x-)?([\w.+-]+)/i.exec(source.mediaType)?.[1]?.toLowerCase();
    return (
      audioFormat(source.mediaType) ??
      (isOpenAIHost(this.baseURL) ? undefined : other === 'mp4' ? 'm4a' : other)
    );
  }

  private get sendsNativeFields(): boolean {
    return this.config.clientFields ?? isOpenAIHost(this.baseURL);
  }

  /**
   * Execute non-streaming chat completion request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['seed', 'user', 'frequencyPenalty', 'presencePenalty', 'stopSequences'],
      image: true,
      audio: (source) => this.audioFormatOf(source) !== undefined,
    });
    request = this.sendsNativeFields ? acceptNativeFields(request, 'openai') : request;
    const link = linkRequest(signal, this.config.timeout);
    try {
      // Convert IR to OpenAI format
      const openaiRequest = this.fromIR(request);

      // Make HTTP request
      const startTime = Date.now();
      const response = await this.makeRequest(openaiRequest, link.signal);

      // Convert response to IR
      const irResponse = this.toIR(response, request, Date.now() - startTime);

      return irResponse;
    } catch (error) {
      throw requestError(error, 'OpenAI', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming chat completion request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['seed', 'user', 'frequencyPenalty', 'presencePenalty', 'stopSequences'],
      image: true,
      audio: (source) => this.audioFormatOf(source) !== undefined,
    });
    request = this.sendsNativeFields ? acceptNativeFields(request, 'openai') : request;
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      // Convert IR to OpenAI format
      const openaiRequest = this.fromIR(request);
      openaiRequest.stream = true;

      // Get effective streaming configuration
      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      // Make streaming HTTP request
      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(openaiRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      if (!response.body) {
        throw new StreamError({
          code: ErrorCode.STREAM_INTERRUPTED,
          message: 'Response body is null',
          provenance: {
            backend: this.metadata.name,
          },
        });
      }

      // Parse SSE stream
      let contentBuffer = '';

      let finishReasonReceived: FinishReason | undefined;
      let usage: IRUsage | undefined;

      const toolAssembler = new ToolCallAssembler();
      let doneYielded = false;

      const buildDoneChunk = (
        finishReason: FinishReason,
        interrupted?: StreamDoneChunk['interrupted']
      ): IRStreamChunk => {
        doneYielded = true;
        return {
          type: 'done',
          sequence: sequence++,
          finishReason,
          usage,
          ...(interrupted && { interrupted }),
          message: buildStreamDoneMessage(contentBuffer, toolAssembler.calls),
        };
      };

      const answer = await peekModel(response.body, link.signal);
      link.started();
      yield {
        type: 'start',
        sequence: sequence++,
        metadata: {
          ...request.metadata,
          provenance: {
            ...request.metadata.provenance,
            backend: this.metadata.name,
            locality: localityForBaseURL(this.baseURL),
            servedBy: servedByForBaseURL(this.baseURL),
            servedModel: answer.model,
            requestedModel: modelOf(request, this.config, DEFAULT_MODEL),
          },
        },
      };

      // Read stream. Frame parsing, in-stream error events and malformed
      // frames are handled by the shared reader (#195, #197).
      const redactor = redactorOf(response);
      for await (const event of readOpenAICompatSSE(answer.body, this.metadata.name)) {
        if (event.type === 'done') {
          // Stream complete - yield the done chunk (deferred until here
          // so the trailing include_usage chunk can be folded in). Without a
          // finish_reason, [DONE] does not prove the answer is complete: a
          // gateway can send it after losing its upstream. See below.
          if (finishReasonReceived && !doneYielded) {
            yield buildDoneChunk(finishReasonReceived, event.interrupted);
          }
          continue;
        }
        if (event.type === 'failure') {
          yield streamFailureChunk(event, sequence++);
          return;
        }

        const chunk = event.value as OpenAIStreamChunk;
        const data = event.raw;

        try {
          // Final usage chunk (stream_options.include_usage) has empty choices
          if (chunk.usage) {
            usage = {
              promptTokens: chunk.usage.prompt_tokens,
              completionTokens: chunk.usage.completion_tokens,
              totalTokens: chunk.usage.total_tokens,
              ...promptCacheDetails(chunk.usage),
            };
          }

          // Validate chunk structure
          if (!chunk.choices || chunk.choices.length === 0) {
            if (!chunk.usage) {
              console.warn('Invalid chunk structure: no choices', redactor.value(chunk));
            }
            continue;
          }

          const choice = chunk.choices[0];
          if (!choice) {
            continue;
          }

          // Content delta. The last chunk of some servers has a finish_reason
          // and no delta; reading it must not throw, or the reason is lost.
          if (choice.delta?.content) {
            contentBuffer += choice.delta.content;

            // Build content chunk with optional accumulated field
            const contentChunk: IRStreamChunk = {
              type: 'content',
              sequence: sequence++,
              delta: choice.delta.content,
              role: 'assistant',
            };

            // Add accumulated field if configured
            if (includeBoth) {
              (contentChunk as any).accumulated = contentBuffer;
            }

            yield contentChunk;
          }

          // Tool call deltas: accumulate and re-emit as IR chunks
          yield* toolAssembler.ingest(choice.delta?.tool_calls, () => sequence++);

          // Finish reason: record it; the done chunk is yielded at [DONE]
          // (or stream end) so trailing usage data can be included
          if (choice.finish_reason && !finishReasonReceived) {
            finishReasonReceived = mapOpenAICompatFinishReason(choice.finish_reason);
          }
        } catch (processError) {
          // Chunk was valid JSON but unusable; keep streaming
          console.warn(
            'Failed to process SSE chunk:',
            redactor.text(data),
            redactor.unreadable(processError, data)
          );
          continue;
        }
      }

      // No done chunk yet. A finish_reason means the model completed and the
      // server left out [DONE] (some do); without one the output is incomplete,
      // with or without [DONE].
      if (!doneYielded) {
        if (finishReasonReceived) {
          yield buildDoneChunk(finishReasonReceived);
        } else {
          yield streamFailureChunk(
            streamInterruptedFailure(this.metadata.name, contentBuffer.length),
            sequence++
          );
        }
      }
    } catch (error) {
      // Yield error chunk
      yield caughtErrorChunk(error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Health check to verify OpenAI API is accessible.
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
   * Estimate the cost at the listed price of the model, null when it has none. An adapter
   * for another provider that extends this one needs a method of its own.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = modelOf(request, this.config, DEFAULT_MODEL);
    return estimateListedCost('openai', model, request);
  }

  /**
   * The model of `embed()` when the request names none, `undefined` if it has to name one.
   * An adapter for another provider that extends this one needs its own.
   */
  protected get defaultEmbedModel(): string | undefined {
    return 'text-embedding-3-small';
  }

  /**
   * Generate embeddings via the /embeddings endpoint.
   *
   * An adapter whose provider has no embeddings (`capabilities.embeddings: false`) sends only
   * a request that names its model, which may be for a server of your own.
   */
  async embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    if (!request.parameters?.model && this.metadata.capabilities.embeddings === false) {
      throw new AdapterError({
        code: ErrorCode.UNSUPPORTED_FEATURE,
        message: `${this.metadata.name} has no embeddings. If your baseURL has them, set parameters.model`,
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }
    return executeOpenAICompatibleEmbed({
      baseURL: this.baseURL,
      headers: this.getHeaders(),
      request,
      backendName: this.metadata.name,
      defaultModel: this.defaultEmbedModel,
      signal,
    });
  }

  /**
   * Estimate embedding cost in USD via the model registry.
   */
  estimateEmbedCost(request: IREmbedRequest): Promise<number | null> {
    const fallback =
      this.metadata.capabilities.embeddings === false ? undefined : this.defaultEmbedModel;
    const model = request.parameters?.model || fallback;
    const inputPer1M = model ? getModelPricingInfo(model)?.inputPer1M : undefined;
    if (inputPer1M === undefined) {
      return Promise.resolve(null);
    }
    const inputs = typeof request.input === 'string' ? [request.input] : request.input;
    const totalChars = inputs.reduce((sum, text) => sum + text.length, 0);
    return Promise.resolve((Math.ceil(totalChars / 4) / 1_000_000) * inputPer1M);
  }

  /**
   * List available models from OpenAI.
   *
   * This method supports three sources:
   * 1. Static config (config.models) - highest priority
   * 2. Cache (if enabled and not expired)
   * 3. Remote API (/v1/models endpoint)
   */
  async listModels(options?: ListModelsOptions): Promise<ListModelsResult> {
    try {
      // 1. Check static config override first
      if (this.config.models && !options?.forceRefresh) {
        return buildStaticResult(this.config.models, 'openai');
      }

      // 2. Check cache
      if (this.config.cacheModels !== false && !options?.forceRefresh) {
        const cached = this.modelCache.get(this.metadata.name);
        if (cached) {
          return applyModelFilter(cached, options?.filter);
        }
      }

      // 3. Fetch from OpenAI API
      const endpoint = this.config.modelsEndpoint || `${this.baseURL}/models`;
      const response = await safeFetch(endpoint, {
        baseURL: this.config.modelsEndpoint || this.baseURL,
        method: 'GET',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(this.config.timeout || 30000),
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as OpenAIModelsResponse;

      // 4. Transform to AIModel format
      const models = data.data.map((model) => this.transformOpenAIModel(model));

      // 5. Build result
      const result: ListModelsResult = {
        models,
        source: 'remote',
        fetchedAt: Date.now(),
        isComplete: true,
      };

      // 6. Cache the result
      if (this.config.cacheModels !== false) {
        const ttl = this.config.modelsCacheTTL || 3600000; // 1 hour default
        this.modelCache.set(this.metadata.name, result, ttl);
      }

      // 7. Apply filter if requested
      return applyModelFilter(result, options?.filter);
    } catch (error) {
      // If we have a cached result, return it as fallback
      if (!options?.forceRefresh) {
        const cached = this.modelCache.get(this.metadata.name);
        if (cached) {
          return cached;
        }
      }

      // Re-throw known errors
      if (error instanceof AdapterError) {
        throw error;
      }

      // Wrap unknown errors
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Failed to list OpenAI models: ${error instanceof Error ? error.message : String(error)}`,
        isRetryable: true,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Invalidate the cached model list.
   *
   * Forces the next listModels() call to fetch fresh data from the API
   * (unless static models are configured).
   *
   * @returns This adapter for method chaining
   */
  invalidateModelCache(): OpenAIBackendAdapter {
    this.modelCache.invalidate(this.metadata.name);
    return this;
  }

  // ==========================================================================
  // Private Helper Methods
  // ==========================================================================

  /**
   * Convert IR request to OpenAI format.
   *
   * Public method for testing and debugging - see what will be sent to OpenAI.
   */
  public fromIR(request: IRChatRequest): OpenAIRequest {
    try {
      // Normalize system messages (OpenAI uses in-messages strategy)
      const { messages } = normalizeSystemMessages(
        request.messages,
        this.metadata.capabilities.systemMessageStrategy,
        this.metadata.capabilities.supportsMultipleSystemMessages
      );

      // Convert messages (a single IR message may expand to multiple OpenAI
      // messages, e.g. tool results become separate role:'tool' messages)
      const openaiMessages: OpenAIMessage[] = messages.flatMap((msg) =>
        this.convertMessageToOpenAI(msg)
      );

      // Build OpenAI request
      const model = modelOf(request, this.config, DEFAULT_MODEL);
      const openaiRequest: OpenAIRequest = {
        ...(this.sendsNativeFields && nativeFields(request, 'openai')),
        model,
        messages: openaiMessages,
        temperature: request.parameters?.temperature,
        ...(requiresMaxCompletionTokens(model)
          ? { max_completion_tokens: request.parameters?.maxTokens }
          : { max_tokens: request.parameters?.maxTokens }),
        top_p: request.parameters?.topP,
        frequency_penalty: request.parameters?.frequencyPenalty,
        presence_penalty: request.parameters?.presencePenalty,
        stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
        stream: request.stream,
        stream_options: request.stream ? { include_usage: true } : undefined,
        user: request.parameters?.user,
        seed: request.parameters?.seed,
        tools: request.tools?.map((tool) => ({
          type: 'function' as const,
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters as unknown as Record<string, unknown>,
            ...(this.sendsNativeFields && isStrictTool(tool, 'openai') && { strict: true }),
          },
        })),
        tool_choice: this.convertToolChoice(request.toolChoice),
        response_format: request.responseFormat
          ? {
              type: 'json_schema',
              json_schema: {
                name: 'response',
                schema: request.responseFormat.schema as unknown as Record<string, unknown>,
                strict: request.responseFormat.strict,
              },
            }
          : undefined,
      };

      return openaiRequest;
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert IR to OpenAI format: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert OpenAI response to IR format.
   *
   * Public method for testing and debugging - parse OpenAI responses manually.
   */
  public toIR(
    response: OpenAIResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    try {
      const choice = response.choices[0];
      if (!choice) {
        throw new Error('No choices in OpenAI response');
      }

      // Convert message (including any tool calls)
      const text = this.convertMessageContentFromOpenAI(choice.message.content);
      const toolCalls = choice.message.tool_calls ?? [];

      const message = buildOpenAICompatResponseMessage('assistant', text, toolCalls, {
        finishReason: choice.finish_reason,
        backendName: this.metadata.name,
        response,
      });

      // Map finish reason
      const finishReason = mapOpenAICompatFinishReason(choice.finish_reason);

      // Build IR response
      const irResponse: IRChatResponse = {
        message,
        finishReason,
        usage: response.usage
          ? {
              promptTokens: response.usage.prompt_tokens,
              completionTokens: response.usage.completion_tokens,
              totalTokens: response.usage.total_tokens,
              ...promptCacheDetails(response.usage),
            }
          : undefined,
        metadata: {
          ...originalRequest.metadata,
          providerResponseId: response.id,
          provenance: {
            ...originalRequest.metadata.provenance,
            backend: this.metadata.name,
            locality: localityForBaseURL(this.baseURL),
            servedBy: servedByForBaseURL(this.baseURL),
            servedModel: response.model,
            requestedModel: modelOf(originalRequest, this.config, DEFAULT_MODEL),
          },
          custom: {
            ...originalRequest.metadata.custom,
            openaiResponseId: response.id,
            latencyMs,
            ...(originalRequest.responseFormat ? { responseFormatEnforced: true } : {}),
          },
        },
        raw: response as unknown as Record<string, unknown>,
      };

      return irResponse;
    } catch (error) {
      if (error instanceof AdapterError) {
        throw error;
      }
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert OpenAI response to IR: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert IR toolChoice to OpenAI tool_choice.
   */
  private convertToolChoice(toolChoice: IRChatRequest['toolChoice']): OpenAIRequest['tool_choice'] {
    if (toolChoice === undefined) {
      return undefined;
    }
    if (typeof toolChoice === 'string') {
      return toolChoice;
    }
    return { type: 'function', function: { name: toolChoice.name } };
  }

  /**
   * Convert IR message to OpenAI message(s).
   *
   * Returns an array because OpenAI represents tool results as separate
   * role:'tool' messages (one per tool_use id), while the IR allows multiple
   * tool_result blocks inside a single message.
   */
  private convertMessageToOpenAI(message: IRMessage): OpenAIMessage[] {
    if (typeof message.content === 'string') {
      return [
        {
          role: message.role,
          content: message.content,
          name: message.name,
        },
      ];
    }

    // Partition structured content blocks
    const toolResults = message.content.filter((block) => block.type === 'tool_result');
    const toolUses = message.content.filter((block) => block.type === 'tool_use');
    const otherBlocks = message.content.filter(
      (block) => block.type !== 'tool_result' && block.type !== 'tool_use'
    );

    const messages: OpenAIMessage[] = [];

    // Each tool result becomes its own role:'tool' message
    for (const block of toolResults) {
      messages.push({
        role: 'tool',
        tool_call_id: block.toolUseId,
        content: toolResultText(block.content),
      });
    }

    // Remaining content (text/images) plus any tool calls form one message
    if (otherBlocks.length > 0 || toolUses.length > 0) {
      const content: OpenAIMessageContent =
        otherBlocks.length > 0
          ? otherBlocks.map((rawBlock) => {
              const block = requireResolvedContent(rawBlock, 'openai-backend');
              switch (block.type) {
                case 'text':
                  return { type: 'text' as const, text: block.text };

                case 'image': {
                  const detail = this.sendsNativeFields ? imageDetail(block) : undefined;
                  if (block.source.type === 'url') {
                    return {
                      type: 'image_url' as const,
                      image_url: { url: block.source.url, ...(detail && { detail }) },
                    };
                  } else {
                    // Convert base64 to data URL
                    const dataUrl = `data:${block.source.mediaType};base64,${block.source.data}`;
                    return {
                      type: 'image_url' as const,
                      image_url: { url: dataUrl, ...(detail && { detail }) },
                    };
                  }
                }

                case 'audio': {
                  const { source } = block;
                  const format = this.audioFormatOf(source);
                  return source.type === 'base64' && format
                    ? { type: 'input_audio' as const, input_audio: { data: source.data, format } }
                    : { type: 'text' as const, text: contentToNote(block) };
                }

                default:
                  // It has no documents or video in chat
                  return { type: 'text' as const, text: contentToNote(block) };
              }
            })
          : '';

      messages.push({
        role: message.role,
        content,
        name: message.name,
        tool_calls:
          toolUses.length > 0
            ? toolUses.map((block) => ({
                id: block.id,
                type: 'function' as const,
                function: {
                  name: block.name,
                  arguments: JSON.stringify(block.input),
                },
              }))
            : undefined,
      });
    }

    return messages;
  }

  /**
   * Convert OpenAI message content to string.
   */
  private convertMessageContentFromOpenAI(
    content: OpenAIMessageContent | null | undefined
  ): string {
    // OpenAI-compatible servers send `content: null` alongside tool_calls.
    if (content === null || content === undefined) {
      return '';
    }
    if (typeof content === 'string') {
      return content;
    }

    // Extract text from content blocks
    return content
      .map((block) => {
        if (block.type === 'text') {
          return block.text;
        }
        return '';
      })
      .join('');
  }

  /**
   * Make HTTP request to OpenAI API.
   */
  private async makeRequest(request: OpenAIRequest, signal?: AbortSignal): Promise<OpenAIResponse> {
    const response = await safeFetch(`${this.baseURL}/chat/completions`, {
      baseURL: this.baseURL,
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(request),
      signal,
    });

    if (!response.ok) {
      throw await httpError(response, { backend: this.metadata.name });
    }

    const data = (await response.json()) as OpenAIResponse;
    return data;
  }

  /**
   * Get HTTP headers for OpenAI API requests.
   */
  private getHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.apiKey}`,
      ...this.config.headers,
    };
  }

  /**
   * Transform OpenAI model object to AIModel.
   */
  private transformOpenAIModel(model: OpenAIModel): AIModel {
    return {
      id: model.id,
      name: model.id, // OpenAI doesn't provide separate display names
      created: new Date(model.created * 1000).toISOString(),
      ownedBy: model.owned_by,
      // Note: OpenAI /models endpoint doesn't include capability info
      // This would need to be enriched from a static mapping if needed
    };
  }
}
