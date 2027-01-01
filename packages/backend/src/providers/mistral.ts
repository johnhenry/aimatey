/**
 * Mistral Backend Adapter
 *
 * Adapts Universal IR to Mistral API.
 * Mistral uses OpenAI-compatible format with minor differences.
 *
 * @module
 */

import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type { IREmbedRequest, IREmbedResponse } from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRStreamChunk,
  IRWarning,
} from '@johnhenry/aimatey-types';
import { AdapterConversionError, StreamError, ErrorCode } from '@johnhenry/aimatey-errors';
import { createWarning, nativeFields, normalizeSystemMessages } from '@johnhenry/aimatey-utils';
import { getModelCache } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  mediaToNotes,
  withMediaWarning,
  executeOpenAICompatibleEmbed,
  buildStaticResult,
  applyModelFilter,
  DEFAULT_MISTRAL_MODELS,
  buildStructuredOutputFallbackMessages,
  extractStructuredOutputJSON,
  buildResponseFormatFallbackWarning,
  buildStreamDoneMessage,
  buildOpenAICompatToolFields,
  buildOpenAICompatResponseMessage,
  convertIRMessageToOpenAICompat,
  openAICompatContentToText,
  ToolCallAssembler,
  type ToolCallDelta,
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
import type { ListModelsOptions, ListModelsResult, AIModel } from '@johnhenry/aimatey-types';
import { httpError, safeFetch } from '../safe-fetch.js';
import { estimateListedCost } from '../pricing.js';
import {
  addContent,
  effortFor,
  keepThinking,
  type MistralContentChunk,
  restoreThinking,
  thinkingLeftOut,
} from '../mistral-thinking.js';

export type { MistralContentChunk };

/** The model of a request that names none, when the config has no `defaultModel`. */
const DEFAULT_MODEL = 'mistral-large-4-0';

// ============================================================================
// Mistral API Types (OpenAI-compatible)
// ============================================================================

export interface MistralMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  /** A list if the model thinks: its thinking, and then the text. */
  content: string | null | MistralContentChunk[];
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface MistralRequest extends OpenAICompatToolFields {
  model: string;
  messages: MistralMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stream?: boolean;
  safe_mode?: boolean;
  random_seed?: number;
  /** How much a model thinks, such as `low`, `medium` or `high`. Each model has its own values. */
  reasoning_effort?: string;
  stop?: string[];
}

export interface MistralResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: MistralMessage;
    finish_reason: 'stop' | 'length' | 'model_length' | 'tool_calls' | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/** One `data:` frame of a streamed Mistral response. */
interface MistralStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      /** The whole `content`, if it was a list; `content` has only its text then. */
      content_chunks?: MistralContentChunk[];
      tool_calls?: ToolCallDelta[];
    };
    finish_reason?: string | null;
  }>;
}

// ============================================================================
// Mistral Backend Adapter
// ============================================================================

/** A request in the format of Mistral. */
interface Converted {
  readonly body: MistralRequest;
  /** The messages of `body` without thinking. */
  readonly plain: MistralMessage[];
  /** What was changed or left out. */
  readonly warnings: readonly IRWarning[];
  /** Whether the `reasoning_effort` is from an OpenAI client. */
  readonly sendsClientEffort: boolean;
}

/** `request` with the `warnings` of `convert()`, and without the one for a field that is sent. */
function withWarnings(
  request: IRChatRequest,
  { warnings, sendsClientEffort }: Pick<Converted, 'warnings' | 'sendsClientEffort'>
): IRChatRequest {
  const before = request.metadata.warnings ?? [];
  const kept = sendsClientEffort
    ? before.filter(
        ({ source, field }) => source !== 'openai-frontend' || field !== 'reasoning_effort'
      )
    : before;
  if (warnings.length === 0 && kept.length === before.length) {
    return request;
  }
  const all = [...kept, ...warnings];
  return {
    ...request,
    metadata: { ...request.metadata, warnings: all.length > 0 ? all : undefined },
  };
}

