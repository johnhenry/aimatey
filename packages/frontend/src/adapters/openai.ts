/**
 * OpenAI Frontend Adapter
 *
 * Adapts OpenAI Chat Completions API format to Universal IR.
 * Since OpenAI format is similar to IR, this is mostly a pass-through adapter.
 *
 * @module
 */

import type { FrontendAdapter, AdapterMetadata } from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  MessageContent,
  ToolUseContent,
} from '@johnhenry/aimatey-types';
import type { StreamConversionOptions, IRUsage } from '@johnhenry/aimatey-types';
import { resolveModelName } from '@johnhenry/aimatey-types';
import { AdapterConversionError, ErrorCode } from '@johnhenry/aimatey-errors';
import { stopSequencesOf } from '../stop-sequences.js';
import {
  audioFormat,
  cachedTokens,
  urlToSource,
  convertStreamMode,
  requireResolvedContent,
  collectNativeFields,
  droppedFieldWarning,
  hasImageDetail,
} from '@johnhenry/aimatey-utils';

// ============================================================================
// OpenAI API Types
// ============================================================================

/**
 * OpenAI message content type supporting text and multimodal inputs.
 *
 * Can be either a simple string for text-only messages, or an array of content
 * blocks for multimodal messages that include images. The array form supports
 * mixing text and images in a single message.
 *
 * @see OpenAIMessage
 * @see https://platform.openai.com/docs/api-reference/chat/create#chat-create-messages
 *
 * @example
 * ```typescript
 * // Simple text
 * const textContent: OpenAIMessageContent = "Hello, world!";
 *
 * // Multimodal with image
 * const multimodalContent: OpenAIMessageContent = [
 *   { type: 'text', text: 'What is in this image?' },
 *   {
 *     type: 'image_url',
 *     image_url: {
 *       url: 'https://example.com/photo.jpg',
 *       detail: 'high'
 *     }
 *   }
 * ];
 * ```
 */
export type OpenAIMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }
      | { type: 'input_audio'; input_audio: { data: string; format: string } }
    >;

/**
 * OpenAI chat message structure.
 *
 * Represents a single message in a conversation with role-based content.
 * Supports text, multimodal content, and tool-related messages.
 *
 * @see OpenAIMessageContent
 * @see OpenAIRequest
 */
export interface OpenAIMessage {
  /** Message role: system (instructions), user (input), assistant (AI response), or tool (function results) */
  role: 'system' | 'user' | 'assistant' | 'tool';

  /**
   * Message content. In an answer it is the text, or `null` without one, for example when the
   * model only calls tools. It is an array of content blocks only when it has images or audio.
   */
  content: OpenAIMessageContent | null;

  /** Optional name for the message author (useful for multi-user or tool messages) */
  name?: string;

  /** Tool call ID when role is 'tool' - links tool results to the original tool call */
  tool_call_id?: string;

  /** Tool calls requested by the assistant (role 'assistant' only) */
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
 * A message of a request. Its content can be `null` or missing, as in an assistant message
 * that only calls tools: OpenAI answers with `null`, and clients send that message back.
 *
 * @see OpenAIMessage
 */
export type OpenAIRequestMessage = Omit<OpenAIMessage, 'content' | 'role'> & {
  /** `developer` is the newer name of `system`. */
  role: OpenAIMessage['role'] | 'developer';
  content?: OpenAIMessageContent | null;
};

/**
 * OpenAI Chat Completions API request structure.
 *
 * Defines all parameters for making a chat completion request to OpenAI's API.
 * This matches the official OpenAI API specification and is compatible with
 * OpenAI-compatible endpoints (Azure OpenAI, local models, etc.).
 *
 * @see OpenAIMessage
 * @see OpenAIResponse
 * @see https://platform.openai.com/docs/api-reference/chat/create
 *
 * @example
 * ```typescript
 * const request: OpenAIRequest = {
 *   model: 'gpt-6.2-sol',
 *   messages: [
 *     { role: 'system', content: 'You are a helpful assistant.' },
 *     { role: 'user', content: 'Hello!' }
 *   ],
 *   temperature: 0.7,
 *   max_tokens: 150
 * };
 * ```
 */
export interface OpenAIRequest {
  /** Model ID (e.g., 'gpt-6.2-sol', 'gpt-6-luna') */
  model: string;

