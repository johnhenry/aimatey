/**
 * Anthropic Frontend Adapter
 *
 * Adapts Anthropic Messages API format to Universal IR.
 * Handles Anthropic's separate system parameter and content block structure.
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
  ToolResultContent,
} from '@johnhenry/aimatey-types';
import type { IRUsage, StreamConversionOptions } from '@johnhenry/aimatey-types';
import { resolveModelName } from '@johnhenry/aimatey-types';
import { AdapterConversionError, ErrorCode } from '@johnhenry/aimatey-errors';
import { stopSequencesOf } from '../stop-sequences.js';
import {
  urlToSource,
  withAnthropicCacheControl,
  type AnthropicCacheControl,
  type AnthropicCitation,
  anthropicCitationsFromIR,
  anthropicCitationsToIR,
  foreignAnthropicBlockToIR,
  convertStreamMode,
  requireResolvedContent,
  restoreAnthropicThinking,
  stringifyWithoutFiles,
  takeAnthropicThinking,
  collectNativeFields,
  createWarning,
  droppedFieldWarning,
  anthropicToolField,
  anthropicToolSettings,
  answerDetailsOf,
  isAnthropicClientTool,
  isAnthropicServerTool,
  callDetailsFromIR,
  callDetailsToIR,
  toolsetFromIR,
  toolsetToIR,
  type AnthropicClientTool,
  type AnthropicServerToolBlock,
} from '@johnhenry/aimatey-utils';

// ============================================================================
// Anthropic API Types
// ============================================================================

/**
 * Anthropic content block type supporting text, images, and tool usage.
 *
 * Claude uses a structured content block format where each piece of content
 * is represented as an object with a discriminated `type` field. This enables
 * multimodal messages mixing text, images, and tool interactions.
 *
 * @see AnthropicMessage
 * @see https://docs.anthropic.com/en/api/messages
 *
 * @example
 * ```typescript
 * // Text block
 * const text: AnthropicContentBlock = {
 *   type: 'text',
 *   text: 'Hello, Claude!'
 * };
 *
 * // Image from URL
 * const imageUrl: AnthropicContentBlock = {
 *   type: 'image',
 *   source: {
 *     type: 'url',
 *     url: 'https://example.com/photo.jpg'
 *   }
 * };
 *
 * // Base64 image
 * const imageB64: AnthropicContentBlock = {
 *   type: 'image',
 *   source: {
 *     type: 'base64',
 *     media_type: 'image/jpeg',
 *     data: '/9j/4AAQSkZJRg...'
 *   }
 * };
 *
 * // Tool use request
 * const toolUse: AnthropicContentBlock = {
 *   type: 'tool_use',
 *   id: 'toolu_123',
 *   name: 'get_weather',
 *   input: { location: 'San Francisco' }
 * };
 * ```
 */
export type AnthropicContentBlock = (
  | { type: 'text'; text: string; citations?: readonly AnthropicCitation[] | null }
  | {
      type: 'image';
      source: { type: 'url'; url: string } | { type: 'base64'; media_type: string; data: string };
    }
  | {
      type: 'document';
      source: { type: 'url'; url: string } | { type: 'base64'; media_type: string; data: string };
      title?: string | null;
      /** @deprecated The API has `title`. */
      filename?: string;
      context?: string | null;
      citations?: { enabled?: boolean } | null;
    }
  | {
      type: 'tool_use';
      id: string;
      name: string;
      input: Record<string, unknown>;
      /** For a tool of a toolset, such as `computer`. Its result has the same. */
      toolset_name?: string;
      /** Who called it, when that can also be code that Anthropic runs */
      caller?: { type: string; tool_id?: string };
    }
  | {
      type: 'tool_result';
      tool_use_id: string;
      content?: string | AnthropicContentBlock[];
      is_error?: boolean;
      toolset_name?: string;
    }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string }
  // A call of a tool that Anthropic runs, such as web search, and its result
  | AnthropicServerToolBlock
) & {
  /** The prompt is cached up to here. Not for thinking. */
  cache_control?: AnthropicCacheControl;
};

/**
 * Anthropic message structure in a conversation.
 *
 * Claude messages support only 'user' and 'assistant' roles. System messages
 * are handled separately via the `system` parameter at the request level.
 * Content can be a simple string or an array of structured blocks.
 *
 * @see AnthropicContentBlock
 * @see AnthropicRequest
 */
export interface AnthropicMessage {
  /** Message role - only 'user' or 'assistant' (system is separate) */
  role: 'user' | 'assistant';

  /** Message content - simple string or array of content blocks for multimodal */
  content: string | AnthropicContentBlock[];
}

