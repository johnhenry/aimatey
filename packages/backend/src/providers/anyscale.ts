/**
 * Anyscale Backend Adapter
 *
 * Adapts Universal IR to Anyscale Endpoints Chat Completions API.
 * Anyscale is OpenAI-compatible with platform-oriented features.
 *
 * Anyscale removed the shared API on 2024-08-01, so requests to its default URL fail.
 * This module (the `@johnhenry/aimatey-backend/anyscale` subpath) is deprecated and will be
 * removed in the next major version.
 *
 * @deprecated For a model that you deployed at Anyscale, use `OpenAIBackendAdapter` with its
 * `baseURL`.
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
  IRStreamChunk,
} from '@johnhenry/aimatey-types';
import { ProviderError, StreamError, ErrorCode } from '@johnhenry/aimatey-errors';
import { contentToNote, normalizeSystemMessages, mediaSourceToUrl } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  withMediaWarning,
  buildStructuredOutputFallbackMessages,
  extractStructuredOutputJSON,
  buildResponseFormatFallbackWarning,
  buildToolWarnings,
  toolBlocksToText,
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
import { httpError, safeFetch } from '../safe-fetch.js';
import { linkRequest } from '../stream-abort.js';
import { estimateListedCost } from '../pricing.js';

/** The model of a request that names none, when the config has no `defaultModel`. */
const DEFAULT_MODEL = 'meta-llama/Meta-Llama-3.1-8B-Instruct';

// ============================================================================
// Anyscale API Types (OpenAI-compatible)
// ============================================================================

export type AnyscaleMessageContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

export interface AnyscaleMessage {
  role: 'system' | 'user' | 'assistant';
  content: AnyscaleMessageContent;
}

export interface AnyscaleRequest {
  model: string;
  messages: AnyscaleMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string[];
  stream?: boolean;
}

export interface AnyscaleResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: AnyscaleMessage;
    finish_reason: 'stop' | 'length' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface AnyscaleStreamChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: 'assistant';
      content?: string;
    };
    finish_reason: 'stop' | 'length' | null;
  }>;
}

// ============================================================================
// Anyscale Backend Adapter
// ============================================================================

const DEPRECATION_MESSAGE =
  'AnyscaleBackendAdapter is deprecated: Anyscale removed its shared API on 2024-08-01. ' +
  'The adapter will be removed in the next major version of @johnhenry/aimatey-backend. ' +
  'For a model that you deployed at Anyscale, use OpenAIBackendAdapter with its baseURL.';

let deprecationWarned = false;

/** Print the deprecation once per process, on the first request. */
function warnDeprecated(): void {
  if (!deprecationWarned) {
    deprecationWarned = true;
    console.warn(DEPRECATION_MESSAGE);
  }
}

/**
 * Backend adapter for Anyscale Endpoints Chat Completions API.
 *
 * @deprecated Anyscale removed the shared API on 2024-08-01, so requests to the default URL fail.
 * The first request prints a warning. For a model that you deployed at Anyscale, use
 * `OpenAIBackendAdapter` with its `baseURL`; this class will be removed in the next major version.
 *
 * Features:
 * - OpenAI-compatible API
 * - Platform-oriented features
 * - Text-only (no vision support)
 * - No function calling
 */
export class AnyscaleBackendAdapter implements BackendAdapter<AnyscaleRequest, AnyscaleResponse> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://api.endpoints.anyscale.com/v1';
    this.metadata = {
      name: 'anyscale-backend',
      version: '1.0.0',
      provider: 'Anyscale',
      capabilities: {
        streaming: true,
        multiModal: false, // Text-only
        tools: false, // Hosted Endpoints API was wound down (Aug 2024); no function-calling docs, left false (#207)
        structuredOutput: 'fallback',
        maxContextTokens: 4096, // Llama-2 default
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
   * Convert IR to Anyscale format.
   */
  public fromIR(request: IRChatRequest): AnyscaleRequest {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(
        toolBlocksToText(request.messages),
        request.responseFormat
      ),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const anyscaleMessages: AnyscaleMessage[] = messages.map((msg) => ({
      role: msg.role as 'system' | 'user' | 'assistant',
      content:
        typeof msg.content === 'string'
          ? msg.content
          : msg.content.map((block) => {
              if (block.type === 'text') {
                return { type: 'text', text: block.text };
              } else if (block.type === 'image') {
                return {
                  type: 'image_url',
                  image_url: {
                    url: mediaSourceToUrl(block.source, 'anyscale-backend'),
                  },
                };
              }
              return { type: 'text', text: contentToNote(block) };
            }),
    }));

    return {
      model: modelOf(request, this.config, DEFAULT_MODEL),
      messages: anyscaleMessages,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      frequency_penalty: request.parameters?.frequencyPenalty,
      presence_penalty: request.parameters?.presencePenalty,
      stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
      stream: request.stream || false,
    };
  }

  /**
   * Convert Anyscale response to IR.
   */
  public toIR(
    response: AnyscaleResponse,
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

    const rawContent =
      typeof choice.message.content === 'string'
        ? choice.message.content
        : choice.message.content.map((c: any) => (c.type === 'text' ? c.text : '')).join('');

    const message: IRMessage = {
      role: choice.message.role === 'assistant' ? 'assistant' : 'user',
      content: originalRequest.responseFormat
        ? extractStructuredOutputJSON(rawContent)
        : rawContent,
    };

    const extraWarnings = [
      ...(originalRequest.responseFormat
        ? [buildResponseFormatFallbackWarning(this.metadata.name)]
        : []),
      ...buildToolWarnings(originalRequest, this.metadata.name),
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
   * Execute non-streaming request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    warnDeprecated();
    request = withMediaWarning(request, this.metadata.name);
    const link = linkRequest(signal, this.config.timeout);
    try {
      const anyscaleRequest = this.fromIR(request);
      anyscaleRequest.stream = false;

      const startTime = Date.now();
      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(anyscaleRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as AnyscaleResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'Anyscale', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    warnDeprecated();
    request = withMediaWarning(request, this.metadata.name);
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const anyscaleRequest = this.fromIR(request);
      anyscaleRequest.stream = true;

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(anyscaleRequest),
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
      const toolWarnings = buildToolWarnings(request, this.metadata.name);

      const answer = await peekModel(response.body, link.signal);
      link.started();
      yield {
        type: 'start',
        sequence: sequence++,
        metadata: {
          ...request.metadata,
          warnings: toolWarnings.length
            ? [...(request.metadata.warnings ?? []), ...toolWarnings]
            : request.metadata.warnings,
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

        const chunk = event.value as AnyscaleStreamChunk;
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

        if (choice?.finish_reason && !doneYielded) {
          doneYielded = true;
          yield {
            type: 'done',
            sequence: sequence++,
            finishReason: mapOpenAICompatFinishReason(choice.finish_reason),
            message: { role: 'assistant', content: contentBuffer },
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
   * Estimate cost at the listed price of the model; null when none is known.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = modelOf(request, this.config, DEFAULT_MODEL);
    return estimateListedCost('anyscale', model, request);
  }
}
