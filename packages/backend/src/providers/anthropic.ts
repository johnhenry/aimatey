/**
 * Anthropic Backend Adapter
 *
 * Adapts Universal IR to Anthropic Messages API.
 * Handles Anthropic's separate system parameter and SSE streaming format.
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
  IRUsage,
  IRWarning,
  FinishReason,
  MessageContent,
  TextContent,
} from '@johnhenry/aimatey-types';
import type { AIModel, ListModelsOptions, ListModelsResult } from '@johnhenry/aimatey-types';
import { AdapterConversionError, StreamError, ErrorCode } from '@johnhenry/aimatey-errors';
import {
  type AnthropicCitation,
  anthropicCitationsFromIR,
  anthropicCitationsToIR,
  foreignAnthropicBlock,
  contentToNote,
  extractSystemMessages,
  combineSystemMessages,
  anthropicCacheControl,
  type AnthropicCacheControl,
  createWarning,
  isAnthropicThinking,
  parseToolArguments,
  requireResolvedContent,
  restoreAnthropicThinking,
  takeAnthropicThinking,
  type AnthropicServerToolBlock,
  type AnthropicThinkingBlock,
  isAnthropicOnlyBlock,
  isAnthropicServerToolBlock,
} from '@johnhenry/aimatey-utils';
import {
  cacheMarkWarnings,
  cacheUsageToIR,
  countBlockMarks,
  countBodyMarks,
  countRequestMarks,
  type AnthropicInputUsage,
} from '../anthropic-cache.js';
import { messageOfBlocks, type StreamedServerTool } from '../anthropic-message.js';
import {
  countThinking,
  droppedThinkingWarning,
  recordPrefix,
  withoutStaleThinking,
} from '../anthropic-prefix.js';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  acceptNativeFields,
  anthropicToolSettings,
  callDetailsFromIR,
  callDetailsToIR,
  getModelCache,
  isStrictTool,
  keptAnthropicTools,
  type KeptAnthropicTool,
  toolsetFromIR,
  withAnswerDetails,
  withKeptAnthropicTools,
  type AnthropicClientTool,
  nativeFields,
} from '@johnhenry/aimatey-utils';
import {
  withMediaWarning,
  buildStaticResult,
  applyModelFilter,
  buildStreamDoneMessage,
  invalidToolArgumentsFailure,
  isCutShort,
  failedFinishFailure,
  isFailedFinishReason,
  streamedErrorDetails,
  streamFailureChunk,
  streamInterruptedFailure,
  unreadableFrameFailure,
  type StreamedToolCall,
  DEFAULT_ANTHROPIC_MODELS,
  caughtErrorChunk,
  requestError,
} from '../shared.js';
import { modelOf } from '../model-of.js';
import { estimateListedCost } from '../pricing.js';
import { httpError, redactorOf, safeFetch, safeURL } from '../safe-fetch.js';
import { linkRequest } from '../stream-abort.js';

/** The model without one in the request or the configuration. */
const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';

/**
 * Whether `temperature`/`top_p`/`top_k` are supported by this model. Claude
 * 4.7 and later (every tier: Opus 4.7+, and all 5.x models) return an HTTP 400
 * if these are set to a non-default value - Anthropic's guidance is to omit
 * them and rely on prompting instead. Claude Mythos Preview does the same.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration#sampling-parameters
 */
export function supportsSamplingParams(model: string): boolean {
  // The one id without a version that has the same limit.
  if (/claude-mythos-preview/i.test(model)) {
    return false;
  }
  return !isClaudeAtLeast(model, 4, 7);
}

/**
 * Whether `model` is a Claude id of at least this version. Reads tier-first ids
 * only (`claude-opus-4-8`); `claude-3-5-sonnet-…` and other models are not.
 */
function isClaudeAtLeast(model: string, major: number, minor: number): boolean {
  // A minor version has one or two digits; `-20250514` is a date.
  const match = /claude-[a-z]+-(\d+)(?:[.-](\d{1,2})(?!\d))?/.exec(model.toLowerCase());
  if (!match) {
    return false;
  }
  const modelMajor = Number(match[1]);
  return modelMajor > major || (modelMajor === major && Number(match[2] ?? 0) >= minor);
}

/**
 * The sampling params of `request` that `model` accepts, and the request's
 * warnings plus one for whatever was left out. Shared with the Bedrock adapter,
 * whose Claude ids (`global.anthropic.claude-…`) have the same limits.
 *
 * @internal
 */
export function resolveClaudeSampling(
  request: IRChatRequest,
  model: string,
  source: string
): {
  temperature?: number;
  topP?: number;
  topK?: number;
  warnings: readonly IRWarning[] | undefined;
} {
  const { temperature, topP, topK } = request.parameters ?? {};
  const warnings = request.metadata.warnings;
  const withWarning = (message: string): readonly IRWarning[] => [
    ...(warnings ?? []),
    createWarning('parameter-unsupported', message, { field: 'parameters', source }),
  ];

  if (!supportsSamplingParams(model)) {
    return {
      warnings:
        temperature === undefined && topP === undefined && topK === undefined
          ? warnings
          : withWarning(
              `${model} does not support temperature/top_p/top_k (returns HTTP 400 for non-default values on Claude 4.7 and later); the requested sampling parameters were omitted.`
            ),
    };
  }
  // Not both together, even set to the defaults, from Opus 4.1 on (the only 4.1 model).
  if (temperature !== undefined && topP !== undefined && isClaudeAtLeast(model, 4, 1)) {
    return {
      temperature,
      topK,
      warnings: withWarning(
        `${model} does not accept temperature and top_p together (Claude Opus 4.1 and later take only one of them); temperature was sent and top_p was omitted.`
      ),
    };
  }
  return { temperature, topP, topK, warnings };
}