/**
 * Anthropic Messages API request structure.
 *
 * Defines all parameters for making a request to Claude via Anthropic's Messages API.
 * Key differences from OpenAI: system message is a separate parameter (not in messages),
 * max_tokens is required, and supports top_k sampling parameter.
 *
 * @see AnthropicMessage
 * @see AnthropicResponse
 * @see https://docs.anthropic.com/en/api/messages
 *
 * @example
 * ```typescript
 * const request: AnthropicRequest = {
 *   model: 'claude-3-5-sonnet-20241022',
 *   max_tokens: 1024,
 *   messages: [
 *     { role: 'user', content: 'Hello, Claude!' }
 *   ],
 *   system: 'You are a helpful assistant.',
 *   temperature: 0.7
 * };
 * ```
 */
export interface AnthropicRequest {
  /** Model ID (e.g., 'claude-3-5-sonnet-20241022', 'claude-3-opus-20240229') */
  model: string;

  /** Array of conversation messages (user and assistant only) */
  messages: AnthropicMessage[];

  /** System prompt/instructions (separate from messages array) */
  system?: string | Array<{ type: 'text'; text: string; cache_control?: AnthropicCacheControl }>;

  /** Automatic prompt caching. Only the Anthropic backend reads it. */
  cache_control?: AnthropicCacheControl;

  /** Maximum tokens to generate - REQUIRED by Anthropic API */
  max_tokens: number;

  /** Sampling temperature 0-1. Higher = more random. Default 1 */
  temperature?: number;

  /** Nucleus sampling parameter 0-1. Alternative to temperature */
  top_p?: number;

  /** Top-K sampling parameter. Only sample from top K tokens */
  top_k?: number;

  /** Stop sequences - generation stops when encountered */
  stop_sequences?: string[];

  /** Enable streaming responses via Server-Sent Events */
  stream?: boolean;

  /** How Claude thinks, for example `{ type: 'adaptive' }`. Only the Anthropic backend reads it. */
  thinking?: { type: string; [field: string]: unknown };

  /** Optional metadata for tracking and abuse prevention */
  metadata?: {
    /** User identifier for abuse monitoring */
    user_id?: string;
  };

  /** Tools Claude may use */
  tools?: Array<
    | AnthropicClientTool
    | {
        name: string;
        description?: string;
        input_schema: Record<string, unknown>;
        cache_control?: AnthropicCacheControl;
        /** Whether calls follow the schema exactly. Only the Anthropic backend sends it. */
        strict?: boolean;
        /** With tool search, whether Claude sees the tool only once it is found. As for `strict`. */
        defer_loading?: boolean;
        /** With code execution, who can call the tool. As for `strict`. */
        allowed_callers?: string[];
        /** `custom`, if any */
        type?: string;
      }
  >;

  /** Controls how Claude uses tools */
  tool_choice?:
    | { type: 'auto'; disable_parallel_tool_use?: boolean }
    | { type: 'any'; disable_parallel_tool_use?: boolean }
    | { type: 'none' }
    | { type: 'tool'; name: string; disable_parallel_tool_use?: boolean };

  /** A schema for the answer, and settings such as `effort` that only the Anthropic backend sends */
  output_config?: {
    format?: { type: 'json_schema'; schema: Record<string, unknown> } | null;
    [field: string]: unknown;
  };

  /** Whether priority capacity may be used. Only the Anthropic backend sends it. */
  service_tier?: string;

  /** Where code runs, from an earlier answer. Only the Anthropic backend sends it. */
  container?: string | { id?: string | null; [field: string]: unknown } | null;
}

/**
 * Anthropic Messages API response structure.
 *
 * Contains the complete response from Claude including the generated content,
 * stop reason, and token usage. Content is always returned as an array of
 * structured blocks, even for simple text responses.
 *
 * @see AnthropicRequest
 * @see AnthropicContentBlock
 * @see https://docs.anthropic.com/en/api/messages
 *
 * @example
 * ```typescript
 * const response: AnthropicResponse = {
 *   id: 'msg_123',
 *   type: 'message',
 *   role: 'assistant',
 *   content: [
 *     { type: 'text', text: 'Hello! How can I help you today?' }
 *   ],
 *   model: 'claude-3-5-sonnet-20241022',
 *   stop_reason: 'end_turn',
 *   usage: {
 *     input_tokens: 12,
 *     output_tokens: 8
 *   }
 * };
 * ```
 */
export interface AnthropicResponse {
  /** Unique identifier for this message */
  id: string;

  /** Object type - always 'message' for Messages API */
  type: 'message';

  /** Role of the responder - always 'assistant' */
  role: 'assistant';

  /** Array of content blocks (even for simple text responses) */
  content: AnthropicContentBlock[];

