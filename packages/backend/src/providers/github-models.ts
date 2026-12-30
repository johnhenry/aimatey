/**
 * GitHub Models Backend Adapter
 *
 * Adapts Universal IR to GitHub Models' Chat Completions API.
 * GitHub Models was OpenAI-compatible and free to any GitHub account, fronting
 * models from OpenAI, Meta, DeepSeek, Mistral, Microsoft, and Cohere.
 *
 * GitHub retired the service on 2026-07-30 (https://docs.github.com/en/github-models),
 * so requests to its default URL fail. This module (the
 * `@johnhenry/aimatey-backend/github-models` subpath) is deprecated and will
 * be removed in the next major version.
 *
 * @deprecated GitHub retired GitHub Models on 2026-07-30. Use another backend.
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
  buildToolWarnings,
  toolBlocksToText,
  caughtErrorChunk,
  mapOpenAICompatFinishReason,
  readOpenAICompatChatSSE,
  streamFailureChunk,
  streamInterruptedFailure,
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
import { contentToNote, normalizeSystemMessages, mediaSourceToUrl } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import { httpError, safeFetch } from '../safe-fetch.js';

/** The model without one in the request or the configuration. */
const DEFAULT_MODEL = 'openai/gpt-4o-mini';

// ============================================================================
// GitHub Models API Types (OpenAI-compatible)
// ============================================================================

export type GitHubModelsMessageContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

export interface GitHubModelsMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: GitHubModelsMessageContent;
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

export interface GitHubModelsRequest {
  model: string;
  messages: GitHubModelsMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string[];
  stream?: boolean;
}

export interface GitHubModelsResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: GitHubModelsMessage;
    finish_reason: 'stop' | 'length' | 'tool_calls' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface GitHubModelsStreamChunk {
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
// GitHub Models Backend Adapter
// ============================================================================

const DEPRECATION_MESSAGE =
  'GitHubModelsBackendAdapter is deprecated: GitHub retired GitHub Models on 2026-07-30 ' +
  '(https://docs.github.com/en/github-models). The adapter will be removed in the next major ' +
  'version of @johnhenry/aimatey-backend; use another backend.';

let deprecationWarned = false;

/** Print the deprecation once per process, on the first request. */
function warnDeprecated(): void {
  if (!deprecationWarned) {
    deprecationWarned = true;
    console.warn(DEPRECATION_MESSAGE);
  }
}

/**
 * Backend adapter for GitHub Models' Chat Completions API (OpenAI-compatible,
 * models.github.ai/inference).
 *
 * @deprecated GitHub retired GitHub Models on 2026-07-30, so requests to the
 * default URL fail. The first request prints a warning. Use another backend;
 * this class will be removed in the next major version.
 */
export class GitHubModelsBackendAdapter implements BackendAdapter<
  GitHubModelsRequest,
  GitHubModelsResponse
> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://models.github.ai/inference';
    this.metadata = {
      name: 'github-models-backend',
      version: '1.0.0',
      provider: 'GitHub Models',
      capabilities: {
        embeddings: true,
        maxEmbeddingBatchSize: 100,
        streaming: true,
        multiModal: true, // gpt-4o, gpt-4.1, llama-3.2-vision, etc.
        tools: false, // GitHub Models was retired 2026-07-30; left false (#207)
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
      },
      config: {
        baseURL: this.baseURL,
      },
    };
  }

  /**
   * Convert IR to GitHub Models format.
   */
  public fromIR(request: IRChatRequest): GitHubModelsRequest {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(
        toolBlocksToText(request.messages),
        request.responseFormat
      ),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const githubMessages: GitHubModelsMessage[] = messages.map((msg) => ({
      role: msg.role,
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
                    url: mediaSourceToUrl(block.source, 'github-models-backend'),
                  },
                };
              }
              return { type: 'text', text: contentToNote(block) };
            }),
    }));

    return {
      model: modelOf(request, this.config, DEFAULT_MODEL),
      messages: githubMessages,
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
   * Convert GitHub Models response to IR.
   */
  public toIR(
    response: GitHubModelsResponse,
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
   * Generate embeddings via the OpenAI-compatible /embeddings endpoint.
   */
  embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    warnDeprecated();
    return executeOpenAICompatibleEmbed({
      baseURL: this.baseURL,
      headers: this.getHeaders(),
      request,
      backendName: this.metadata.name,
      defaultModel: 'openai/text-embedding-3-small',
      signal,
    });
  }

  /**
   * Execute non-streaming request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name);
    warnDeprecated();
    const link = linkRequest(signal, this.config.timeout);
    try {
      const githubRequest = this.fromIR(request);
      githubRequest.stream = false;

      const startTime = Date.now();
      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(githubRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as GitHubModelsResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'GitHub Models', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name);
    warnDeprecated();
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const githubRequest = this.fromIR(request);
      githubRequest.stream = true;

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(githubRequest),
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

      // The shared reader reports an error event, a malformed frame and a broken stream.
      let doneYielded = false;
      for await (const event of readOpenAICompatChatSSE(answer.body, this.metadata.name)) {
        if (event.type === 'done') {
          continue;
        }
        if (event.type === 'failure') {
          yield streamFailureChunk(event, sequence++);
          return;
        }

        const choice = (event.value as GitHubModelsStreamChunk).choices?.[0];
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
   * Health check. Hits the public (unauthenticated) model catalog rather than
   * `/chat/completions`, which has no cheap no-op request shape to send.
   */
  async healthCheck(): Promise<boolean> {
    try {
      const response = await safeFetch('https://models.github.ai/catalog/models', {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Estimate cost. GitHub Models is free — usage counts against the caller's
   * Copilot subscription rate limits, not per-token billing.
   */
  estimateCost(_request: IRChatRequest): Promise<number | null> {
    return Promise.resolve(null);
  }
}