// ============================================================================
// Anthropic API Types
// ============================================================================

/**
 * Anthropic message content block.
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
      /** Who called it, when that can also be code that Anthropic runs. */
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
 * Anthropic message.
 */
export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

/**
 * The results of all tools that one answer called belong in the one user message after it, and
 * come before anything else in it. The API answers 400 otherwise.
 *
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls
 */
function joinToolResults(messages: AnthropicMessage[]): {
  messages: AnthropicMessage[];
  /** How many `cache_control` marks are at another place now. */
  moved: number;
} {
  const moved = new Set<AnthropicContentBlock>();
  const isResult = (block: AnthropicContentBlock): boolean => block.type === 'tool_result';
  const joined: AnthropicMessage[] = [];
  /** The last message, when it has results. */
  let open: AnthropicContentBlock[] | undefined;

  for (const message of messages) {
    const { role, content } = message;
    if (role !== 'user' || typeof content === 'string' || !content.some(isResult)) {
      open = undefined;
      joined.push(message);
      continue;
    }
    if (open) {
      joined.pop();
    }
    const blocks = [...(open ?? []), ...content];
    const ordered = [...blocks.filter(isResult), ...blocks.filter((block) => !isResult(block))];
    ordered.forEach((block, i) => {
      if (block !== blocks[i]) {
        moved.add(block);
      }
    });
    open = ordered;
    joined.push({ role, content: open });
  }
  return { messages: joined, moved: [...moved].reduce((n, b) => n + countBlockMarks(b), 0) };
}

/**
 * The `system` parameter: a string, or a list of texts when a system message has one, as each
 * can have its own `cache_control`.
 */
export function convertSystem(messages: readonly IRMessage[]): AnthropicRequest['system'] {
  if (messages.every(({ content }) => typeof content === 'string')) {
    return combineSystemMessages(messages) || undefined;
  }
  const blocks = messages
    .flatMap(({ content }): readonly MessageContent[] =>
      typeof content === 'string' ? [{ type: 'text', text: content }] : content
    )
    // The API refuses an empty text
    .filter((block): block is TextContent => block.type === 'text' && Boolean(block.text))
    .map((block) => {
      const cache_control = anthropicCacheControl(block);
      return { type: 'text' as const, text: block.text, ...(cache_control && { cache_control }) };
    });
  return blocks.length > 0 ? blocks : undefined;
}

/**
 * Anthropic Messages API request.
 */
export interface AnthropicRequest {
  model: string;
  messages: AnthropicMessage[];
  system?: string | Array<{ type: 'text'; text: string; cache_control?: AnthropicCacheControl }>;
  /** Automatic caching, from `parameters.custom.cache_control`. */
  cache_control?: AnthropicCacheControl;
  max_tokens: number;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[];
  stream?: boolean;
  /** From `parameters.custom.thinking`. */
  thinking?: Record<string, unknown>;
  metadata?: {
    user_id?: string;
  };
  tools?: Array<
    | AnthropicClientTool
    | {
        name: string;
        description?: string;
        input_schema: Record<string, unknown>;
        cache_control?: AnthropicCacheControl;
        strict?: boolean;
        defer_loading?: boolean;
        allowed_callers?: readonly string[];
      }
  >;
  tool_choice?:
    | { type: 'auto'; disable_parallel_tool_use?: boolean }
    | { type: 'any'; disable_parallel_tool_use?: boolean }
    | { type: 'none' }
    | { type: 'tool'; name: string; disable_parallel_tool_use?: boolean };
  output_config?: {
    format?: { type: 'json_schema'; schema: Record<string, unknown> };
    [field: string]: unknown;
  };
  /** Where code runs, from an earlier answer. */
  container?: string | { id?: string | null; [field: string]: unknown } | null;
}

/**
 * Anthropic Messages API response.
 */
export interface AnthropicResponse {
  id: string;
  type: 'message';
  role: 'assistant';
  content: AnthropicContentBlock[];
  model: string;
  stop_reason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' | (string & {}) | null;
  stop_sequence?: string | null;
  /** Where Anthropic ran code, when it did. */
  container?: { id: string; expires_at?: string; [field: string]: unknown } | null;
  usage?: AnthropicInputUsage & { output_tokens: number };
}

/**
 * Anthropic SSE stream event.
 */
export type AnthropicStreamEvent =
  | {
      type: 'message_start';
      message: {
        id: string;
        type: 'message';
        role: 'assistant';
        model: string;
        usage?: AnthropicInputUsage & { output_tokens: number };
      };
    }
  | { type: 'content_block_start'; index: number; content_block: AnthropicContentBlock }
  | { type: 'ping' }
  | {
      type: 'content_block_delta';
      index: number;
      delta:
        | { type: 'text_delta'; text: string }
        | { type: 'input_json_delta'; partial_json: string }
        | { type: 'thinking_delta'; thinking: string }
        | { type: 'signature_delta'; signature: string }
        | { type: 'citations_delta'; citation: AnthropicCitation };
    }
  | { type: 'content_block_stop'; index: number }
  | {
      type: 'message_delta';
      delta: {
        stop_reason: string;
        stop_sequence?: string | null;
        container?: AnthropicResponse['container'];
      };
      usage?: Partial<AnthropicInputUsage> & { output_tokens: number };
    }
  | { type: 'message_stop' }
  | { type: 'error'; error: { type: string; message: string } };