  /** Model that generated the response */
  model: string;

  /**
   * Reason generation stopped: 'end_turn' (natural), 'max_tokens', 'stop_sequence', 'tool_use', 'refusal', or null.
   * After 'pause_turn', a tool that Anthropic runs is not done: send the answer back to go on
   */
  stop_reason:
    | 'end_turn'
    | 'max_tokens'
    | 'stop_sequence'
    | 'tool_use'
    | 'refusal'
    | 'pause_turn'
    | null;

  /** The actual stop sequence matched (if stop_reason is 'stop_sequence') */
  stop_sequence?: string | null;

  /** Where Anthropic ran code, when it did. Its `id` in the next request keeps the files */
  container?: { id: string; expires_at?: string; [field: string]: unknown };

  /** Token usage statistics */
  usage: {
    /** Number of tokens in the input/prompt, without those read from the cache or written to it */
    input_tokens: number;

    /** Input tokens read from the prompt cache, when the backend reports them */
    cache_read_input_tokens?: number;

    /** Input tokens written to the prompt cache, when the backend reports them */
    cache_creation_input_tokens?: number;

    /** The written ones by lifetime */
    cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };

    /** Number of tokens in the output/completion */
    output_tokens: number;

    /** How often Anthropic ran its tools, which can cost extra */
    server_tool_use?: Record<string, number>;
  };
}

/**
 * Anthropic streaming event types via Server-Sent Events.
 *
 * Claude uses a more complex streaming protocol than OpenAI, with distinct
 * events for different stages: message start, content block start/delta/stop,
 * and message completion. This enables fine-grained control over streaming
 * display and supports tool use streaming.
 *
 * Event flow:
 * 1. `message_start` - Stream begins with metadata
 * 2. `content_block_start` - Each content block (text/tool) starts
 * 3. `content_block_delta` - Incremental content for the block
 * 4. `content_block_stop` - Block is complete
 * 5. `message_delta` - Final metadata (stop reason, usage)
 * 6. `message_stop` - Stream ends
 *
 * @see AnthropicRequest
 * @see AnthropicResponse
 * @see https://docs.anthropic.com/en/api/messages-streaming
 *
 * @example
 * ```typescript
 * // Message start event
 * const start: AnthropicStreamEvent = {
 *   type: 'message_start',
 *   message: { id: 'msg_123', type: 'message', role: 'assistant', content: [], model: 'claude-3-5-sonnet-20241022', stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }
 * };
 *
 * // Text delta event
 * const delta: AnthropicStreamEvent = {
 *   type: 'content_block_delta',
 *   index: 0,
 *   delta: { type: 'text_delta', text: 'Hello' }
 * };
 *
 * // Completion event
 * const done: AnthropicStreamEvent = {
 *   type: 'message_delta',
 *   delta: { stop_reason: 'end_turn' },
 *   usage: { output_tokens: 42 }
 * };
 * ```
 */
export type AnthropicStreamEvent =
  | { type: 'message_start'; message: Partial<AnthropicResponse> }
  | { type: 'content_block_start'; index: number; content_block: AnthropicContentBlock }
  | {
      type: 'content_block_delta';
      index: number;
      delta:
        | { type: 'text_delta'; text: string }
        | { type: 'citations_delta'; citation: AnthropicCitation }
        | { type: 'input_json_delta'; partial_json: string }
        | { type: 'thinking_delta'; thinking: string }
        | { type: 'signature_delta'; signature: string };
    }
  | { type: 'content_block_stop'; index: number }
  | {
      type: 'message_delta';
      delta: {
        stop_reason: string;
        stop_sequence?: string | null;
        container?: AnthropicResponse['container'];
      };
      usage: Partial<AnthropicResponse['usage']> & { output_tokens: number };
    }
  | { type: 'message_stop' }
  | { type: 'error'; error: { type: string; message: string } };

/** The input tokens in the way of the API: the cached ones are not in `input_tokens`. */
function inputUsage(usage: Partial<IRUsage> | undefined): Partial<AnthropicResponse['usage']> {
  if (usage?.promptTokens === undefined) {
    return {};
  }
  const { cache_read_input_tokens, cache_creation_input_tokens, cache_creation, server_tool_use } =
    (usage.details ?? {}) as Partial<AnthropicResponse['usage']>;
  const cached = (cache_read_input_tokens ?? 0) + (cache_creation_input_tokens ?? 0);
  return {
    input_tokens: Math.max(0, usage.promptTokens - cached),
    ...(cache_read_input_tokens !== undefined && { cache_read_input_tokens }),
    ...(cache_creation_input_tokens !== undefined && { cache_creation_input_tokens }),
    ...(cache_creation && { cache_creation }),
    ...(server_tool_use && { server_tool_use }),
  };
}

