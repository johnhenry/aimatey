/**
 * DashScope (Alibaba Cloud Model Studio) Backend Adapter
 *
 * Adapts Universal IR to Alibaba Cloud Model Studio's OpenAI-compatible mode.
 * DashScope hosts the Qwen model family (commercial and open-source variants).
 *
 * @module
 */

import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type { IREmbedRequest, IREmbedResponse } from '@johnhenry/aimatey-types';
import {
  withMediaWarning,
  executeOpenAICompatibleEmbed,
  buildStructuredOutputFallbackMessages,
  extractStructuredOutputJSON,
  buildResponseFormatFallbackWarning,
  buildStreamDoneMessage,
  buildOpenAICompatToolFields,
  buildOpenAICompatResponseMessage,
  convertIRMessageToOpenAICompat,
  openAICompatContentToText,
  ToolCallAssembler,
  type OpenAICompatToolFields,
  caughtErrorChunk,
  readOpenAICompatChatSSE,
  streamFailureChunk,
  streamInterruptedFailure,
  mapOpenAICompatFinishReason,
  requestError,
  promptCacheDetails,
} from '../shared.js';
import { modelOf } from '../model-of.js';
import { peekModel } from '../stream-model.js';
import { linkRequest } from '../stream-abort.js';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRStreamChunk,
} from '@johnhenry/aimatey-types';
import { ProviderError, StreamError, ErrorCode } from '@johnhenry/aimatey-errors';
import { embedInBatches, normalizeSystemMessages } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import { httpError, safeFetch } from '../safe-fetch.js';

/** The model without one in the request or the configuration. */
const DEFAULT_MODEL = 'qwen3.7-flash';

// ============================================================================
// DashScope API Types (OpenAI-compatible mode)
// ============================================================================

export type DashScopeMessageContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

export interface DashScopeMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: DashScopeMessageContent | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

export interface DashScopeRequest extends OpenAICompatToolFields {
  model: string;
  messages: DashScopeMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string[];
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
}

export interface DashScopeResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: DashScopeMessage;
    finish_reason: 'stop' | 'length' | 'tool_calls' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface DashScopeStreamChunk {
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
        index?: number;
        id?: string;
        type?: 'function';
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason: 'stop' | 'length' | 'tool_calls' | null;
  }>;
}

// ============================================================================
// DashScope Backend Adapter
// ============================================================================

/**
 * Most texts in one embedding request, for `text-embedding-v3` and `-v4`. Also for models that
 * are not known here, because it is the lowest one.
 * https://www.alibabacloud.com/help/en/model-studio/text-embedding-synchronous-api
 */
const MAX_EMBED_TEXTS = 10;

/**
 * Backend adapter for Alibaba Cloud Model Studio's OpenAI-compatible mode.
 *
 * Features:
 * - Qwen model family (qwen3.7-max/plus, qwen3.6-flash, and open-source Qwen)
 * - OpenAI-compatible API (`/compatible-mode/v1`)
 * - Vision model support (Qwen-VL family)
 * - Free tier: 1,000,000 tokens per model on Alibaba Cloud International
 */
export class DashScopeBackendAdapter implements BackendAdapter<
  DashScopeRequest,
  DashScopeResponse
> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    // International (Singapore) endpoint by default; mainland China deployments
    // should override baseURL with their region-specific compatible-mode URL.
    this.baseURL = config.baseURL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
    this.metadata = {
      name: 'dashscope-backend',
      version: '1.0.0',
      provider: 'Alibaba Cloud Model Studio (DashScope)',
      capabilities: {
        embeddings: true,
        maxEmbeddingBatchSize: MAX_EMBED_TEXTS,
        splitsEmbeddings: true, // the limit depends on the model
        streaming: true,
        multiModal: true, // Qwen-VL family
        tools: true, // Function calling (OpenAI-compatible tools / tool_calls)
        structuredOutput: 'fallback',
        maxContextTokens: 131072,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
      },
      config: {
        baseURL: this.baseURL,
      },
    };
  }

  /**
   * Convert IR to DashScope format.
   */
  public fromIR(request: IRChatRequest): DashScopeRequest {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(request.messages, request.responseFormat),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const dashScopeMessages = messages.flatMap((msg) =>
      convertIRMessageToOpenAICompat(msg, this.metadata.name)
    ) as DashScopeMessage[];

    const chatRequest: DashScopeRequest = {
      model: modelOf(request, this.config, DEFAULT_MODEL),
      messages: dashScopeMessages,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      frequency_penalty: request.parameters?.frequencyPenalty,
      presence_penalty: request.parameters?.presencePenalty,
      stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
      stream: request.stream || false,
    };
    Object.assign(chatRequest, buildOpenAICompatToolFields(request));
    return chatRequest;
  }

  /**
   * Convert DashScope response to IR.
   */
  public toIR(
    response: DashScopeResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    const choice = response.choices[0];
    if (!choice) {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: 'No choices returned in response',
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }

    const rawContent = openAICompatContentToText(choice.message.content);
    const content = originalRequest.responseFormat
      ? extractStructuredOutputJSON(rawContent)
      : rawContent;
    const message: IRMessage = buildOpenAICompatResponseMessage(
      choice.message.role === 'assistant' ? 'assistant' : 'user',
      content,
      choice.message.tool_calls,
      { finishReason: choice.finish_reason, backendName: this.metadata.name, response }
    );

    const extraWarnings = [
      ...(originalRequest.responseFormat
        ? [buildResponseFormatFallbackWarning(this.metadata.name)]
        : []),
    ];

    return {
      message,
      finishReason: mapOpenAICompatFinishReason(choice.finish_reason),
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
          locality: 'external',
          servedModel: response.model,
          requestedModel: modelOf(originalRequest, this.config, DEFAULT_MODEL),
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs,
          ...(originalRequest.responseFormat ? { responseFormatEnforced: false } : {}),
        },
        warnings: extraWarnings.length
          ? [...(originalRequest.metadata.warnings ?? []), ...extraWarnings]
          : originalRequest.metadata.warnings,
      },
      raw: response as unknown as Record<string, unknown>,
    };
  }

  /**
   * Generate embeddings via the OpenAI-compatible /embeddings endpoint. A long input is sent in
   * parts that fit the limit of the model.
   */
  embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    const { model, maxBatchSize = Infinity } = request.parameters ?? {};
    const limit = model === 'qwen3.7-text-embedding' ? 20 : MAX_EMBED_TEXTS;
    return embedInBatches(
      request,
      Math.min(limit, maxBatchSize),
      (part) =>
        executeOpenAICompatibleEmbed({
          baseURL: this.baseURL,
          headers: this.getHeaders(),
          request: part,
          backendName: this.metadata.name,
          defaultModel: 'text-embedding-v4',
          signal,
        }),
      signal
    );
  }

  /**
   * Execute non-streaming request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name);
    const link = linkRequest(signal, this.config.timeout);
    try {
      const dashScopeRequest = this.fromIR(request);
      dashScopeRequest.stream = false;

      const startTime = Date.now();
      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(dashScopeRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as DashScopeResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'DashScope', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name);
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const dashScopeRequest = this.fromIR(request);
      dashScopeRequest.stream = true;
      dashScopeRequest.stream_options = { include_usage: true };

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(dashScopeRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      if (!response.body) {
        throw new StreamError({
          code: ErrorCode.STREAM_ERROR,
          message: 'No response body',
          provenance: { backend: this.metadata.name },
        });
      }
      let contentBuffer = '';
      const toolAssembler = new ToolCallAssembler();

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
            locality: 'external',
            servedModel: answer.model,
            requestedModel: modelOf(request, this.config, DEFAULT_MODEL),
          },
        },
      };

      // Frame parsing, in-stream error events and malformed frames are handled
      // by the shared reader, so a failed or cut-off stream ends in an `error`
      // chunk instead of looking complete (#197).
      let doneYielded = false;
      for await (const event of readOpenAICompatChatSSE(answer.body, this.metadata.name)) {
        if (event.type === 'done') {
          continue;
        }
        if (event.type === 'failure') {
          yield streamFailureChunk(event, sequence++);
          return;
        }

        const chunk = event.value as DashScopeStreamChunk;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;

        if (delta) {
          contentBuffer += delta;

          const contentChunk: IRStreamChunk = {
            type: 'content',
            sequence: sequence++,
            delta: delta,
            role: 'assistant',
          };

          if (includeBoth) {
            (contentChunk as any).accumulated = contentBuffer;
          }

          yield contentChunk;
        }

        for (const toolChunk of toolAssembler.ingest(choice?.delta?.tool_calls, () => sequence++)) {
          yield toolChunk;
        }

        if (choice?.finish_reason && !doneYielded) {
          doneYielded = true;
          yield {
            type: 'done',
            sequence: sequence++,
            finishReason: mapOpenAICompatFinishReason(choice.finish_reason),
            message: buildStreamDoneMessage(contentBuffer, toolAssembler.calls),
            ...(event.usage && { usage: event.usage }),
            ...(event.interrupted && { interrupted: event.interrupted }),
          };
        }
      }

      // The body ended without a finish_reason: the connection was cut short.
      if (!doneYielded) {
        yield streamFailureChunk(
          streamInterruptedFailure(this.metadata.name, contentBuffer.length),
          sequence++
        );
      }
    } catch (error) {
      yield caughtErrorChunk(error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Get HTTP headers.
   */
  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.config.apiKey}`,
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
   * Estimate cost. DashScope pricing isn't consistently published in English-
   * language docs across regions/models, so this returns null rather than
   * risk asserting a wrong number; override with a custom cost estimator if
   * you need budgeting against a specific known SKU.
   */
  estimateCost(_request: IRChatRequest): Promise<number | null> {
    return Promise.resolve(null);
  }
}
