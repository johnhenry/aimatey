/**
 * AI21 Labs Backend Adapter
 *
 * Adapts Universal IR to AI21 Labs Chat Completions API.
 * AI21 is OpenAI-compatible with Jamba models featuring efficient tokenization.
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
  IRStreamChunk,
} from '@johnhenry/aimatey-types';
import { ProviderError, StreamError, ErrorCode } from '@johnhenry/aimatey-errors';
import { normalizeSystemMessages } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  mediaToNotes,
  buildStaticResult,
  withMediaWarning,
  applyModelFilter,
  DEFAULT_AI21_MODELS,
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
import { peekModel } from '../stream-model.js';
import { linkRequest } from '../stream-abort.js';
import type { ListModelsOptions, ListModelsResult } from '@johnhenry/aimatey-types';
import { httpError, safeFetch } from '../safe-fetch.js';
import { estimateListedCost } from '../pricing.js';

/** The model of a request that names none, when the config has no `defaultModel`. */
const DEFAULT_MODEL = 'jamba-1.5-mini';

// ============================================================================
// AI21 Labs API Types (OpenAI-compatible)
// ============================================================================

export interface AI21Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null; // AI21 only supports text content
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface AI21Request {
  model: string;
  messages: AI21Message[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string[];
  stream?: boolean;
  tools?: OpenAICompatToolFields['tools'];
  // AI21-specific parameters
  n?: number; // Number of completions
  documents?: Array<{
    // Documents for RAG
    content: string;
    metadata?: Record<string, any>;
  }>;
}

export interface AI21Response {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: AI21Message;
    finish_reason: 'stop' | 'length' | 'tool_calls' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface AI21StreamChunk {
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
// AI21 Labs Backend Adapter
// ============================================================================

/**
 * Backend adapter for AI21 Labs Chat Completions API.
 *
 * Features:
 * - Jamba models with efficient tokenization
 * - OpenAI-compatible API
 * - RAG support with document parameter
 * - Text-only (no vision support)
 * - Function calling (tools / tool_calls)
 */
export class AI21BackendAdapter implements BackendAdapter<AI21Request, AI21Response> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://api.ai21.com/studio/v1';
    this.metadata = {
      name: 'ai21-backend',
      version: '1.0.0',
      provider: 'AI21 Labs',
      capabilities: {
        streaming: true,
        multiModal: false, // Text-only
        tools: true, // Function calling (tools / tool_calls)
        structuredOutput: 'fallback',
        maxContextTokens: 256000, // Jamba 1.5 has 256K context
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
   * Convert IR to AI21 format.
   */
  public fromIR(request: IRChatRequest): AI21Request {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(mediaToNotes(request.messages), request.responseFormat),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    // AI21 only supports text content, so extract text from multi-modal content
    const ai21Messages: AI21Message[] = messages
      .flatMap((msg) => convertIRMessageToOpenAICompat(msg, this.metadata.name))
      .map((msg) => ({
        ...msg,
        // A tool-role message without a tool_call_id is plain text, not a tool result
        role: msg.role === 'tool' && !msg.tool_call_id ? 'user' : msg.role,
        content:
          msg.tool_calls && !msg.content?.length ? '' : openAICompatContentToText(msg.content),
      }));

    const ai21Request: AI21Request = {
      model: this.resolveModel(request),
      messages: ai21Messages,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      frequency_penalty: request.parameters?.frequencyPenalty,
      presence_penalty: request.parameters?.presencePenalty,
      stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
      stream: request.stream || false,
    };

    // Add AI21-specific parameters if provided
    if (request.parameters?.custom?.documents) {
      ai21Request.documents = request.parameters.custom.documents as Array<{
        content: string;
        metadata?: Record<string, any>;
      }>;
    }
    if (request.parameters?.custom?.n) {
      ai21Request.n = request.parameters.custom.n as number;
    }

    // AI21 documents `tools` only (no tool_choice), so tool_choice is not sent.
    const { tools } = buildOpenAICompatToolFields(request);
    if (tools) {
      ai21Request.tools = tools;
    }

    return ai21Request;
  }

  /**
   * Convert AI21 response to IR.
   */
  public toIR(
    response: AI21Response,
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

    const rawContent = choice.message.content ?? '';
    const message: IRMessage = buildOpenAICompatResponseMessage(
      choice.message.role === 'assistant' ? 'assistant' : 'user',
      originalRequest.responseFormat ? extractStructuredOutputJSON(rawContent) : rawContent,
      choice.message.tool_calls,
      { finishReason: choice.finish_reason, backendName: this.metadata.name, response }
    );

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
          ...(originalRequest.responseFormat ? { responseFormatEnforced: false } : {}),
        },
        warnings: originalRequest.responseFormat
          ? [
              ...(originalRequest.metadata.warnings ?? []),
              buildResponseFormatFallbackWarning(this.metadata.name),
            ]
          : originalRequest.metadata.warnings,
      },
      raw: response as unknown as Record<string, unknown>,
    };
  }

  /**
   * Execute non-streaming request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {});
    const link = linkRequest(signal, this.config.timeout);
    try {
      const ai21Request = this.fromIR(request);
      ai21Request.stream = false;

      const startTime = Date.now();
      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(ai21Request),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as AI21Response;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'AI21 Labs', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {});
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const ai21Request = this.fromIR(request);
      ai21Request.stream = true;

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(ai21Request),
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

        const chunk = event.value as AI21StreamChunk;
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
   * List available AI21 models.
   *
   * Since AI21 doesn't have a public models endpoint, this uses:
   * 1. Static config (config.models) - if provided
   * 2. Default model list - built-in list of Jamba models
   */
  listModels(options?: ListModelsOptions): Promise<ListModelsResult> {
    // 1. Check static config first
    if (this.config.models) {
      return Promise.resolve(buildStaticResult(this.config.models, 'ai21'));
    }

    // 2. Use default AI21 models
    const result: ListModelsResult = {
      models: [...DEFAULT_AI21_MODELS],
      source: 'static',
      fetchedAt: Date.now(),
      isComplete: true,
    };

    // 3. Apply filter if requested
    return Promise.resolve(applyModelFilter(result, options?.filter));
  }

  /**
   * Estimate cost at the listed price of the model; null when none is known.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = this.resolveModel(request);
    return estimateListedCost('ai21', model, request);
  }

  /** The model that a chat request goes to. */
  private resolveModel(request: IRChatRequest): string {
    return request.parameters?.model || this.config.defaultModel || DEFAULT_MODEL;
  }
}