  /** Array of conversation messages */
  messages: OpenAIRequestMessage[];

  /** Sampling temperature 0-2. Higher = more random. Default 1 */
  temperature?: number;

  /** Maximum tokens to generate in the response */
  max_tokens?: number;

  /** The newer name of `max_tokens`, which comes first when both are there */
  max_completion_tokens?: number;

  /** Nucleus sampling parameter 0-1. Alternative to temperature */
  top_p?: number;

  /** Top-K sampling limit. Not part of OpenAI's API; accepted by many compatible servers */
  top_k?: number;

  /** Penalty for token frequency -2 to 2. Reduces repetition */
  frequency_penalty?: number;

  /** Penalty for token presence -2 to 2. Encourages new topics */
  presence_penalty?: number;

  /** Stop sequence(s) - generation stops when encountered */
  stop?: string | string[];

  /** Enable streaming responses via Server-Sent Events */
  stream?: boolean;

  /** Unique user identifier for abuse monitoring */
  user?: string;

  /** Deterministic sampling seed for reproducible outputs */
  seed?: number;

  /** Tools (functions) the model may call */
  tools?: Array<{
    type: 'function';
    function: {
      name: string;
      description?: string;
      parameters?: Record<string, unknown>;
      /** Whether calls follow the schema exactly. Only the OpenAI backend sends it. */
      strict?: boolean | null;
    };
  }>;

  /** Controls which (if any) tool the model must call */
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };

  /** Whether the model may call several tools at once. Only the OpenAI backend sends it. */
  parallel_tool_calls?: boolean;

  /** How long the model thinks, for example `low`. Only the OpenAI backend sends it. */
  reasoning_effort?: string | null;

  /** How long the answer is, for example `low`. Only the OpenAI backend sends it. */
  verbosity?: string | null;

  /** Whether OpenAI keeps the answer. Only the OpenAI backend sends it. */
  store?: boolean | null;

  /** Labels for a stored answer. Only the OpenAI backend sends them. */
  metadata?: Record<string, string> | null;

  /** How the request is processed, for example `flex`. Only the OpenAI backend sends it. */
  service_tier?: string | null;

  /** Constrains the output format: plain text, any JSON object, or a JSON Schema */
  response_format?:
    | { type: 'text' }
    | { type: 'json_object' }
    | {
        type: 'json_schema';
        json_schema: { name?: string; schema?: Record<string, unknown>; strict?: boolean | null };
      };
}

/**
 * OpenAI Chat Completions API response structure.
 *
 * Contains the complete response from OpenAI's API including the generated
 * message, finish reason, and token usage statistics.
 *
 * @see OpenAIRequest
 * @see OpenAIMessage
 * @see https://platform.openai.com/docs/api-reference/chat/object
 *
 * @example
 * ```typescript
 * const response: OpenAIResponse = {
 *   id: 'chatcmpl-123',
 *   object: 'chat.completion',
 *   created: 1677652288,
 *   model: 'gpt-6.2-sol',
 *   choices: [{
 *     index: 0,
 *     message: {
 *       role: 'assistant',
 *       content: 'Hello! How can I help you today?'
 *     },
 *     finish_reason: 'stop'
 *   }],
 *   usage: {
 *     prompt_tokens: 9,
 *     completion_tokens: 12,
 *     total_tokens: 21
 *   }
 * };
 * ```
 */
export interface OpenAIResponse {
  /** Unique identifier for this completion */
  id: string;

  /** Object type - always 'chat.completion' for non-streaming */
  object: 'chat.completion';

  /** Unix timestamp when the response was created */
  created: number;

  /** Model used for generating the response */
  model: string;