/** A block of thinking with a `thinking_delta` or `signature_delta` added. */
function addThinking(
  block: AnthropicThinkingBlock,
  delta: { type: string; [field: string]: unknown }
): AnthropicThinkingBlock {
  const field = delta.type.replace(/_delta$/, '');
  const added = delta[field];
  // Another delta only counts tokens, for example.
  return (field === 'thinking' || field === 'signature') && typeof added === 'string' && added
    ? { ...block, [field]: ((block[field] as string | undefined) ?? '') + added }
    : block;
}

/**
 * The HTTP status of each error type, for an `error` event in a stream.
 * https://platform.claude.com/docs/en/api/errors
 */
const ANTHROPIC_ERROR_STATUS: ReadonlyMap<string, number> = new Map([
  ['invalid_request_error', 400],
  ['authentication_error', 401],
  ['billing_error', 402],
  ['permission_error', 403],
  ['not_found_error', 404],
  ['request_too_large', 413],
  ['rate_limit_error', 429],
  ['api_error', 500],
  ['timeout_error', 504],
  ['overloaded_error', 529],
]);

/** One entry of `GET /v1/models`. */
interface AnthropicModelInfo {
  id: string;
  display_name?: string;
  max_input_tokens?: number | null;
  max_tokens?: number | null;
  capabilities?: {
    image_input?: { supported: boolean };
    structured_outputs?: { supported: boolean };
  } | null;
}

interface AnthropicModelsResponse {
  data: AnthropicModelInfo[];
  has_more?: boolean;
  last_id?: string | null;
}

/**
 * The client's choice, if a tool that it is for is still there: the API refuses one for a tool
 * that is not sent, and one by name for a toolset.
 */
function choiceOfKept(
  choice: AnthropicRequest['tool_choice'],
  kept: readonly KeptAnthropicTool[]
): AnthropicRequest['tool_choice'] {
  const fits =
    choice?.type === 'tool' ? kept.some(({ tool }) => tool.name === choice.name) : kept.length > 0;
  return fits ? choice : undefined;
}

// ============================================================================
// Anthropic Backend Adapter
// ============================================================================

/** The options of {@link AnthropicBackendAdapter}. */
export type AnthropicBackendAdapterConfig = ApiKeyBackendAdapterConfig & {
  /**
   * Whether fields that only Anthropic knows, such as `service_tier` and `metadata.user_id`, go
   * from an Anthropic client to this server. Defaults to `true` when `baseURL` is
   * api.anthropic.com and `false` otherwise, as others may refuse them, and should not get to
   * know the user; set it `true` for a proxy to Anthropic.
   */
  readonly clientFields?: boolean;
};

function isAnthropicHost(baseURL: string): boolean {
  try {
    return new URL(baseURL).hostname === 'api.anthropic.com';
  } catch {
    return false;
  }
}

/**
 * Backend adapter for Anthropic Messages API.
 */
export class AnthropicBackendAdapter implements BackendAdapter<
  AnthropicRequest,
  AnthropicResponse