export class MistralBackendAdapter implements BackendAdapter<MistralRequest, MistralResponse> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;
  private readonly modelCache: ReturnType<typeof getModelCache>;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://api.mistral.ai/v1';
    this.modelCache = getModelCache(config.modelsCacheScope || 'global');
    this.metadata = {
      name: 'mistral-backend',
      version: '1.0.0',
      provider: 'Mistral',
      capabilities: {
        embeddings: true,
        embeddingModels: ['mistral-embed'],
        maxEmbeddingBatchSize: 512,
        streaming: true,
        multiModal: false,
        tools: true, // Function calling (tools / tool_calls)
        structuredOutput: 'fallback',
        maxContextTokens: 32000,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: true,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
      },
      config: { baseURL: this.baseURL },
    };
  }

  /**
   * Generate embeddings via the OpenAI-compatible /embeddings endpoint.
   */
  embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    return executeOpenAICompatibleEmbed({
      baseURL: this.baseURL,
      headers: { Authorization: `Bearer ${this.config.apiKey}` },
      request,
      backendName: this.metadata.name,
      defaultModel: 'mistral-embed',
      signal,
    });
  }

  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['seed', 'stopSequences'],
    });
    const link = linkRequest(signal, this.config.timeout);
    try {
      const converted = this.convert(request);
      const { plain } = converted;
      // Not `converted.body`: a subclass can have a `fromIR()` of its own
      const mistralRequest = this.fromIR(request);
      request = withWarnings(request, converted);
      const startTime = Date.now();

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          ...this.config.headers,
        },
        body: JSON.stringify(mistralRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as MistralResponse;
      const answer = this.toIR(data, request, Date.now() - startTime);
      const content = data.choices[0]?.message.content;
      return {
        ...answer,
        message: this.withThinking(answer.message, content, { ...mistralRequest, messages: plain }),
      };
    } catch (error) {
      throw requestError(error, 'Mistral', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['seed', 'stopSequences'],
    });
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const converted = this.convert(request);
      const { plain } = converted;
      // Not `converted.body`: a subclass can have a `fromIR()` of its own
      const mistralRequest = this.fromIR(request);
      request = withWarnings(request, converted);
      mistralRequest.stream = true;

      // Get effective streaming configuration
      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/chat/completions`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          ...this.config.headers,
        },
        body: JSON.stringify(mistralRequest),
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

      let contentBuffer = '';
      const contentChunks: MistralContentChunk[] = [];
      const toolAssembler = new ToolCallAssembler();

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

        const chunk = event.value as MistralStreamChunk;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;
        addContent(contentChunks, choice?.delta?.content_chunks ?? delta);
        const finishReason = choice?.finish_reason;

        if (delta) {
          contentBuffer += delta;

          // Build content chunk with optional accumulated field
          const contentChunk: IRStreamChunk = {
            type: 'content',
            sequence: sequence++,
            delta,
            role: 'assistant',
          };

          // Add accumulated field if configured
          if (includeBoth) {
            (contentChunk as any).accumulated = contentBuffer;
          }

          yield contentChunk;
        }

        for (const toolChunk of toolAssembler.ingest(choice?.delta?.tool_calls, () => sequence++)) {
          yield toolChunk;
        }

        if (finishReason && !doneYielded) {
          doneYielded = true;
          const message: IRMessage = this.withThinking(
            buildStreamDoneMessage(contentBuffer, toolAssembler.calls),
            contentChunks,
            { ...mistralRequest, messages: plain }
          );
          yield {
            type: 'done',
            sequence: sequence++,
            finishReason: mapOpenAICompatFinishReason(finishReason),
            message,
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

  async healthCheck(): Promise<boolean> {
    try {
      const response = await safeFetch(`${this.baseURL}/models`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: { Authorization: `Bearer ${this.config.apiKey}` },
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
    return estimateListedCost('mistral', model, request);
  }

  /**
   * List available Mistral models.
   */
  async listModels(options?: ListModelsOptions): Promise<ListModelsResult> {
    try {
      if (this.config.models && !options?.forceRefresh) {
        return buildStaticResult(this.config.models, 'mistralai');
      }

      if (this.config.cacheModels !== false && !options?.forceRefresh) {
        const cached = this.modelCache.get(this.metadata.name);
        if (cached) {
          return applyModelFilter(cached, options?.filter);
        }
      }

      const response = await safeFetch(`${this.baseURL}/models`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          ...this.config.headers,
        },
        signal: AbortSignal.timeout(this.config.timeout || 30000),
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as { object: string; data: any[] };
      const models = data.data.map((model) => this.transformMistralModel(model));

      const result: ListModelsResult = {
        models,
        source: 'remote',
        fetchedAt: Date.now(),
        isComplete: true,
      };

      if (this.config.cacheModels !== false) {
        this.modelCache.set(this.metadata.name, result, this.config.modelsCacheTTL || 3600000);
      }

      return applyModelFilter(result, options?.filter);
    } catch {
      if (!options?.forceRefresh) {
        const cached = this.modelCache.get(this.metadata.name);
        if (cached) {
          return cached;
        }
      }

      const result: ListModelsResult = {
        models: [...DEFAULT_MISTRAL_MODELS],
        source: 'static',
        fetchedAt: Date.now(),
        isComplete: true,
      };
      return applyModelFilter(result, options?.filter);
    }
  }

  private transformMistralModel(model: any): AIModel {
    return {
      id: model.id,
      name: model.id,
      ownedBy: 'mistralai',
      capabilities: {
        maxTokens: 8192,
        contextWindow: 32000,
        supportsStreaming: true,
        supportsVision: false,
        supportsTools: true,
        supportsJSON: true,
      },
    };
  }

  invalidateModelCache(): MistralBackendAdapter {
    this.modelCache.invalidate(this.metadata.name);
    return this;
  }

  /**
   * Convert IR request to Mistral format.
   *
   * Public method for testing and debugging - see what will be sent to Mistral.
   */
  public fromIR(request: IRChatRequest): MistralRequest {
    return this.convert(request).body;
  }

  /** `answer` with the thinking in `content`. `request` has the messages without thinking. */
  private withThinking(answer: IRMessage, content: unknown, request: MistralRequest): IRMessage {
    return keepThinking(answer, content, {
      ...request,
      messages: [...request.messages, ...this.convertMessage(answer)],
    });
  }

  /** Mistral chat is text-only here: flatten content parts to a string. */
  private convertMessage(message: IRMessage): MistralMessage[] {
    return convertIRMessageToOpenAICompat(message, this.metadata.name).map((msg) => ({
      ...msg,
      content: msg.tool_calls && !msg.content?.length ? '' : openAICompatContentToText(msg.content),
    }));
  }

  private convert(request: IRChatRequest): Converted {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(mediaToNotes(request.messages), request.responseFormat),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const converted = messages.flatMap((source) =>
      this.convertMessage(source).map((message) => ({ source, message }))
    );
    const plain = converted.map(({ message }) => message);
    const model = modelOf(request, this.config, DEFAULT_MODEL);
    const toolFields = buildOpenAICompatToolFields(request);
    const { messages: whole, dropped } = restoreThinking(
      { model, tools: toolFields.tools, messages: plain },
      converted.map(({ source }) => source)
    );

    const own = request.parameters?.custom?.reasoning_effort;
    const asked = nativeFields(request, 'openai').reasoning_effort;
    const clientEffort = typeof own === 'string' ? undefined : effortFor(model, asked);
    const effort = typeof own === 'string' ? own : clientEffort;

    const body: MistralRequest = {
      model,
      messages: whole,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      stream: request.stream,
      random_seed: request.parameters?.seed,
      stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
      ...(effort !== undefined && { reasoning_effort: effort }),
      ...toolFields,
    };
    return {
      body,
      plain,
      warnings: [
        ...(dropped > 0 ? [thinkingLeftOut(dropped, this.metadata.name)] : []),
        ...(clientEffort !== undefined && clientEffort !== asked
          ? [
              createWarning(
                'parameter-normalized',
                `${model} does not take reasoning_effort '${String(asked)}'; '${clientEffort}' was sent`,
                {
                  severity: 'info',
                  field: 'reasoning_effort',
                  originalValue: asked,
                  transformedValue: clientEffort,
                  source: this.metadata.name,
                }
              ),
            ]
          : []),
      ],
      sendsClientEffort: clientEffort !== undefined,
    };
  }

  /**
   * Convert Mistral response to IR format.
   *
   * Public method for testing and debugging - parse Mistral responses manually.
   */
  public toIR(
    response: MistralResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    const choice = response.choices[0];
    if (!choice) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: 'No choices in Mistral response',
        provenance: { backend: this.metadata.name },
      });
    }

    const rawContent = openAICompatContentToText(choice.message.content);
    const content = originalRequest.responseFormat
      ? extractStructuredOutputJSON(rawContent)
      : rawContent;
    const message: IRMessage = buildOpenAICompatResponseMessage(
      'assistant',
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
          mistralResponseId: response.id,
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
}