  /** Array of completion choices (usually just one) */
  choices: Array<{
    /** Choice index in the array */
    index: number;

    /** Generated message from the assistant */
    message: OpenAIMessage;

    /** Reason why generation stopped: 'stop' (natural), 'length' (max tokens), 'tool_calls', 'content_filter', or null */
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
  }>;

  /** Token usage statistics for billing and monitoring */
  usage?: {
    /** Number of tokens in the prompt */
    prompt_tokens: number;

    /** Number of tokens in the completion */
    completion_tokens: number;

    /** Total tokens used (prompt + completion) */
    total_tokens: number;

    /** Parts of `prompt_tokens`, if the provider named them */
    prompt_tokens_details?: OpenAIPromptTokensDetails;
  };
}

/**
 * OpenAI streaming response chunk structure.
 *
 * Represents a single chunk in a Server-Sent Events (SSE) stream. Each chunk
 * contains incremental content (delta) that should be appended to build the
 * complete message. The stream ends when finish_reason is non-null.
 *
 * @see OpenAIRequest
 * @see OpenAIResponse
 * @see https://platform.openai.com/docs/api-reference/chat/streaming
 *
 * @example
 * ```typescript
 * // Content chunk during streaming
 * const chunk: OpenAIStreamChunk = {
 *   id: 'chatcmpl-123',
 *   object: 'chat.completion.chunk',
 *   created: 1677652288,
 *   model: 'gpt-6.2-sol',
 *   choices: [{
 *     index: 0,
 *     delta: { content: 'Hello' },
 *     finish_reason: null
 *   }]
 * };
 *
 * // Final chunk signaling completion
 * const finalChunk: OpenAIStreamChunk = {
 *   ...chunk,
 *   choices: [{
 *     index: 0,
 *     delta: {},
 *     finish_reason: 'stop'
 *   }]
 * };
 * ```
 */
export interface OpenAIStreamChunk {
  /** Unique identifier for this stream */
  id: string;

  /** Object type - always 'chat.completion.chunk' for streaming */
  object: 'chat.completion.chunk';

  /** Unix timestamp when the chunk was created */
  created: number;

  /** Model generating the stream */
  model: string;

  /** Array of delta choices (usually just one) */
  choices: Array<{
    /** Choice index in the array */
    index: number;

    /** Incremental content delta - append to previous content */
    delta: {
      /** Role (only in first chunk, usually 'assistant') */
      role?: 'assistant';

      /** Incremental text content to append */
      content?: string;

      /** Incremental tool-call deltas (id/name on first chunk per index) */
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

    /** Non-null when stream is complete. Indicates why generation stopped */
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
  }>;

  /**
   * Token usage, on the chunk that carries `finish_reason` when the backend
   * reported it (what `stream_options: { include_usage: true }` asks for).
   */
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    prompt_tokens_details?: OpenAIPromptTokensDetails;
  };
}

/** The part of the prompt that the provider read from its cache, and that it wrote to it. */
export interface OpenAIPromptTokensDetails {
  cached_tokens?: number;
  cache_write_tokens?: number;
}

function promptDetails(usage: Partial<IRUsage>): {
  prompt_tokens_details?: OpenAIPromptTokensDetails;
} {
  const { read, written } = cachedTokens(usage);
  return read === undefined && written === undefined
    ? {}
    : {
        prompt_tokens_details: {
          cached_tokens: read ?? 0,
          ...(written !== undefined && { cache_write_tokens: written }),
        },
      };
}

/**
 * An in-stream error, framed as OpenAI and OpenAI-compatible servers send it
 * (`data: {"error": {...}}`). The official SDKs throw an `APIError` when a
 * stream frame carries `error`, so a failed stream fails loudly instead of
 * ending as if it had finished.
 */
export interface OpenAIStreamError {
  error: {
    /** Human-readable error message */
    message: string;
    /** Error type, e.g. 'api_error', 'server_error', 'rate_limit_error' */
    type: string;
    /** Parameter the error relates to (always null here) */
    param: string | null;
    /** Error code (the IR error code when there is no upstream one) */
    code: string | null;
  };
}