> {
  readonly metadata: AdapterMetadata;
  private readonly config: AnthropicBackendAdapterConfig;
  private readonly baseURL: string;
  private readonly modelCache: ReturnType<typeof getModelCache>;

  constructor(config: AnthropicBackendAdapterConfig) {
    this.config = config;
    this.modelCache = getModelCache(config.modelsCacheScope || 'global');
    this.baseURL = config.baseURL || 'https://api.anthropic.com/v1';
    this.metadata = {
      name: 'anthropic-backend',
      version: '1.0.0',
      provider: 'Anthropic',
      capabilities: {
        streaming: true,
        multiModal: true,
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 200000,
        systemMessageStrategy: 'separate-parameter',
        supportsMultipleSystemMessages: true, // All go into the `system` parameter
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: true,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 4,
      },
      config: {
        baseURL: this.baseURL,
      },
    };
  }

  private get sendsNativeFields(): boolean {
    return this.config.clientFields ?? isAnthropicHost(this.baseURL);
  }

  /**
   * Execute non-streaming chat completion request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['topK', 'thinking', 'stopSequences'],
      image: true,
      document: true,
      anthropic: true,
    });
    request = this.sendsNativeFields ? acceptNativeFields(request, 'anthropic') : request;
    const link = linkRequest(signal, this.config.timeout);
    try {
      // Convert IR to Anthropic format
      const anthropicRequest = this.fromIR(request);

      // Make HTTP request
      const startTime = Date.now();
      const response = await this.makeRequest(anthropicRequest, link.signal);

      // Convert response to IR
      const irResponse = this.toIR(response, request, Date.now() - startTime);

      return {
        ...irResponse,
        message: this.withPrefix(irResponse.message, anthropicRequest),
        metadata: {
          ...irResponse.metadata,
          warnings: this.withWarnings(request, anthropicRequest),
        },
      };
    } catch (error) {
      throw requestError(error, 'Anthropic', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming chat completion request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['topK', 'thinking', 'stopSequences'],
      image: true,
      document: true,
      anthropic: true,
    });
    request = this.sendsNativeFields ? acceptNativeFields(request, 'anthropic') : request;
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      // Convert IR to Anthropic format
      const anthropicRequest = this.fromIR(request);
      anthropicRequest.stream = true;

      // Get effective streaming configuration
      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      // Make streaming HTTP request
      const response = await safeFetch(`${this.baseURL}/messages`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(anthropicRequest),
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
      let messageId = '';
      let model = '';
      let stopReason: string | null = null;
      let usage: IRUsage | undefined;
      let inputUsage: Partial<AnthropicInputUsage> = {};

      // Tool calls accumulated by Anthropic content-block index
      const toolCallsByBlockIndex = new Map<number, StreamedToolCall>();

      // The text and thinking of each content block, to keep their order
      const textByBlockIndex = new Map<number, string>();
      const thinkingByBlockIndex = new Map<number, AnthropicThinkingBlock>();
      const citationsByBlockIndex = new Map<number, AnthropicCitation[]>();
      const serverToolByBlockIndex = new Map<number, StreamedServerTool>();
      let container: AnthropicResponse['container'];
      /** The text block that a client has open. */
      let openText: number | undefined;
      /** An event that only an Anthropic client understands. */
      const eventChunk = (
        event: Extract<AnthropicStreamEvent, { type: `content_block_${string}` }>
      ): IRStreamChunk => ({
        type: 'metadata',
        sequence: sequence++,
        providerMetadata: { anthropic: { event } },
      });

      // Read stream
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // Sequence number of the `done` chunk, once it was sent.
      let doneAt: number | undefined;

      try {
        while (true) {
          const { done, value } = await reader.read();
          link.started();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          // At the end of the body, a last line without a newline is read too.
          buffer = done ? '' : lines.pop() || '';

          for (const line of lines) {
            // Parse SSE format: "event: <type>" or "data: <json>"
            if (line.startsWith('event:')) {
              // Event type line (Anthropic doesn't always use this)
              continue;
            }

            if (line.startsWith('data:')) {
              const data = line.slice(5).trim();

              // Some proxies end the stream as OpenAI does.
              if (!data || data === '[DONE]') {
                continue;
              }

              let event: AnthropicStreamEvent;
              try {
                event = JSON.parse(data) as AnthropicStreamEvent;
              } catch (parseError) {
                // At the end of the body it is the start of a frame: the stream was cut.
                if (done || doneAt !== undefined) {
                  continue;
                }
                yield streamFailureChunk(
                  unreadableFrameFailure(
                    this.metadata.name,
                    redactorOf(response),
                    parseError,
                    data
                  ),
                  sequence++
                );
                return;
              }

              try {
                // Handle different event types
                switch (event.type) {
                  case 'message_start':
                    // Extract message ID and model
                    messageId = event.message.id;
                    model = redactorOf(response).text(event.message.model);
                    inputUsage = event.message.usage ?? {};
                    usage = event.message.usage && cacheUsageToIR(event.message.usage, 0);

                    // Yield start chunk
                    yield {
                      type: 'start',
                      sequence: sequence++,
                      metadata: {
                        ...request.metadata,
                        warnings: this.withWarnings(request, anthropicRequest),
                        requestId: messageId,
                        provenance: {
                          ...request.metadata.provenance,
                          backend: this.metadata.name,
                          locality: 'external',
                          servedModel: model,
                          requestedModel: modelOf(request, this.config, DEFAULT_MODEL),
                        },
                        custom: {
                          ...request.metadata.custom,
                          anthropicMessageId: messageId,
                          model,
                        },
                      },
                    };
                    break;

                  case 'content_block_start':
                    if (event.content_block.type === 'text') {
                      // A citation belongs to one text, so the client has to tell them apart
                      if (openText !== undefined) {
                        yield eventChunk({ type: 'content_block_stop', index: openText });
                      }
                      openText = event.index;
                    }
                    // Tool-use block: record it and announce the tool call
                    if (event.content_block.type === 'tool_use') {
                      const toolCall: StreamedToolCall = {
                        id: event.content_block.id,
                        name: event.content_block.name,
                        args: '',
                        index: toolCallsByBlockIndex.size,
                        ...callDetailsToIR(event.content_block),
                      };
                      toolCallsByBlockIndex.set(event.index, toolCall);
                      openText = undefined;

                      yield {
                        type: 'tool_use',
                        sequence: sequence++,
                        id: toolCall.id,
                        name: toolCall.name,
                        inputDelta: '',
                        index: toolCall.index,
                        ...callDetailsToIR(event.content_block),
                      };
                    } else if (isAnthropicThinking(event.content_block)) {
                      thinkingByBlockIndex.set(event.index, event.content_block);
                      openText = undefined;
                      yield eventChunk(event);
                    } else if (isAnthropicServerToolBlock(event.content_block)) {
                      serverToolByBlockIndex.set(event.index, {
                        block: event.content_block,
                        args: '',
                      });
                      openText = undefined;
                      yield eventChunk(event);
                    }
                    break;

                  case 'content_block_delta':
                    // Content delta
                    if (event.delta.type === 'text_delta') {
                      contentBuffer += event.delta.text;
                      textByBlockIndex.set(
                        event.index,
                        (textByBlockIndex.get(event.index) ?? '') + event.delta.text
                      );

                      // Build content chunk with optional accumulated field
                      const contentChunk: IRStreamChunk = {
                        type: 'content',
                        sequence: sequence++,
                        delta: event.delta.text,
                        role: 'assistant',
                      };

                      // Add accumulated field if configured
                      if (includeBoth) {
                        (contentChunk as any).accumulated = contentBuffer;
                      }

                      yield contentChunk;
                    } else if (event.delta.type === 'input_json_delta') {
                      // Tool argument fragment
                      const toolCall = toolCallsByBlockIndex.get(event.index);
                      if (toolCall) {
                        toolCall.args += event.delta.partial_json;

                        yield {
                          type: 'tool_use',
                          sequence: sequence++,
                          id: toolCall.id,
                          name: toolCall.name,
                          inputDelta: event.delta.partial_json,
                          index: toolCall.index,
                        };
                      }
                      const serverTool = serverToolByBlockIndex.get(event.index);
                      if (serverTool) {
                        serverTool.args += event.delta.partial_json;
                        yield eventChunk(event);
                      }
                    } else if (event.delta.type === 'citations_delta') {
                      const citations = citationsByBlockIndex.get(event.index) ?? [];
                      citationsByBlockIndex.set(event.index, [...citations, event.delta.citation]);
                      yield eventChunk(event);
                    } else {
                      const block = thinkingByBlockIndex.get(event.index);
                      if (block) {
                        thinkingByBlockIndex.set(event.index, addThinking(block, event.delta));
                        yield eventChunk(event);
                      }
                    }
                    break;

                  case 'content_block_stop':
                    // Content block completed
                    if (
                      thinkingByBlockIndex.has(event.index) ||
                      serverToolByBlockIndex.has(event.index)
                    ) {
                      yield eventChunk(event);
                    }
                    break;

                  case 'message_delta':
                    // Message metadata delta (stop reason, usage)
                    if (event.delta.stop_reason) {
                      stopReason = event.delta.stop_reason;
                    }
                    container = event.delta.container ?? container;
                    if (typeof event.usage?.output_tokens === 'number') {
                      // The counts are for the whole answer. The input grows with each result of a
                      // tool that Anthropic runs; some compatible servers count it only here, and
                      // others have a 0. One number for the input makes all of them valid.
                      const { output_tokens, ...counts } = event.usage;
                      const known = inputUsage as Record<string, unknown>;
                      const hasInput =
                        counts.input_tokens ||
                        counts.cache_read_input_tokens ||
                        counts.cache_creation_input_tokens;
                      inputUsage = {
                        ...inputUsage,
                        ...Object.fromEntries(
                          Object.entries(counts).filter(
                            ([name, count]) => count || !known[name] || (hasInput && count === 0)
                          )
                        ),
                      };
                      const { input_tokens } = inputUsage;
                      if (typeof input_tokens === 'number') {
                        usage = cacheUsageToIR({ ...inputUsage, input_tokens }, output_tokens);
                      }
                    }
                    break;

                  case 'message_stop': {
                    // Stream complete — use the provider-reported stop reason
                    const finishReason = this.mapStopReason(stopReason ?? 'end_turn');
                    if (isFailedFinishReason(finishReason)) {
                      yield streamFailureChunk(
                        failedFinishFailure(
                          this.metadata.name,
                          redactorOf(response).text(stopReason ?? ''),
                          contentBuffer.length
                        ),
                        sequence++
                      );
                      return;
                    }

                    // A tool must not run with input that the model did not send. After
                    // the token limit or a filter, the finish reason says that it was cut.
                    const invalid = [...toolCallsByBlockIndex.values()].find(
                      ({ args }) => !parseToolArguments(args)
                    );
                    if (invalid && !isCutShort(finishReason)) {
                      yield streamFailureChunk(
                        invalidToolArgumentsFailure(
                          this.metadata.name,
                          redactorOf(response).text(invalid.name),
                          contentBuffer.length
                        ),
                        sequence++
                      );
                      return;
                    }

                    // Build final message (structured content when tools were streamed)
                    const hasThinking = thinkingByBlockIndex.size > 0;
                    const ofBlocks =
                      hasThinking ||
                      citationsByBlockIndex.size > 0 ||
                      serverToolByBlockIndex.size > 0
                        ? messageOfBlocks(
                            thinkingByBlockIndex,
                            textByBlockIndex,
                            citationsByBlockIndex,
                            toolCallsByBlockIndex,
                            serverToolByBlockIndex
                          )
                        : undefined;
                    const message: IRMessage = ofBlocks
                      ? hasThinking
                        ? this.withPrefix(ofBlocks, anthropicRequest)
                        : ofBlocks
                      : buildStreamDoneMessage(contentBuffer, [...toolCallsByBlockIndex.values()]);

                    doneAt = sequence;
                    yield {
                      type: 'done',
                      sequence: sequence++,
                      finishReason,
                      usage,
                      message: withAnswerDetails(message, { stop_reason: stopReason, container }),
                    };
                    break;
                  }

                  case 'ping':
                    // Keep-alive ping, ignore
                    break;

                  case 'error': {
                    // Error event
                    if (doneAt === sequence - 1) {
                      break;
                    }
                    const { type, message } = redactorOf(response).value(event.error);
                    yield streamFailureChunk(
                      {
                        code: ErrorCode.PROVIDER_ERROR,
                        message,
                        details: {
                          type,
                          ...streamedErrorDetails(ANTHROPIC_ERROR_STATUS.get(type)),
                        },
                      },
                      sequence++
                    );
                    return;
                  }
                }
              } catch (parseError) {
                // Skip events without the fields that they should have
                const redactor = redactorOf(response);
                console.warn(
                  'Failed to read SSE event:',
                  redactor.text(data),
                  redactor.unreadable(parseError, data)
                );
                continue;
              }
            }
          }

          if (done) {
            break;
          }
        }

        if (doneAt === undefined) {
          yield streamFailureChunk(
            streamInterruptedFailure(this.metadata.name, contentBuffer.length),
            sequence++
          );
        }
      } catch (error) {
        // Lost after `done` was the last chunk: the answer is complete.
        if (doneAt !== sequence - 1) {
          throw error;
        }
      } finally {
        reader.releaseLock();
      }
    } catch (error) {
      yield caughtErrorChunk(error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /**
   * The request's warnings, plus one when sampling params were requested but
   * left out (see {@link resolveClaudeSampling}).
   */
  private withSamplingWarnings(request: IRChatRequest): readonly IRWarning[] | undefined {
    const model = modelOf(request, this.config, DEFAULT_MODEL);
    return resolveClaudeSampling(request, model, this.metadata.name).warnings;
  }

  /** The warnings for what `body`, made of `request`, does not have. */
  private withWarnings(
    request: IRChatRequest,
    body: AnthropicRequest
  ): readonly IRWarning[] | undefined {
    const { messages } = request;
    const moved =
      countRequestMarks(request) > 0
        ? joinToolResults(
            messages.flatMap((m) =>
              m.role === 'system' ? [] : [this.convertMessageToAnthropic(m)]
            )
          ).moved
        : 0;
    const sampling = this.withSamplingWarnings(request);
    const cache = cacheMarkWarnings(
      countRequestMarks(request) - countBodyMarks(body),
      moved,
      this.metadata.name
    );
    const warnings = cache.length > 0 ? [...(sampling ?? []), ...cache] : sampling;
    const before = countThinking(
      messages.flatMap((m) => (m.role === 'assistant' ? [this.convertMessageToAnthropic(m)] : []))
    );
    const dropped = before - countThinking(body.messages);
    return dropped === 0
      ? warnings
      : [...(warnings ?? []), droppedThinkingWarning(dropped, this.metadata.name)];
  }

  /** Record what an answer with thinking was made with. */
  private withPrefix(answer: IRMessage, body: AnthropicRequest): IRMessage {
    return recordPrefix(answer, this.convertMessageToAnthropic(answer), body);
  }

  /**
   * Health check to verify Anthropic API is accessible.
   */
  async healthCheck(): Promise<boolean> {
    try {
      // Anthropic doesn't have a dedicated health endpoint
      // We'll try a minimal request to verify auth
      const response = await safeFetch(`${this.baseURL}/messages`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'test' }],
        }),
        signal: AbortSignal.timeout(5000),
      });
      return response.ok || response.status === 400; // 400 is acceptable (validation error)
    } catch {
      return false;
    }
  }

  /**
   * Estimate the cost at the listed price of the model, null when it has none.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = modelOf(request, this.config, DEFAULT_MODEL);
    return estimateListedCost('anthropic', model, request);
  }

  /**
   * List available Claude models.
   *
   * Sources, in order:
   * 1. Static config (config.models) - if provided
   * 2. Cache (if enabled and not expired)
   * 3. Remote API (`GET /v1/models`, all pages)
   *
   * If the API cannot be read, the built-in list of Claude models is returned
   * with `source: 'static'`. With `forceRefresh`, the failure is thrown instead.
   */
  async listModels(options?: ListModelsOptions): Promise<ListModelsResult> {
    if (this.config.models) {
      return buildStaticResult(this.config.models, 'anthropic');
    }

    const useCache = this.config.cacheModels !== false;
    if (useCache && !options?.forceRefresh) {
      const cached = this.modelCache.get(this.metadata.name);
      if (cached) {
        return applyModelFilter(cached, options?.filter);
      }
    }

    try {
      const result: ListModelsResult = {
        models: await this.fetchModels(),
        source: 'remote',
        fetchedAt: Date.now(),
        isComplete: true,
      };

      if (useCache) {
        this.modelCache.set(this.metadata.name, result, this.config.modelsCacheTTL || 3600000);
      }

      return applyModelFilter(result, options?.filter);
    } catch (error) {
      if (options?.forceRefresh) {
        throw error;
      }
      return applyModelFilter(
        {
          models: [...DEFAULT_ANTHROPIC_MODELS],
          source: 'static',
          fetchedAt: Date.now(),
          isComplete: true,
        },
        options?.filter
      );
    }
  }

  /**
   * Forget the cached model list, so the next listModels() call fetches again.
   */
  invalidateModelCache(): AnthropicBackendAdapter {
    this.modelCache.invalidate(this.metadata.name);
    return this;
  }

  /** Read every page of `GET /v1/models`. */
  private async fetchModels(): Promise<AIModel[]> {
    const endpoint = this.config.modelsEndpoint || `${this.baseURL}/models`;
    const models: AIModel[] = [];
    let afterId: string | undefined;

    do {
      const url = safeURL(endpoint);
      url.searchParams.set('limit', '1000');
      if (afterId) {
        url.searchParams.set('after_id', afterId);
      }

      const response = await safeFetch(url.toString(), {
        baseURL: endpoint,
        method: 'GET',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(this.config.timeout || 30000),
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const page = (await response.json()) as AnthropicModelsResponse;
      models.push(...page.data.map((model) => this.transformModel(model)));
      afterId = page.has_more && page.last_id ? page.last_id : undefined;
    } while (afterId);

    return models;
  }

  private transformModel(model: AnthropicModelInfo): AIModel {
    const known = DEFAULT_ANTHROPIC_MODELS.find((entry) => entry.id === model.id);
    const vision = model.capabilities?.image_input?.supported;
    const json = model.capabilities?.structured_outputs?.supported;

    return {
      id: model.id,
      name: model.display_name || model.id,
      ownedBy: 'anthropic',
      ...(known?.description && { description: known.description }),
      capabilities: {
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true,
        supportsJSON: true,
        ...known?.capabilities,
        ...(model.max_tokens && { maxTokens: model.max_tokens }),
        ...(model.max_input_tokens && { contextWindow: model.max_input_tokens }),
        ...(vision !== undefined && { supportsVision: vision }),
        ...(json !== undefined && { supportsJSON: json }),
      },
    };
  }

  // ==========================================================================
  // Private Helper Methods
  // ==========================================================================

  /**
   * Convert IR request to Anthropic format.
   *
   * Public method for testing and debugging - see what will be sent to Anthropic.
   */
  public fromIR(request: IRChatRequest): AnthropicRequest {
    try {
      // The API has a parameter for the system prompt
      const { systemMessages, otherMessages: messages } = extractSystemMessages(request.messages);

      // Convert messages
      const { messages: anthropicMessages } = joinToolResults(
        messages.map((msg) => this.convertMessageToAnthropic(msg))
      );

      // Validate max_tokens is present (required by Anthropic)
      const maxTokens = request.parameters?.maxTokens || 4096;

      // Leave out the sampling params the model would answer with HTTP 400.
      const model = modelOf(request, this.config, DEFAULT_MODEL);
      const sampling = resolveClaudeSampling(request, model, this.metadata.name);

      const {
        disable_parallel_tool_use: oneTool,
        output_config: outputConfig,
        tools: _,
        tool_choice: keptChoice,
        ...fields
      } = this.sendsNativeFields ? nativeFields(request, 'anthropic') : {};
      const keptTools = this.sendsNativeFields ? keptAnthropicTools(request) : [];
      const toolChoice =
        this.convertToolChoice(request.toolChoice) ??
        choiceOfKept(keptChoice as AnthropicRequest['tool_choice'], keptTools);

      // Build Anthropic request
      const anthropicRequest: AnthropicRequest = {
        ...fields,
        model,
        messages: anthropicMessages,
        system: convertSystem(systemMessages),
        cache_control: request.parameters?.custom
          ?.cache_control as AnthropicRequest['cache_control'],
        max_tokens: maxTokens,
        temperature: sampling.temperature,
        top_p: sampling.topP,
        top_k: sampling.topK,
        stop_sequences: request.parameters?.stopSequences
          ? [...request.parameters.stopSequences].slice(0, 4) // Anthropic max is 4
          : undefined,
        stream: request.stream,
        thinking: request.parameters?.custom?.thinking as AnthropicRequest['thinking'],
        metadata:
          request.metadata.custom?.userId !== undefined &&
          (typeof request.metadata.custom.userId === 'string' ||
            typeof request.metadata.custom.userId === 'number')
            ? { user_id: String(request.metadata.custom.userId) }
            : (fields.metadata as AnthropicRequest['metadata']),
        tools: withKeptAnthropicTools(
          request.tools?.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters as unknown as Record<string, unknown>,
            cache_control: anthropicCacheControl(tool),
            ...(this.sendsNativeFields && {
              ...(isStrictTool(tool, 'anthropic') && { strict: true }),
              ...anthropicToolSettings(tool.metadata?.anthropic as object | undefined),
            }),
          })),
          keptTools
        ),
        tool_choice:
          oneTool && toolChoice && toolChoice.type !== 'none'
            ? { ...toolChoice, disable_parallel_tool_use: true }
            : toolChoice,
        output_config: request.responseFormat
          ? {
              ...(outputConfig as object | undefined),
              format: {
                type: 'json_schema',
                schema: request.responseFormat.schema as unknown as Record<string, unknown>,
              },
            }
          : (outputConfig as AnthropicRequest['output_config']),
      };

      return {
        ...anthropicRequest,
        messages: withoutStaleThinking(anthropicRequest, request.messages) as AnthropicMessage[],
      };
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert IR to Anthropic format: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert IR toolChoice to Anthropic tool_choice.
   */
  private convertToolChoice(
    toolChoice: IRChatRequest['toolChoice']
  ): AnthropicRequest['tool_choice'] {
    switch (toolChoice) {
      case undefined:
        return undefined;
      case 'auto':
        return { type: 'auto' };
      case 'required':
        return { type: 'any' };
      case 'none':
        return { type: 'none' };
      default:
        return { type: 'tool', name: toolChoice.name };
    }
  }

  /**
   * Convert Anthropic response to IR format.
   *
   * Public method for testing and debugging - parse Anthropic responses manually.
   */
  public toIR(
    response: AnthropicResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    try {
      // Extract text content from content blocks
      let textContent = '';
      const contentBlocks: MessageContent[] = [];
      const { blocks, metadata } = takeAnthropicThinking(response.content, { serverTools: true });

      for (const block of blocks) {
        if (block.type === 'text') {
          textContent += block.text;
          contentBlocks.push({
            type: 'text',
            text: block.text,
            ...anthropicCitationsToIR(block.citations),
          });
        } else if (block.type === 'tool_use') {
          contentBlocks.push({
            type: 'tool_use',
            id: block.id,
            name: block.name,
            input: block.input,
            ...callDetailsToIR(block),
          });
        }
      }

      // Build message (use simple string if only text, otherwise structured content)
      const firstBlock = contentBlocks[0];
      const answer: IRMessage = {
        role: 'assistant',
        content:
          contentBlocks.length === 1 && firstBlock?.type === 'text' && !firstBlock.providerMetadata
            ? textContent
            : metadata && contentBlocks.length === 0
              ? [{ type: 'text', text: '' }] // Only thinking: an empty list is not valid
              : contentBlocks,
        ...(metadata && { metadata }),
      };
      const message = withAnswerDetails(answer, response);

      // Map stop reason
      const finishReason = this.mapStopReason(response.stop_reason || 'end_turn');

      // Build IR response
      const irResponse: IRChatResponse = {
        message,
        finishReason,
        usage: response.usage && cacheUsageToIR(response.usage, response.usage.output_tokens),
        metadata: {
          ...originalRequest.metadata,
          providerResponseId: response.id, // Anthropic's msg_xxx ID
          provenance: {
            ...originalRequest.metadata.provenance,
            backend: this.metadata.name,
            locality: 'external',
            servedModel: response.model,
            requestedModel: modelOf(originalRequest, this.config, DEFAULT_MODEL),
          },
          custom: {
            ...originalRequest.metadata.custom,
            anthropicMessageId: response.id,
            latencyMs,
            ...(originalRequest.responseFormat ? { responseFormatEnforced: true } : {}),
          },
          warnings: this.withSamplingWarnings(originalRequest),
        },
        raw: response as unknown as Record<string, unknown>,
      };

      return irResponse;
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert Anthropic response to IR: ${error instanceof Error ? error.message : String(error)}`,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Convert IR message to Anthropic message.
   */
  private convertMessageToAnthropic(message: IRMessage): AnthropicMessage {
    // Anthropic only supports user/assistant roles (system handled separately)
    if (message.role === 'system') {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: 'System messages should be extracted before conversion to Anthropic format',
        provenance: {
          backend: this.metadata.name,
        },
      });
    }

    // Convert content
    let content: string | AnthropicContentBlock[];

    if (typeof message.content === 'string') {
      const text = message.content;
      const blocks = this.withOwnBlocks(message, [{ type: 'text', text }]);
      content = blocks.some(({ type }) => type !== 'text') ? blocks : text;
    } else {
      // Convert content blocks
      const blocks = message.content.map((block) => this.convertBlockToAnthropic(block));
      content = this.withOwnBlocks(message, blocks);
    }

    return {
      // Anthropic has no `tool` role: the results of tools are in a user message
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content,
    };
  }

  /** `blocks` with the thinking of the message and the tools that Anthropic ran for it. */
  private withOwnBlocks(
    message: IRMessage,
    blocks: AnthropicContentBlock[]
  ): AnthropicContentBlock[] {
    return restoreAnthropicThinking(message, blocks, {
      serverTools: this.sendsNativeFields,
    }) as AnthropicContentBlock[];
  }

  /** Convert an IR content block, or a part of the result of a tool. */
  private convertBlockToAnthropic(block: MessageContent): AnthropicContentBlock {
    const cache_control = anthropicCacheControl(block);
    return {
      ...this.convertUnmarkedBlock(block),
      ...(cache_control && { cache_control }),
    };
  }

  private convertUnmarkedBlock(rawBlock: MessageContent): AnthropicContentBlock {
    const block = requireResolvedContent(rawBlock, 'anthropic-backend');
    switch (block.type) {
      case 'text': {
        const foreign = foreignAnthropicBlock(block);
        return foreign && (this.sendsNativeFields || !isAnthropicOnlyBlock(foreign))
          ? (foreign as AnthropicContentBlock)
          : { type: 'text', text: block.text, ...anthropicCitationsFromIR(block) };
      }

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

      case 'document': {
        const { source, filename, providerMetadata } = block;
        const { context, citations } = (providerMetadata?.anthropic ?? {}) as Pick<
          Extract<AnthropicContentBlock, { type: 'document' }>,
          'context' | 'citations'
        >;
        return {
          type: 'document',
          source:
            source.type === 'url'
              ? { type: 'url', url: source.url }
              : { type: 'base64', media_type: source.mediaType, data: source.data },
          title: filename,
          context,
          citations,
        };
      }

      case 'audio':
      case 'video':
        // Anthropic has neither
        return { type: 'text', text: contentToNote(block) };

      case 'tool_use':
        return {
          type: 'tool_use',
          id: block.id,
          name: block.name,
          input: block.input,
          ...(this.sendsNativeFields && callDetailsFromIR(block)),
        } as AnthropicContentBlock;

      case 'tool_result':
        return {
          type: 'tool_result',
          tool_use_id: block.toolUseId,
          // The API takes a result without content.
          ...(block.content.length > 0 && {
            content:
              typeof block.content === 'string'
                ? block.content
                : block.content.map((part) => this.convertBlockToAnthropic(part)),
          }),
          ...(block.isError ? { is_error: true } : {}),
          ...(this.sendsNativeFields && toolsetFromIR(block)),
        };

      default:
        // Fallback to text for unsupported types
        return { type: 'text', text: contentToNote(block) };
    }
  }

  /**
   * Map Anthropic stop reason to IR finish reason.
   */
  private mapStopReason(stopReason: string | null): FinishReason {
    switch (stopReason) {
      case 'end_turn':
        return 'stop';
      case 'max_tokens':
        return 'length';
      case 'stop_sequence':
        return 'stop';
      case 'tool_use':
        return 'tool_calls';
      case 'refusal':
        return 'content_filter';
      case 'model_context_window_exceeded':
        return 'length';
      case 'schema_enforcement_failed':
        return 'error';
      // `pause_turn` too: a loop of server tools stopped, and what it has so far is valid. An
      // Anthropic client still gets it, see `withAnswerDetails()`.
      default:
        return 'stop';
    }
  }

  /**
   * Make HTTP request to Anthropic API.
   */
  private async makeRequest(
    request: AnthropicRequest,
    signal?: AbortSignal
  ): Promise<AnthropicResponse> {
    const response = await safeFetch(`${this.baseURL}/messages`, {
      baseURL: this.baseURL,
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(request),
      signal,
    });

    if (!response.ok) {
      throw await httpError(response, { backend: this.metadata.name });
    }

    const data = (await response.json()) as AnthropicResponse;
    return data;
  }

  /**
   * Get HTTP headers for Anthropic API requests.
   */
  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-api-key': this.config.apiKey,
      'anthropic-version': '2023-06-01',
    };

    // Add dangerous browser access header if browserMode is enabled
    if (this.config.browserMode) {
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    }

    // Merge with custom headers (custom headers can override)
    return { ...headers, ...this.config.headers };
  }
}
