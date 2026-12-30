/**
 * Perplexity AI Backend Adapter
 *
 * Adapts Universal IR to Perplexity AI Chat Completions API.
 * Perplexity is OpenAI-compatible with search-augmented responses and citations.
 *
 * @module
 */

import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type {
  IRDecisionRequest,
  IRDecisionResponse,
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
import { peekModel } from '../stream-model.js';
import { linkRequest } from '../stream-abort.js';
import { decideViaSystemOne, estimateSystemOneCost } from '../decisions/systemone-client.js';
import { httpError, safeFetch } from '../safe-fetch.js';
import { estimateListedCost } from '../pricing.js';

/** The model of a request that names none, when the config has no `defaultModel`. */
const DEFAULT_MODEL = 'sonar';

// ============================================================================
// Perplexity AI API Types (OpenAI-compatible with search extensions)
// ============================================================================

export type PerplexityMessageContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

export interface PerplexityMessage {
  role: 'system' | 'user' | 'assistant';
  content: PerplexityMessageContent;
}

export interface PerplexityRequest {
  model: string;
  messages: PerplexityMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string[];
  stream?: boolean;
  search_domain_filter?: string[]; // Perplexity-specific: limit search to domains
  return_citations?: boolean; // Perplexity-specific: include citations
  return_images?: boolean; // Perplexity-specific: include images
  search_recency_filter?: string; // Perplexity-specific: time filter (month, week, day, hour)
}

export interface PerplexityResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: PerplexityMessage;
    finish_reason: 'stop' | 'length' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  citations?: string[]; // Perplexity-specific: source URLs
}

export interface PerplexityStreamChunk {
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
  citations?: string[];
}

// ============================================================================
// Perplexity AI Backend Adapter
// ============================================================================

/**
 * Backend adapter for Perplexity AI Chat Completions API.
 *
 * Features:
 * - Search-augmented responses with real-time web search
 * - Citations and source URLs
 * - OpenAI-compatible API
 * - Online and offline models
 * - Domain filtering and recency filtering
 */
export class PerplexityBackendAdapter implements BackendAdapter<
  PerplexityRequest,
  PerplexityResponse
> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://api.perplexity.ai';
    this.metadata = {
      name: 'perplexity-backend',
      version: '1.0.0',
      provider: 'Perplexity AI',
      capabilities: {
        streaming: true,
        multiModal: false, // Text-only
        tools: false, // No function calling
        structuredOutput: 'fallback',
        maxContextTokens: 128000,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
        // Typed decisions via `/v1/decisions` (pplx-decider).
        decisions: true,
        decisionModels: ['pplx-decider-v1-27b'],
        decisionTypes: ['choice', 'score', 'noul'],
        decisionImages: true,
      },
      config: {
        baseURL: this.baseURL,
      },
    };
  }

  /**
   * Convert IR to Perplexity format.
   */
  public fromIR(request: IRChatRequest): PerplexityRequest {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(
        toolBlocksToText(request.messages),
        request.responseFormat
      ),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const perplexityMessages: PerplexityMessage[] = messages.map((msg) => ({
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
                    url: mediaSourceToUrl(block.source, 'perplexity-backend'),
                  },
                };
              }
              return { type: 'text', text: contentToNote(block) };
            }),
    }));

    const perplexityRequest: PerplexityRequest = {
      model:
        // 'llama-3.1-sonar-*-online' models were retired when Perplexity
        // renamed its lineup to the plain 'sonar' family.
        this.resolveModel(request),
      messages: perplexityMessages,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      frequency_penalty: request.parameters?.frequencyPenalty,
      presence_penalty: request.parameters?.presencePenalty,
      stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
      stream: request.stream || false,
    };

    // Add Perplexity-specific parameters if provided in custom config
    if (request.parameters?.custom?.search_domain_filter) {
      perplexityRequest.search_domain_filter = request.parameters.custom
        .search_domain_filter as string[];
    }
    if (request.parameters?.custom?.return_citations !== undefined) {
      perplexityRequest.return_citations = request.parameters.custom.return_citations as boolean;
    }
    if (request.parameters?.custom?.return_images !== undefined) {
      perplexityRequest.return_images = request.parameters.custom.return_images as boolean;
    }
    if (request.parameters?.custom?.search_recency_filter) {
      perplexityRequest.search_recency_filter = request.parameters.custom
        .search_recency_filter as string;
    }

    return perplexityRequest;
  }

  /**
   * Convert Perplexity response to IR.
   */
  public toIR(
    response: PerplexityResponse,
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
    const content = originalRequest.responseFormat
      ? extractStructuredOutputJSON(rawContent)
      : rawContent;

    const message: IRMessage = {
      role: choice.message.role === 'assistant' ? 'assistant' : 'user',
      content,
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
          requestedModel: this.resolveModel(originalRequest),
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs,
          ...(response.citations && response.citations.length > 0
            ? { citations: response.citations }
            : {}),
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
    request = withMediaWarning(request, this.metadata.name);
    const link = linkRequest(signal, this.config.timeout);
    try {
      const perplexityRequest = this.fromIR(request);
      perplexityRequest.stream = false;

      const startTime = Date.now();
      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(perplexityRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as PerplexityResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'Perplexity AI', this.metadata.name, signal);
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
      const perplexityRequest = this.fromIR(request);
      perplexityRequest.stream = true;

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(perplexityRequest),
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
      let citations: string[] | undefined;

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
            requestedModel: this.resolveModel(request),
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

        const chunk = event.value as PerplexityStreamChunk;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;

        // Capture citations
        if (chunk.citations && chunk.citations.length > 0) {
          citations = chunk.citations;
        }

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
          const doneChunk: IRStreamChunk = {
            type: 'done',
            sequence: sequence++,
            finishReason: mapOpenAICompatFinishReason(choice.finish_reason),
            message: { role: 'assistant', content: contentBuffer },
            ...(event.usage && { usage: event.usage }),
            ...(event.interrupted && { interrupted: event.interrupted }),
          };

          // Include citations in done chunk
          if (citations && citations.length > 0) {
            (doneChunk as any).citations = citations;
          }

          yield doneChunk;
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
   * Answer a typed-decision request with pplx-decider (default
   * `pplx-decider-v1-27b`) via `POST <baseURL>/v1/decisions`. Answers are
   * System One-shaped. Images are sent as `images[]` of base64 data URLs; a
   * `url` source throws. UNVERIFIED: the plan documents "images" but not the
   * field name or encoding -- `images` of data URLs mirrors Clef; check the
   * live API before relying on it.
   */
  decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
    return decideViaSystemOne(request, {
      url: `${this.baseURL.replace(/\/+$/, '')}/v1/decisions`,
      baseURL: this.baseURL,
      dialect: 'systemone',
      model: request.parameters?.model || this.config.defaultModel || 'pplx-decider-v1-27b',
      sendImages: true,
      imageFormat: 'data-url',
      headers: this.getHeaders(),
      signal,
      backendName: this.metadata.name,
      provider: 'perplexity',
    });
  }

  /** Input-token pricing from the model registry ($0.04 per 1M; output free). */
  estimateDecisionCost(request: IRDecisionRequest): Promise<number | null> {
    return Promise.resolve(
      estimateSystemOneCost(
        request,
        request.parameters?.model || this.config.defaultModel || 'pplx-decider-v1-27b'
      )
    );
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
    const model = this.resolveModel(request);
    return estimateListedCost('perplexity', model, request);
  }

  /** The model that a chat request goes to. */
  private resolveModel(request: IRChatRequest): string {
    return request.parameters?.model || this.config.defaultModel || DEFAULT_MODEL;
  }
}