/** Anything the OpenAI frontend's stream yields: a completion chunk or an error frame. */
export type OpenAIStreamEvent = OpenAIStreamChunk | OpenAIStreamError;

/** True when a value yielded by `OpenAIFrontendAdapter.fromIRStream` is an error frame. */
export function isOpenAIStreamError(event: unknown): event is OpenAIStreamError {
  return (
    typeof event === 'object' &&
    event !== null &&
    'error' in event &&
    typeof event.error === 'object' &&
    event.error !== null
  );
}

// ============================================================================
// OpenAI Frontend Adapter
// ============================================================================

/** The fields that go into the IR. */
const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  'model',
  'messages',
  'temperature',
  'max_tokens',
  'max_completion_tokens',
  'top_p',
  'top_k',
  'frequency_penalty',
  'presence_penalty',
  'stop',
  'stream',
  // The usage is always asked for
  'stream_options',
  'user',
  'seed',
  'tools',
  'tool_choice',
  'response_format',
]);

/**
 * Fields that only the OpenAI backend sends. Not those that change the answer in a way that the
 * IR has no place for, such as `n` and `logprobs`.
 */
const NATIVE_FIELDS: ReadonlySet<string> = new Set([
  'metadata',
  'parallel_tool_calls',
  'prompt_cache_key',
  'prompt_cache_retention',
  'reasoning_effort',
  'safety_identifier',
  'service_tier',
  'store',
  'verbosity',
]);

/**
 * Frontend adapter for OpenAI Chat Completions API.
 */
export class OpenAIFrontendAdapter implements FrontendAdapter<
  OpenAIRequest,
  OpenAIResponse,
  OpenAIStreamEvent