type ToolResultPart = Exclude<ToolResultContent['content'], string>[number];

// ============================================================================
// Anthropic Frontend Adapter
// ============================================================================

/**
 * The Anthropic error type (`error.type` in an `error` event) for an IR error code.
 *
 * @see https://docs.anthropic.com/en/api/errors
 */
function anthropicErrorType(code: string): string {
  switch (code) {
    case ErrorCode.INVALID_REQUEST:
    case ErrorCode.INVALID_MESSAGE_FORMAT:
    case ErrorCode.INVALID_PARAMETERS:
    case ErrorCode.CONTEXT_LENGTH_EXCEEDED:
    case 'VALIDATION':
      return 'invalid_request_error';
    case ErrorCode.INVALID_API_KEY:
    case ErrorCode.MISSING_API_KEY:
    case ErrorCode.EXPIRED_API_KEY:
    case 'AUTHENTICATION':
      return 'authentication_error';
    case ErrorCode.INSUFFICIENT_PERMISSIONS:
    case 'AUTHORIZATION':
      return 'permission_error';
    case ErrorCode.UNSUPPORTED_MODEL:
      return 'not_found_error';
    case ErrorCode.RATE_LIMIT_EXCEEDED:
    case ErrorCode.QUOTA_EXCEEDED:
    case 'RATE_LIMIT':
      return 'rate_limit_error';
    case ErrorCode.PROVIDER_OVERLOADED:
    case ErrorCode.PROVIDER_UNAVAILABLE:
      return 'overloaded_error';
    default:
      return 'api_error';
  }
}

/** The fields that go into the IR. */
const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  'model',
  'messages',
  'system',
  'cache_control',
  'max_tokens',
  'temperature',
  'top_p',
  'top_k',
  'stop_sequences',
  'stream',
  'thinking',
  'tools',
  'tool_choice',
]);

/** Fields that only the Anthropic backend sends. */
const NATIVE_FIELDS: ReadonlySet<string> = new Set([
  'container',
  'disable_parallel_tool_use',
  'inference_geo',
  'metadata',
  'output_config',
  'service_tier',
]);

/** Whether the client describes the tool itself. Others are known to Claude by their `type`. */
type AnthropicTool = NonNullable<AnthropicRequest['tools']>[number];
const isCustomTool = (tool: AnthropicTool): tool is Exclude<AnthropicTool, AnthropicClientTool> =>
  tool.type === undefined || tool.type === null || tool.type === 'custom' || !!tool.input_schema;

/**
 * Frontend adapter for Anthropic Messages API.
 */
export class AnthropicFrontendAdapter implements FrontendAdapter<
  AnthropicRequest,
  AnthropicResponse,
  AnthropicStreamEvent