> {
  readonly metadata: AdapterMetadata = {
    name: 'openai-frontend',
    version: '1.0.0',
    provider: 'OpenAI',
    capabilities: {
      streaming: true,
      multiModal: true,
      tools: true,
      maxContextTokens: 128000,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: true,
      supportsTemperature: true,
      supportsTopP: true,
      supportsTopK: false,
      supportsSeed: true,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      maxStopSequences: 4,
    },
  };

  /**
   * Convert OpenAI Chat Completions API request to Universal IR format.
   *
   * This method transforms an OpenAI-formatted request into the standardized
   * Intermediate Representation (IR) format used across all AI Matey adapters.
   * Since OpenAI's format is similar to IR, this is largely a pass-through
   * with field name mapping.
   *
   * @param request - OpenAI Chat Completions API request
   * @returns Promise resolving to IR chat request
   * @throws {AdapterConversionError} If conversion fails
   *
   * @example
   * ```typescript
   * const adapter = new OpenAIFrontendAdapter();
   * const irRequest = await adapter.toIR({
   *   model: 'gpt-6.2-sol',
   *   messages: [{ role: 'user', content: 'Hello!' }],
   *   temperature: 0.7
   * });
   * ```
   */
  toIR(request: OpenAIRequest): Promise<IRChatRequest> {
    try {
      // Convert messages
      const messages: IRMessage[] = request.messages.map((msg) => this.convertMessageToIR(msg));

      const { kept, dropped } = collectNativeFields(request, KNOWN_FIELDS, NATIVE_FIELDS);
      dropped.push(
        ...(request.tools ?? []).flatMap((tool) =>
          tool.function?.strict ? [`tools.${tool.function.name}.strict`] : []
        ),
        ...(hasImageDetail(messages) ? ['image_url.detail'] : [])
      );

      // Build IR request
      const irRequest: IRChatRequest = {
        messages,
        parameters: {
          model: request.model,
          temperature: request.temperature,
          maxTokens: request.max_completion_tokens ?? request.max_tokens,
          topP: request.top_p,
          topK: request.top_k,
          frequencyPenalty: request.frequency_penalty,
          presencePenalty: request.presence_penalty,
          stopSequences: stopSequencesOf(request.stop, 'stop'),
          seed: request.seed,
          user: request.user,
          ...(Object.keys(kept).length > 0 && { custom: { openai: kept } }),
        },
        tools: request.tools?.map((tool, index) => {
          if (!tool.function) {
            throw new TypeError(
              `tools[${index}]: tools of the type "${String(tool.type)}" are not supported, only "function"`
            );
          }
          return {
            name: tool.function.name,
            description: tool.function.description ?? '',
            parameters: tool.function.parameters ?? {
              type: 'object',
              properties: {},
            },
            ...(tool.function.strict && { metadata: { openai: { strict: true } } }),
          };
        }),
        toolChoice:
          request.tool_choice === undefined
            ? undefined
            : typeof request.tool_choice === 'string'
              ? request.tool_choice
              : { name: request.tool_choice.function.name },
        responseFormat: this.convertResponseFormatToIR(request.response_format),
        stream: request.stream ?? false,
        metadata: {
          requestId: crypto.randomUUID(),
          timestamp: Date.now(),
          provenance: {
            frontend: this.metadata.name,
          },
          ...(dropped.length > 0 && {
            warnings: dropped.map((field) => droppedFieldWarning(field, this.metadata.name)),
          }),
        },
      };

      return Promise.resolve(irRequest);
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert OpenAI request to IR: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          frontend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Map `response_format` onto the IR. `json_object` becomes a schema that
   * only requires an object; `text` (and no format) leaves it unset.
   */
  private convertResponseFormatToIR(
    format: OpenAIRequest['response_format']
  ): IRChatRequest['responseFormat'] {
    if (format?.type === 'json_schema') {
      return {
        type: 'json_schema',
        schema: format.json_schema.schema ?? { type: 'object' },
        ...(format.json_schema.strict ? { strict: true } : {}),
      };
    }
    if (format?.type === 'json_object') {
      return { type: 'json_schema', schema: { type: 'object' } };
    }
    return undefined;
  }

  /**
   * Convert Universal IR response back to OpenAI Chat Completions API format.
   *
   * This method transforms the standardized IR response into the format
   * expected by OpenAI's Chat Completions API. It handles message conversion,
   * finish reason mapping, and usage statistics formatting.
   *
   * @param response - Universal IR chat response
   * @returns Promise resolving to OpenAI Chat Completions response
   * @throws {AdapterConversionError} If conversion fails
   *
   * @example
   * ```typescript
   * const adapter = new OpenAIFrontendAdapter();
   * const openaiResponse = await adapter.fromIR(irResponse);
   * console.log(openaiResponse.choices[0].message.content);
   * ```
   */
  fromIR(response: IRChatResponse): Promise<OpenAIResponse> {
    try {
      // Convert message
      const message = this.convertMessageFromIR(response.message);

      // Map finish reason
      const finishReason = this.mapFinishReason(response.finishReason);

      // Build OpenAI response
      const openaiResponse: OpenAIResponse = {
        id: response.metadata.requestId,
        object: 'chat.completion',
        created: Math.floor(response.metadata.timestamp / 1000),
        // The model that answered, not the adapter that ran it. Before #113 this emitted
        // `provenance.backend`, so an HTTP client of an aimatey server was handed
        // `"model": "openai-backend"` in an otherwise OpenAI-shaped payload.
        model:
          resolveModelName(response.metadata.provenance) ??
          response.metadata.provenance?.backend ??
          'unknown',
        choices: [
          {
            index: 0,
            message,
            finish_reason: finishReason,
          },
        ],
        usage: response.usage
          ? {
              prompt_tokens: response.usage.promptTokens,
              completion_tokens: response.usage.completionTokens,
              total_tokens: response.usage.totalTokens,
              ...promptDetails(response.usage),
            }
          : undefined,
      };

      return Promise.resolve(openaiResponse);
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert IR response to OpenAI format: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          frontend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert Universal IR stream to OpenAI Server-Sent Events (SSE) format.
   *
   * This async generator method transforms a stream of IR chunks into
   * OpenAI-formatted streaming chunks. It handles stream mode conversion
   * (delta/full/text), tracks message metadata, and emits properly
   * formatted SSE events compatible with OpenAI's streaming API.
   *
   * @param stream - Universal IR chat stream
   * @param options - Optional stream conversion options (stream mode, etc.)
   * @yields OpenAI-formatted streaming chunks; when the IR stream fails (an IR
   *   `error` chunk, or the stream throws), a final {@link OpenAIStreamError}
   *   frame (`{ error: { message, type, param, code } }`) and then the end
   *
   * @example
   * ```typescript
   * const adapter = new OpenAIFrontendAdapter();
   * for await (const chunk of adapter.fromIRStream(irStream)) {
   *   if (isOpenAIStreamError(chunk)) throw new Error(chunk.error.message);
   *   console.log(chunk.choices[0].delta.content);
   * }
   * ```
   */
  async *fromIRStream(
    stream: IRChatStream,
    options?: StreamConversionOptions
  ): AsyncGenerator<OpenAIStreamEvent, void, undefined> {
    try {
      // Apply stream mode conversion if options provided
      const processedStream = options ? convertStreamMode(stream, options) : stream;

      let messageId = '';
      let model = '';
      let created = Math.floor(Date.now() / 1000);

      // Tool-call ids already announced (id/name are only emitted once per call)
      const announcedToolCalls = new Map<string, number>();

      // OpenAI's first delta carries `role: 'assistant'`; the SDKs' stream
      // helpers refuse a choice whose role was never sent.
      let roleSent = false;
      let streamUsage: Partial<IRUsage> | undefined;
      const role = (): { role?: 'assistant' } => {
        if (roleSent) {
          return {};
        }
        roleSent = true;
        return { role: 'assistant' };
      };

      for await (const chunk of processedStream) {
        switch (chunk.type) {
          case 'start':
            // Extract metadata
            messageId = chunk.metadata.requestId;
            model =
              resolveModelName(chunk.metadata.provenance) ??
              chunk.metadata.provenance?.backend ??
              'unknown';
            if (Number.isFinite(chunk.metadata.timestamp)) {
              created = Math.floor(chunk.metadata.timestamp / 1000);
            }
            break;

          case 'tool_use': {
            const isFirst = !announcedToolCalls.has(chunk.id);
            const index = isFirst
              ? (chunk.index ?? announcedToolCalls.size)
              : (announcedToolCalls.get(chunk.id) as number);
            if (isFirst) {
              announcedToolCalls.set(chunk.id, index);
            }

            yield {
              id: messageId,
              object: 'chat.completion.chunk',
              created,
              model,
              choices: [
                {
                  index: 0,
                  delta: {
                    ...role(),
                    tool_calls: [
                      {
                        index,
                        ...(isFirst
                          ? {
                              id: chunk.id,
                              type: 'function' as const,
                              function: {
                                name: chunk.name,
                                arguments: chunk.inputDelta ?? '',
                              },
                            }
                          : {
                              function: { arguments: chunk.inputDelta ?? '' },
                            }),
                      },
                    ],
                  },
                  finish_reason: null,
                },
              ],
            };
            break;
          }

          case 'content':
            // Emit content delta
            yield {
              id: messageId,
              object: 'chat.completion.chunk',
              created,
              model,
              choices: [
                {
                  index: 0,
                  delta: {
                    ...role(),
                    content: chunk.delta,
                  },
                  finish_reason: null,
                },
              ],
            };
            break;

          case 'metadata':
            if (chunk.usage) {
              streamUsage = { ...streamUsage, ...chunk.usage };
            }
            break;

          case 'done': {
            // Emit finish chunk
            const finishReason = this.mapFinishReason(chunk.finishReason);
            const usage = chunk.usage ?? streamUsage;
            yield {
              id: messageId,
              object: 'chat.completion.chunk',
              created,
              model,
              choices: [
                {
                  index: 0,
                  delta: role(),
                  finish_reason: finishReason,
                },
              ],
              ...(usage?.promptTokens !== undefined && usage.completionTokens !== undefined
                ? {
                    usage: {
                      prompt_tokens: usage.promptTokens,
                      completion_tokens: usage.completionTokens,
                      total_tokens:
                        usage.totalTokens ?? usage.promptTokens + usage.completionTokens,
                      ...promptDetails(usage),
                    },
                  }
                : {}),
            };
            break;
          }
          case 'error': {
            // Surface the failure as OpenAI-compatible servers do: a final
            // `{ error }` frame (which the OpenAI SDKs raise), then end.
            const details = chunk.error.details;
            yield this.streamError(
              chunk.error.message,
              typeof details?.type === 'string' ? details.type : 'api_error',
              typeof details?.code === 'string' ? details.code : chunk.error.code
            );
            return;
          }
        }
      }
    } catch (error) {
      // A stream that throws must not end as if it had finished.
      yield this.streamError(
        error instanceof Error ? error.message : String(error),
        'api_error',
        'stream_error'
      );
    }
  }

  private streamError(message: string, type: string, code: string | null): OpenAIStreamError {
    return { error: { message, type, param: null, code } };
  }

  // ==========================================================================
  // Private Helper Methods
  // ==========================================================================

  /**
   * Convert OpenAI message to IR message.
   */
  private convertMessageToIR(request: OpenAIRequestMessage): IRMessage {
    const message = { ...request, content: request.content ?? '' };

    // Tool result message (role 'tool') becomes a tool_result content block
    if (message.role === 'tool' && message.tool_call_id) {
      return {
        role: 'tool',
        content: [
          {
            type: 'tool_result',
            toolUseId: message.tool_call_id,
            content:
              typeof message.content === 'string'
                ? message.content
                : message.content
                    .map((block) => (block.type === 'text' ? block.text : ''))
                    .join(''),
          },
        ],
        name: message.name,
      };
    }

    // Convert content
    let content: string | MessageContent[];

    if (typeof message.content === 'string') {
      content = message.content;
    } else {
      content = message.content.map((block) => {
        if (block.type === 'text') {
          return { type: 'text', text: block.text };
        } else if (block.type === 'input_audio') {
          // Derive mediaType from format (e.g., 'mp3' -> 'audio/mp3', 'wav' -> 'audio/wav')
          const format = block.input_audio.format || 'mp3';
          return {
            type: 'audio',
            source: {
              type: 'base64',
              mediaType: `audio/${format}`,
              data: block.input_audio.data,
            },
          };
        }
        // Parts that our type does not have
        const other = block as unknown as {
          type?: unknown;
          refusal?: unknown;
          file?: { file_data?: unknown; filename?: unknown };
        };
        if (other.type === 'refusal') {
          return { type: 'text', text: typeof other.refusal === 'string' ? other.refusal : '' };
        }
        if (other.type === 'file') {
          return this.convertFileToIR(other.file);
        }
        if (other.type !== 'image_url') {
          throw new TypeError(
            `content parts of the type "${String(other.type)}" are not supported`
          );
        } else {
          // Some clients send the URL without the object around it
          const image = block.image_url as { url: string; detail?: string } | string | undefined;
          const detail = typeof image === 'string' ? undefined : image?.detail;
          return {
            type: 'image',
            source: urlToSource(
              typeof image === 'string' ? image : (image?.url as string),
              'image_url.url'
            ),
            ...(detail && detail !== 'auto' && { providerMetadata: { openai: { detail } } }),
          };
        }
      });
    }

    // Assistant tool calls become tool_use content blocks
    if (message.tool_calls && message.tool_calls.length > 0) {
      const blocks: MessageContent[] =
        typeof content === 'string' ? (content ? [{ type: 'text', text: content }] : []) : content;

      content = [
        ...blocks,
        ...message.tool_calls.map(
          (call): MessageContent => ({
            type: 'tool_use',
            id: call.id,
            name: call.function.name,
            input: this.parseToolArguments(call.function.arguments),
          })
        ),
      ];
    }

    return {
      role: message.role === 'developer' ? 'system' : message.role,
      content,
      name: message.name,
    };
  }

  /** The `file` part of a message. A file that OpenAI stores cannot go to another provider. */
  private convertFileToIR(file?: { file_data?: unknown; filename?: unknown }): MessageContent {
    const source = typeof file?.file_data === 'string' ? urlToSource(file.file_data) : undefined;
    if (source?.type !== 'base64') {
      throw new TypeError(
        'a content part of the type "file" needs `file_data`, a data: URL in base64; `file_id` is not supported'
      );
    }
    return {
      type: 'document',
      source,
      ...(typeof file?.filename === 'string' && { filename: file.filename }),
    };
  }

  /**
   * Parse tool-call arguments defensively (malformed JSON degrades to {}).
   */
  private parseToolArguments(args: string): Record<string, unknown> {
    try {
      const parsed: unknown = JSON.parse(args);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }

  /**
   * Convert IR message to OpenAI message.
   */
  private convertMessageFromIR(message: IRMessage): OpenAIMessage {
    if (typeof message.content === 'string') {
      return {
        role: message.role,
        content: message.content,
        name: message.name,
      };
    }

    // Separate tool calls from displayable content
    const toolUses = message.content.filter((block) => block.type === 'tool_use');
    // The format has no place for thinking, which a custom backend may give as a block
    const otherBlocks = message.content.filter(
      ({ type }: { type: string }) => !['tool_use', 'thinking', 'reasoning'].includes(type)
    ) as Exclude<MessageContent, ToolUseContent>[];

    const parts: Exclude<OpenAIMessageContent, string> = otherBlocks.map((rawBlock) => {
      const block = requireResolvedContent(rawBlock, 'openai-frontend');
      switch (block.type) {
        case 'text':
          return { type: 'text' as const, text: block.text };

        case 'image':
          if (block.source.type === 'url') {
            return {
              type: 'image_url' as const,
              image_url: { url: block.source.url },
            };
          } else {
            // Convert base64 to data URL
            const dataUrl = `data:${block.source.mediaType};base64,${block.source.data}`;
            return {
              type: 'image_url' as const,
              image_url: { url: dataUrl },
            };
          }

        case 'audio':
          if (block.source.type === 'base64') {
            return {
              type: 'input_audio' as const,
              input_audio: {
                data: block.source.data,
                format:
                  audioFormat(block.source.mediaType) ||
                  block.source.mediaType.split('/')[1] ||
                  'mp3',
              },
            };
          } else {
            // OpenAI has no audio-URL input; fall back to text
            return { type: 'text' as const, text: `[Audio: ${block.source.url}]` };
          }

        case 'document':
          // OpenAI has no document upload in chat; fall back to text
          if (block.source.type === 'url') {
            return {
              type: 'text' as const,
              text: `[Document: ${block.filename || block.source.url}]`,
            };
          } else {
            return {
              type: 'text' as const,
              text: `[Document: ${block.filename || 'attachment'} (${block.source.mediaType})]`,
            };
          }

        case 'video':
          // OpenAI has no video upload in chat; fall back to text
          if (block.source.type === 'url') {
            return { type: 'text' as const, text: `[Video: ${block.source.url}]` };
          } else {
            return {
              type: 'text' as const,
              text: `[Video: attachment (${block.source.mediaType})]`,
            };
          }

        default:
          // Fallback to text
          return { type: 'text' as const, text: JSON.stringify(block) };
      }
    });

    // An answer of OpenAI's API has its text as a string, and `null` without one
    const content = parts.every((part) => part.type === 'text')
      ? parts.length > 0
        ? parts.map((part) => part.text).join('')
        : null
      : parts;

    return {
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
    };
  }

  /**
   * Map IR finish reason to OpenAI finish reason.
   */
  private mapFinishReason(
    finishReason: string
  ): 'stop' | 'length' | 'tool_calls' | 'content_filter' | null {
    switch (finishReason) {
      case 'stop':
        return 'stop';
      case 'length':
        return 'length';
      case 'tool_calls':
        return 'tool_calls';
      case 'content_filter':
        return 'content_filter';
      default:
        return null;
    }
  }
}