> {
  readonly metadata: AdapterMetadata = {
    name: 'anthropic-frontend',
    version: '1.0.0',
    provider: 'Anthropic',
    capabilities: {
      streaming: true,
      multiModal: true,
      tools: true,
      maxContextTokens: 200000,
      systemMessageStrategy: 'separate-parameter',
      supportsMultipleSystemMessages: false, // Anthropic merges multiple system messages
      supportsTemperature: true,
      supportsTopP: true,
      supportsTopK: true,
    },
  };

  /**
   * Convert Anthropic Messages API request to Universal IR format.
   *
   * This method transforms an Anthropic-formatted request into the standardized
   * Intermediate Representation (IR) format. It handles Anthropic's unique system
   * message format (separate from messages array) by converting it to IR's
   * in-messages format, and maps Anthropic-specific parameters like top_k.
   *
   * @param request - Anthropic Messages API request
   * @returns Promise resolving to IR chat request
   * @throws {AdapterConversionError} If conversion fails
   *
   * @example
   * ```typescript
   * const adapter = new AnthropicFrontendAdapter();
   * const irRequest = await adapter.toIR({
   *   model: 'claude-3-5-sonnet-20241022',
   *   max_tokens: 1024,
   *   messages: [{ role: 'user', content: 'Hello!' }],
   *   system: 'You are a helpful assistant'
   * });
   * ```
   */
  toIR(request: AnthropicRequest): Promise<IRChatRequest> {
    try {
      // Convert messages
      const messages: IRMessage[] = request.messages.map((msg) => this.convertMessageToIR(msg));

      // Add system message if present
      if (request.system?.length) {
        const systemMessage: IRMessage = {
          role: 'system',
          content:
            typeof request.system === 'string'
              ? request.system
              : request.system.map((block) => this.convertContentBlockToIR(block)),
        };
        messages.unshift(systemMessage);
      }

      // The schema has a place in the IR, so other providers get it too
      const { format, ...outputConfig } = request.output_config ?? {};
      const schema = format?.type === 'json_schema' ? format.schema : undefined;
      const choice = request.tool_choice;
      const { kept, dropped } = collectNativeFields(
        {
          ...request,
          output_config: Object.keys(outputConfig).length > 0 ? outputConfig : undefined,
          'output_config.format': schema ? undefined : format,
          disable_parallel_tool_use:
            (choice as { disable_parallel_tool_use?: boolean } | undefined)
              ?.disable_parallel_tool_use || undefined,
        },
        KNOWN_FIELDS,
        NATIVE_FIELDS
      );

      const tools = request.tools?.filter(isCustomTool);
      dropped.push(
        ...(tools ?? []).flatMap((tool) =>
          [...(tool.strict ? ['strict'] : []), ...Object.keys(anthropicToolSettings(tool))].map(
            (field) => `tools.${tool.name}.${field}`
          )
        )
      );
      const warnings = [
        ...dropped.map((field) => droppedFieldWarning(field, this.metadata.name)),
        ...(request.tools ?? [])
          .filter((tool) => !isCustomTool(tool))
          .map((tool) =>
            createWarning(
              'tool-unsupported',
              `The tool '${tool.name ?? tool.type}' was not sent to the provider: tools of the type '${tool.type}' are not supported there`,
              { field: anthropicToolField(tool), source: this.metadata.name }
            )
          ),
      ];
      // Only the Anthropic backend sends these, so the warnings stay with any other
      const ownTools = (request.tools ?? [])
        .filter(
          (tool) => isCustomTool(tool) || isAnthropicClientTool(tool) || isAnthropicServerTool(tool)
        )
        .flatMap((tool, index) => (isCustomTool(tool) ? [] : [{ index, tool }]));
      const toolChoice = this.convertToolChoiceToIR(choice, request.tools);
      if (ownTools.length > 0) {
        kept.tools = ownTools;
        if (choice && !toolChoice) {
          kept.tool_choice = choice;
        }
      }
      const custom = {
        ...(request.thinking && { thinking: request.thinking }),
        ...(request.cache_control && { cache_control: request.cache_control }),
        ...(Object.keys(kept).length > 0 && { anthropic: kept }),
      };

      // Build IR request
      const irRequest: IRChatRequest = {
        messages,
        parameters: {
          model: request.model,
          temperature: request.temperature,
          maxTokens: request.max_tokens,
          topP: request.top_p,
          topK: request.top_k,
          stopSequences: stopSequencesOf(request.stop_sequences, 'stop_sequences'),
          ...(Object.keys(custom).length > 0 && { custom }),
        },
        tools: (tools?.length || !request.tools?.length ? tools : undefined)?.map((tool) => {
          const anthropic = {
            ...(tool.cache_control && { cache_control: tool.cache_control }),
            ...(tool.strict && { strict: true }),
            ...anthropicToolSettings(tool),
          };
          return {
            name: tool.name,
            description: tool.description ?? '',
            parameters: tool.input_schema,
            ...(Object.keys(anthropic).length > 0 && { metadata: { anthropic } }),
          };
        }),
        toolChoice,
        ...(schema && { responseFormat: { type: 'json_schema' as const, schema } }),
        stream: request.stream ?? false,
        metadata: {
          requestId: crypto.randomUUID(),
          timestamp: Date.now(),
          provenance: {
            frontend: this.metadata.name,
          },
          custom: {
            anthropicMetadata: request.metadata,
          },
          ...(warnings.length > 0 && { warnings }),
        },
      };

      return Promise.resolve(irRequest);
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert Anthropic request to IR: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          frontend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert Universal IR response back to Anthropic Messages API format.
   *
   * This method transforms the standardized IR response into the format
   * expected by Anthropic's Messages API. It handles message conversion,
   * stop reason mapping, and usage statistics formatting specific to
   * Anthropic's response structure.
   *
   * @param response - Universal IR chat response
   * @returns Promise resolving to Anthropic Messages API response
   * @throws {AdapterConversionError} If conversion fails
   *
   * @example
   * ```typescript
   * const adapter = new AnthropicFrontendAdapter();
   * const anthropicResponse = await adapter.fromIR(irResponse);
   * console.log(anthropicResponse.content[0].text);
   * ```
   */
  fromIR(response: IRChatResponse): Promise<AnthropicResponse> {
    try {
      // Convert message content
      const content = restoreAnthropicThinking(
        response.message,
        this.convertContentFromIR(response.message.content),
        { serverTools: true }
      ) as AnthropicContentBlock[];

      // Map finish reason
      const { stop_reason: ownReason, container } = answerDetailsOf(response.message);
      const stopReason =
        (response.finishReason === 'stop' && ownReason) ||
        this.mapFinishReason(response.finishReason);

      // Build Anthropic response
      const anthropicResponse: AnthropicResponse = {
        id: response.metadata.requestId,
        type: 'message',
        role: 'assistant',
        content,
        // The model that answered, not the adapter that ran it (#113).
        model:
          resolveModelName(response.metadata.provenance) ??
          response.metadata.provenance?.backend ??
          'unknown',
        stop_reason: stopReason,
        ...(container && { container: container as AnthropicResponse['container'] }),
        usage: {
          input_tokens: 0,
          ...inputUsage(response.usage),
          output_tokens: response.usage?.completionTokens ?? 0,
        },
      };

      return Promise.resolve(anthropicResponse);
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert IR response to Anthropic format: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          frontend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert Universal IR stream to Anthropic Server-Sent Events (SSE) format.
   *
   * This async generator method transforms a stream of IR chunks into
   * Anthropic-formatted streaming events. It handles stream mode conversion,
   * tracks message metadata, and emits properly formatted SSE events
   * compatible with Anthropic's streaming API including message_start,
   * content_block_delta, and message_stop events.
   *
   * @param stream - Universal IR chat stream
   * @param options - Optional stream conversion options (stream mode, etc.)
   * @yields Anthropic-formatted streaming events
   * @throws {AdapterConversionError} If stream conversion fails
   *
   * @example
   * ```typescript
   * const adapter = new AnthropicFrontendAdapter();
   * for await (const event of adapter.fromIRStream(irStream)) {
   *   if (event.type === 'content_block_delta') {
   *     console.log(event.delta.text);
   *   }
   * }
   * ```
   */
  async *fromIRStream(
    stream: IRChatStream,
    options?: StreamConversionOptions
  ): AsyncGenerator<AnthropicStreamEvent, void, undefined> {
    try {
      // Apply stream mode conversion if options provided
      const processedStream = options ? convertStreamMode(stream, options) : stream;

      // Content blocks are opened lazily (a tool-only stream must not emit
      // an empty text block) and closed when a different block starts.
      let nextBlockIndex = 0;
      let openBlockIndex: number | null = null;
      let openTextBlockIndex: number | null = null;
      let openEventBlockIndex: number | null = null;
      const toolBlockIndexById = new Map<string, number>();
      /** Opens a text block on the first text (or after a tool block). */
      const openText = function* (): Generator<AnthropicStreamEvent> {
        if (openTextBlockIndex !== null) {
          return;
        }
        if (openBlockIndex !== null) {
          yield { type: 'content_block_stop', index: openBlockIndex };
        }
        openTextBlockIndex = nextBlockIndex++;
        openBlockIndex = openTextBlockIndex;
        yield {
          type: 'content_block_start',
          index: openTextBlockIndex,
          content_block: { type: 'text', text: '' },
        };
      };

      for await (const chunk of processedStream) {
        switch (chunk.type) {
          case 'start':
            // Emit message_start event
            yield {
              type: 'message_start',
              message: {
                id: chunk.metadata.requestId,
                type: 'message',
                role: 'assistant',
                // Anthropic's message_start carries the full message skeleton:
                // empty content, null stop fields and the usage known so far.
                content: [],
                model:
                  resolveModelName(chunk.metadata.provenance) ??
                  chunk.metadata.provenance?.backend ??
                  'unknown',
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: 0, output_tokens: 0 },
              },
            };
            break;

          case 'content':
            yield* openText();
            yield {
              type: 'content_block_delta',
              index: openTextBlockIndex!,
              delta: { type: 'text_delta', text: chunk.delta },
            };
            break;

          case 'tool_use': {
            let blockIndex = toolBlockIndexById.get(chunk.id);

            // First chunk for this tool call: open its content block
            if (blockIndex === undefined) {
              if (openBlockIndex !== null) {
                yield { type: 'content_block_stop', index: openBlockIndex };
                if (openBlockIndex === openTextBlockIndex) {
                  openTextBlockIndex = null;
                }
              }
              blockIndex = nextBlockIndex++;
              toolBlockIndexById.set(chunk.id, blockIndex);
              openBlockIndex = blockIndex;
              yield {
                type: 'content_block_start',
                index: blockIndex,
                content_block: {
                  type: 'tool_use',
                  id: chunk.id,
                  name: chunk.name,
                  input: {},
                  ...callDetailsFromIR(chunk),
                } as AnthropicContentBlock,
              };
            }

            if (chunk.inputDelta) {
              yield {
                type: 'content_block_delta',
                index: blockIndex,
                delta: { type: 'input_json_delta', partial_json: chunk.inputDelta },
              };
            }
            break;
          }

          case 'metadata': {
            // Thinking, citations and the tools that Anthropic runs: the events of the API, with
            // the index of our own blocks
            const { event } = (chunk.providerMetadata?.anthropic ?? {}) as {
              event?: AnthropicStreamEvent;
            };
            if (event?.type === 'content_block_start') {
              if (openBlockIndex !== null) {
                yield { type: 'content_block_stop', index: openBlockIndex };
                openTextBlockIndex = null;
              }
              openBlockIndex = nextBlockIndex++;
              openEventBlockIndex = openBlockIndex;
              yield { ...event, index: openBlockIndex };
            } else if (
              event?.type === 'content_block_delta' &&
              event.delta.type === 'citations_delta'
            ) {
              // It can come before the first text of its block
              yield* openText();
              yield { ...event, index: openTextBlockIndex! };
            } else if (event?.type === 'content_block_stop' && openTextBlockIndex !== null) {
              // The next text is a block of its own
              yield { ...event, index: openTextBlockIndex };
              openBlockIndex = null;
              openTextBlockIndex = null;
            } else if (openEventBlockIndex !== null && openEventBlockIndex === openBlockIndex) {
              if (event?.type === 'content_block_delta') {
                yield { ...event, index: openEventBlockIndex };
              } else if (event?.type === 'content_block_stop') {
                yield { ...event, index: openEventBlockIndex };
                openBlockIndex = null;
                openEventBlockIndex = null;
              }
            }
            break;
          }

          case 'done': {
            // Close the open content block (if any)
            if (openBlockIndex !== null) {
              yield { type: 'content_block_stop', index: openBlockIndex };
              openBlockIndex = null;
              openTextBlockIndex = null;
            }
            // Emit message_delta with stop reason
            const { stop_reason: ownReason, container } = answerDetailsOf(chunk.message);
            const stopReason =
              (chunk.finishReason === 'stop' && ownReason) ||
              this.mapFinishReason(chunk.finishReason);
            yield {
              type: 'message_delta',
              delta: {
                stop_reason: stopReason || 'end_turn',
                ...(container && { container: container as AnthropicResponse['container'] }),
              },
              usage: {
                ...inputUsage(chunk.usage),
                output_tokens: chunk.usage?.completionTokens ?? 0,
              },
            };
            // Emit message_stop
            yield {
              type: 'message_stop',
            };
            break;
          }

          case 'error':
            // Emit Anthropic's error event (`event: error`, with an Anthropic
            // error type) and end: Anthropic sends nothing after an error.
            yield {
              type: 'error',
              error: {
                type: anthropicErrorType(chunk.error.code),
                message: chunk.error.message,
              },
            };
            return;
        }
      }
    } catch (error) {
      // Emit error event
      yield {
        type: 'error',
        error: {
          type: 'api_error',
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  // ==========================================================================
  // Private Helper Methods
  // ==========================================================================

  /**
   * Convert Anthropic tool_choice to IR toolChoice.
   */
  private convertToolChoiceToIR(
    toolChoice: AnthropicRequest['tool_choice'],
    tools: AnthropicRequest['tools']
  ): IRChatRequest['toolChoice'] {
    if (toolChoice === undefined) {
      return undefined;
    }
    // Not for a tool that is left out
    const left = tools?.filter(isCustomTool);
    if (
      left &&
      left.length < tools!.length &&
      (left.length === 0 ||
        (toolChoice.type === 'tool' && !left.some(({ name }) => name === toolChoice.name)))
    ) {
      return undefined;
    }
    switch (toolChoice.type) {
      case 'auto':
        return 'auto';
      case 'any':
        return 'required';
      case 'none':
        return 'none';
      case 'tool':
        return { name: toolChoice.name };
    }
  }

  /**
   * Convert Anthropic message to IR message.
   */
  private convertMessageToIR(message: AnthropicMessage): IRMessage {
    if (typeof message.content === 'string') {
      return { role: message.role, content: message.content };
    }

    const { blocks, metadata } = takeAnthropicThinking(message.content);
    return {
      role: message.role,
      // Only thinking, when the token limit cut the answer there: an empty list is not valid
      content:
        metadata && blocks.length === 0
          ? [{ type: 'text', text: '' }]
          : blocks.map((block) => this.convertContentBlockToIR(block)),
      ...(metadata && { metadata }),
    };
  }

  /**
   * Convert Anthropic content block to IR content block.
   */
  private convertContentBlockToIR(block: AnthropicContentBlock): MessageContent {
    return withAnthropicCacheControl(this.convertUnmarkedBlockToIR(block), block);
  }

  private convertUnmarkedBlockToIR(block: AnthropicContentBlock): MessageContent {
    if (
      (block.type === 'image' || block.type === 'document') &&
      !['url', 'base64'].includes(block.source?.type)
    ) {
      return foreignAnthropicBlockToIR(block);
    }
    switch (block.type) {
      case 'text':
        return {
          type: 'text',
          text: block.text,
          ...anthropicCitationsToIR(block.citations),
        };

      case 'image':
        if (block.source.type === 'url') {
          return {
            type: 'image',
            source: urlToSource(block.source.url, 'source.url'),
          };
        } else {
          return {
            type: 'image',
            source: {
              type: 'base64',
              mediaType: block.source.media_type,
              data: block.source.data,
            },
          };
        }

      case 'document': {
        const { source, context, citations } = block;
        // `filename` was this package's own name for it
        const title = block.title ?? block.filename;
        return {
          type: 'document',
          source:
            source.type === 'url'
              ? urlToSource(source.url, 'source.url')
              : { type: 'base64', mediaType: source.media_type, data: source.data },
          ...(title && { filename: title }),
          ...((context || citations) && {
            providerMetadata: {
              anthropic: { ...(context && { context }), ...(citations && { citations }) },
            },
          }),
        };
      }

      case 'tool_use':
        return {
          type: 'tool_use',
          id: block.id,
          name: block.name,
          input: block.input,
          ...callDetailsToIR(block),
        };

      case 'tool_result':
        return {
          type: 'tool_result',
          toolUseId: block.tool_use_id,
          content:
            typeof block.content === 'string'
              ? block.content
              : (block.content ?? []).map(
                  // Any other type of part becomes text
                  (part) => this.convertContentBlockToIR(part) as ToolResultPart
                ),
          isError: block.is_error,
          ...toolsetToIR(block),
        };

      default:
        // Any other block becomes text
        return foreignAnthropicBlockToIR(block);
    }
  }

  /**
   * Convert IR content to Anthropic content blocks.
   */
  private convertContentFromIR(
    content: string | readonly MessageContent[]
  ): AnthropicContentBlock[] {
    if (typeof content === 'string') {
      return [{ type: 'text', text: content }];
    }

    return content.map((rawBlock): AnthropicContentBlock => {
      const block = requireResolvedContent(rawBlock, 'anthropic-frontend');
      switch (block.type) {
        case 'text':
          return { type: 'text', text: block.text, ...anthropicCitationsFromIR(block) };

        case 'image':
          if (block.source.type === 'url') {
            return {
              type: 'image',
              source: { type: 'url', url: block.source.url },
            };
          } else {
            return {
              type: 'image',
              source: {
                type: 'base64',
                media_type: block.source.mediaType,
                data: block.source.data,
              },
            };
          }

        case 'document':
          if (block.source.type === 'url') {
            return {
              type: 'document',
              source: { type: 'url', url: block.source.url },
              title: block.filename,
            };
          } else {
            return {
              type: 'document',
              source: {
                type: 'base64',
                media_type: block.source.mediaType,
                data: block.source.data,
              },
              title: block.filename,
            };
          }

        case 'audio':
          // Anthropic doesn't natively support audio; fallback to text
          if (block.transcript) {
            return { type: 'text', text: `[Audio transcript: ${block.transcript}]` };
          }
          return { type: 'text', text: '[Audio attachment]' };

        case 'video':
          // Anthropic doesn't natively support video; fallback to text
          if (block.source.type === 'url') {
            return { type: 'text', text: `[Video: ${block.source.url}]` };
          }
          return { type: 'text', text: '[Video attachment]' };

        case 'tool_use':
          return {
            type: 'tool_use',
            id: block.id,
            name: block.name,
            input: block.input,
            ...callDetailsFromIR(block),
          } as AnthropicContentBlock;

        case 'tool_result':
          return {
            type: 'tool_result',
            tool_use_id: block.toolUseId,
            content:
              typeof block.content === 'string'
                ? block.content
                : this.convertContentFromIR(block.content),
            is_error: block.isError,
            ...toolsetFromIR(block),
          };

        default:
          // Fallback to text
          return { type: 'text', text: stringifyWithoutFiles(block) };
      }
    });
  }

  /**
   * Map IR finish reason to Anthropic stop reason.
   */
  private mapFinishReason(finishReason: string): AnthropicResponse['stop_reason'] {
    switch (finishReason) {
      case 'stop':
        return 'end_turn';
      case 'length':
        return 'max_tokens';
      case 'tool_calls':
        return 'tool_use';
      case 'content_filter':
        return 'refusal';
      default:
        return null;
    }
  }
}
