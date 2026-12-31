/**
 * Backend Shared Utilities
 *
 * Common utilities shared across all backend adapters to reduce code duplication.
 * These functions handle token estimation, model listing, and filtering.
 *
 * @module
 */

import {
  errorToStreamChunk,
  foreignAnthropicBlock,
  type MediaContent,
  isMediaContent,
  contentToNote,
  localityForBaseURL,
  servedByForBaseURL,
  mediaSourceToUrl,
  parseToolArguments,
  toolResultText,
} from '@johnhenry/aimatey-utils';
import type {
  IRChatRequest,
  IRMessage,
  MessageContent,
  IRStreamChunk,
  StreamDoneChunk,
  FinishReason,
  IRUsage,
  IREmbedRequest,
  IREmbedResponse,
  IRResponseFormat,
  IRWarning,
  AIModel,
  ListModelsResult,
  ToolUseContent,
} from '@johnhenry/aimatey-types';
import {
  AdapterError,
  ProviderError,
  NetworkError,
  StreamError,
  ErrorCode,
} from '@johnhenry/aimatey-errors';
import { connectionErrorCode, httpError, redactorOf, safeFetch } from './safe-fetch.js';

// ============================================================================
// Token Estimation
// ============================================================================

/**
 * Estimate token count for a chat request.
 *
 * Uses a rough heuristic of 4 characters per token, which provides
 * a reasonable approximation across most LLMs.
 *
 * @param request - The IR chat request to estimate tokens for
 * @returns Estimated token count
 *
 * @example
 * ```typescript
 * const tokens = estimateTokens({
 *   messages: [{ role: 'user', content: 'Hello, how are you?' }],
 * });
 * // tokens ≈ 5
 * ```
 */
export function estimateTokens(request: IRChatRequest): number {
  let totalChars = 0;

  for (const message of request.messages) {
    if (typeof message.content === 'string') {
      totalChars += message.content.length;
    } else {
      for (const block of message.content) {
        if (block.type === 'text') {
          totalChars += block.text.length;
        }
      }
    }
  }

  // Rough estimate: 4 characters per token
  return Math.ceil(totalChars / 4);
}

// ============================================================================
// Model Listing Utilities
// ============================================================================

/**
 * Build a ListModelsResult from static model configuration.
 *
 * Converts string model IDs or AIModel objects into a standardized result.
 *
 * @param models - Array of model IDs or AIModel objects
 * @param ownedBy - Default owner for string-only model IDs
 * @returns Standardized ListModelsResult
 *
 * @example
 * ```typescript
 * // With string IDs
 * const result = buildStaticResult(['gpt-4', 'gpt-3.5-turbo'], 'openai');
 *
 * // With AIModel objects
 * const result = buildStaticResult([
 *   { id: 'claude-3-sonnet', name: 'Claude 3 Sonnet', ownedBy: 'anthropic' }
 * ]);
 * ```
 */
export function buildStaticResult(
  models: readonly (string | AIModel)[],
  ownedBy = 'provider'
): ListModelsResult {
  const normalizedModels: AIModel[] = models.map((model) => {
    if (typeof model === 'string') {
      // Convert string ID to AIModel
      return {
        id: model,
        name: model,
        ownedBy,
      };
    }
    return model;
  });

  return {
    models: normalizedModels,
    source: 'static',
    fetchedAt: Date.now(),
    isComplete: true,
  };
}

/**
 * Model capability filter options.
 */
export interface ModelCapabilityFilter {
  /** Filter models that support streaming */
  readonly supportsStreaming?: boolean;
  /** Filter models that support vision/image inputs */
  readonly supportsVision?: boolean;
  /** Filter models that support tool/function calling */
  readonly supportsTools?: boolean;
  /** Filter models that support JSON mode output */
  readonly supportsJSON?: boolean;
}

/**
 * Apply capability filter to a model list result.
 *
 * Filters the models based on their declared capabilities.
 * Models without capability information are included by default.
 *
 * @param result - The model list result to filter
 * @param filter - Optional capability filter criteria
 * @returns Filtered ListModelsResult
 *
 * @example
 * ```typescript
 * const filtered = applyModelFilter(result, {
 *   supportsStreaming: true,
 *   supportsVision: true,
 * });
 * ```
 */
export function applyModelFilter(
  result: ListModelsResult,
  filter?: ModelCapabilityFilter
): ListModelsResult {
  if (!filter) {
    return result;
  }

  const filteredModels = result.models.filter((model) => {
    const capabilities = model.capabilities;

    // If no capabilities info, can't filter - include the model
    if (!capabilities) {
      return true;
    }

    // Check each filter criterion
    if (
      filter.supportsStreaming !== undefined &&
      capabilities.supportsStreaming !== filter.supportsStreaming
    ) {
      return false;
    }

    if (
      filter.supportsVision !== undefined &&
      capabilities.supportsVision !== filter.supportsVision
    ) {
      return false;
    }

    if (filter.supportsTools !== undefined && capabilities.supportsTools !== filter.supportsTools) {
      return false;
    }

    if (filter.supportsJSON !== undefined && capabilities.supportsJSON !== filter.supportsJSON) {
      return false;
    }

    return true;
  });

  return {
    ...result,
    models: filteredModels,
    isComplete: result.isComplete && filteredModels.length === result.models.length,
  };
}

// ============================================================================
// Cost Estimation
// ============================================================================

/**
 * Cost rates per 1 million tokens.
 */
export interface CostRates {
  /** Cost per 1M input tokens */
  inputPer1M: number;
  /** Cost per 1M output tokens */
  outputPer1M: number;
}

/**
 * Estimate request cost based on token counts and provider rates.
 *
 * @param inputTokens - Estimated input token count
 * @param outputTokens - Estimated output token count (defaults to maxTokens or 1000)
 * @param rates - Cost rates per million tokens
 * @returns Estimated cost in USD
 *
 * @example
 * ```typescript
 * const cost = estimateCost(1000, 500, {
 *   inputPer1M: 3.00,  // $3 per 1M input tokens
 *   outputPer1M: 15.00, // $15 per 1M output tokens
 * });
 * // cost ≈ $0.0105
 * ```
 */
export function estimateCost(inputTokens: number, outputTokens: number, rates: CostRates): number {
  const inputCost = (inputTokens / 1_000_000) * rates.inputPer1M;
  const outputCost = (outputTokens / 1_000_000) * rates.outputPer1M;
  return inputCost + outputCost;
}

/**
 * Parse a JSON object string defensively.
 *
 * Used for provider-supplied tool-call arguments, which arrive as JSON text
 * (and, when streamed, may be truncated mid-document). Returns an empty
 * object when the input is empty, malformed, or not a JSON object, so a bad
 * tool-arguments payload degrades to `{}` rather than failing the response.
 */
export interface StreamedToolCall {
  id: string;
  name: string;
  /** Concatenated raw JSON argument fragments. */
  args: string;
  /** Zero-based position of the tool call within the message. */
  index: number;
  /** See `ToolUseContent.providerMetadata`. */
  providerMetadata?: Readonly<Record<string, unknown>>;
}

/**
 * Assemble the final message for a stream's `done` chunk.
 *
 * When tool calls were streamed, the message content is a structured block
 * array: an optional leading text block followed by one `tool_use` block per
 * call (in index order). A call whose arguments are not a JSON object is left out:
 * a tool must not run with input that the model did not send. An adapter reports
 * that as an error, unless the token limit or a content filter cut the answer. Without tool
 * calls the content stays a plain string for backward compatibility.
 */
export function buildStreamDoneMessage(
  text: string,
  toolCalls: readonly StreamedToolCall[]
): IRMessage {
  const calls = [...toolCalls]
    .sort((a, b) => a.index - b.index)
    .flatMap(({ id, name, args, providerMetadata }) => {
      const input = parseToolArguments(args);
      return input
        ? [
            {
              type: 'tool_use' as const,
              id,
              name,
              input,
              ...(providerMetadata && { providerMetadata }),
            },
          ]
        : [];
    });
  return withToolCalls('assistant', text, calls);
}

/** A message with `calls` after the text, or with only the text when there are none. */
function withToolCalls(
  role: 'assistant' | 'user',
  text: string,
  calls: readonly ToolUseContent[]
): IRMessage {
  return {
    role,
    content:
      calls.length > 0 ? [...(text ? [{ type: 'text' as const, text }] : []), ...calls] : text,
  };
}

// ============================================================================
// Tool calling (OpenAI-compatible chat completions)
// ============================================================================

/** Wire-format message for OpenAI-compatible chat completions, including tool turns. */
export interface OpenAICompatWireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content:
    | string
    | null
    | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

/** Wire-format `tools` / `tool_choice` request fields. */
export interface OpenAICompatToolFields {
  tools?: Array<{
    type: 'function';
    function: { name: string; description?: string; parameters: Record<string, unknown> };
  }>;
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
}

/**
 * Map IR tools and toolChoice to the OpenAI-compatible `tools` / `tool_choice` fields.
 * Returns an empty object when the request has no tools.
 */
export function buildOpenAICompatToolFields(request: IRChatRequest): OpenAICompatToolFields {
  if (!request.tools?.length) {
    return {};
  }
  const fields: OpenAICompatToolFields = {
    tools: request.tools.map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters as unknown as Record<string, unknown>,
      },
    })),
  };
  if (request.toolChoice !== undefined) {
    fields.tool_choice =
      typeof request.toolChoice === 'string'
        ? request.toolChoice
        : { type: 'function', function: { name: request.toolChoice.name } };
  }
  return fields;
}

/**
 * Convert one IR message to OpenAI-compatible wire message(s). Tool results become separate
 * `role: 'tool'` messages (one per tool_use id); `tool_use` blocks become the assistant
 * message's `tool_calls`.
 */
export function convertIRMessageToOpenAICompat(
  msg: IRMessage,
  backendName: string
): OpenAICompatWireMessage[] {
  if (typeof msg.content === 'string') {
    return [{ role: msg.role, content: msg.content }];
  }
  const out: OpenAICompatWireMessage[] = [];
  for (const block of msg.content) {
    if (block.type === 'tool_result') {
      out.push({
        role: 'tool',
        tool_call_id: block.toolUseId,
        content: toolResultText(block.content),
      });
    }
  }
  const toolUses = msg.content.filter((block) => block.type === 'tool_use');
  const rest = msg.content.filter(
    (block) => block.type !== 'tool_result' && block.type !== 'tool_use'
  );
  if (rest.length > 0 || toolUses.length > 0) {
    const message: OpenAICompatWireMessage = {
      role: msg.role,
      content: rest.map((block) => {
        if (block.type === 'text') {
          return { type: 'text' as const, text: block.text };
        } else if (block.type === 'image') {
          return {
            type: 'image_url' as const,
            image_url: { url: mediaSourceToUrl(block.source, backendName) },
          };
        }
        return { type: 'text' as const, text: contentToNote(block) };
      }),
    };
    if (toolUses.length > 0) {
      message.tool_calls = toolUses.map((block) => ({
        id: block.id,
        type: 'function' as const,
        function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
      }));
      if (rest.length === 0) {
        message.content = '';
      }
    }
    out.push(message);
  }
  return out;
}

/** Flatten a wire message `content` (string, null or text-part array) to plain text. */
export function openAICompatContentToText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part: { type?: string; text?: string }) => (part.type === 'text' ? part.text : ''))
      .join('');
  }
  return '';
}

/**
 * Build the IR assistant message for a blocking response: plain string content without tool
 * calls, otherwise an optional text block followed by one `tool_use` block per call.
 *
 * Throws when the arguments of a call are not a JSON object, because a tool must not run with
 * input that the model did not send. If the token limit or a content filter cut the answer
 * (`source.finishReason`), the finish reason already says so, and the call is only left out.
 */
export function buildOpenAICompatResponseMessage(
  role: 'assistant' | 'user',
  text: string,
  toolCalls:
    | ReadonlyArray<{ id: string; function: { name: string; arguments?: string | object } }>
    | undefined,
  source: { finishReason?: string | null; backendName?: string; response?: object } = {}
): IRMessage {
  const calls = (toolCalls ?? []).flatMap(({ id, function: { name, arguments: args } }) => {
    const input = parseToolArguments(args);
    if (!input && !isCutShort(source.finishReason)) {
      const { backendName = 'provider', response } = source;
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `${backendName} response cannot be used: ${redactorOf(response).text(invalidToolArguments(name))}`,
        isRetryable: true,
        provenance: { backend: backendName },
      });
    }
    return input ? [{ type: 'tool_use' as const, id, name, input }] : [];
  });
  return withToolCalls(role, text, calls);
}

const invalidToolArguments = (name: string): string =>
  `the arguments of the tool call "${name}" are not a JSON object`;

/** Whether a provider's finish reason says that the token limit or a content filter cut the answer. */
export function isCutShort(finishReason: string | null | undefined): boolean {
  return (
    ['MAX_TOKENS', 'max_tokens'].includes(finishReason ?? '') ||
    ['length', 'content_filter'].includes(mapOpenAICompatFinishReason(finishReason))
  );
}

/**
 * Finish reasons of OpenAI-style APIs, with the ones that only some of them have.
 * Without an entry, a reason counts as `stop`.
 */
const OPENAI_COMPAT_FINISH_REASONS: ReadonlyMap<string, FinishReason> = new Map([
  ['stop', 'stop'],
  ['length', 'length'],
  ['tool_calls', 'tool_calls'],
  ['content_filter', 'content_filter'],
  ['error', 'error'],
  // Mistral
  ['model_length', 'length'],
  // DeepSeek: the system lacked resources; the generation was interrupted
  ['insufficient_system_resource', 'error'],
  ['aborted', 'error'],
  // vLLM: aborted by the client
  ['abort', 'cancelled'],
  // Z.ai
  ['network_error', 'error'],
  ['model_context_window_exceeded', 'length'],
  ['sensitive', 'content_filter'],
]);

/**
 * Map the finish reason of an OpenAI-style API. A reason that says that the answer
 * failed is `error` or `cancelled`; one that is not known is `stop`.
 */
export function mapOpenAICompatFinishReason(reason: string | null | undefined): FinishReason {
  return OPENAI_COMPAT_FINISH_REASONS.get(reason?.toLowerCase() ?? '') ?? 'stop';
}

/** Whether an answer with this finish reason failed, so that it is not complete. */
export function isFailedFinishReason(finishReason: FinishReason): boolean {
  return finishReason === 'error' || finishReason === 'cancelled';
}

/** Whether a finish reason of an OpenAI-style API says that the answer failed. */
function isFailedFinish(reason: string | null | undefined): boolean {
  return isFailedFinishReason(mapOpenAICompatFinishReason(reason));
}

/**
 * The failure for a stream whose finish reason says that the answer failed.
 * `reason` is text of the provider: redact it first.
 */
export function failedFinishFailure(
  backendName: string,
  reason: string,
  partialLength: number
): OpenAICompatSSEFailure {
  return {
    type: 'failure',
    code: ErrorCode.STREAM_INTERRUPTED,
    message: `${backendName} stream was interrupted: the finish reason was "${reason}"`,
    details: { partialLength },
  };
}

/** The text of an error that a provider sent inside a stream. Redact it before use. */
export function streamedErrorText(error: unknown): string {
  if (typeof error === 'string') {
    return error;
  }
  const { message, status } = (error ?? {}) as { message?: unknown; status?: unknown };
  return (
    [message, status].find((text): text is string => typeof text === 'string' && text !== '') ??
    JSON.stringify(error)
  );
}

const STATUS_CODES: ReadonlyMap<number, ErrorCode> = new Map([
  [400, ErrorCode.INVALID_REQUEST],
  [401, ErrorCode.INVALID_API_KEY],
  [403, ErrorCode.INSUFFICIENT_PERMISSIONS],
  [429, ErrorCode.RATE_LIMIT_EXCEEDED],
]);

/**
 * `details` for an error that a provider sent inside a stream: whether it can be
 * retried is the same as for a response with that HTTP status (#377). Empty when
 * `status` is not the number of an HTTP error.
 */
export function streamedErrorDetails(status: unknown): Record<string, unknown> {
  if (typeof status !== 'number' || status < 400 || status >= 600) {
    return {};
  }
  return {
    statusCode: status,
    retryable: status >= 500 || [408, 425, 429].includes(status),
    // The same codes as for a response with that status
    errorCode: STATUS_CODES.get(status) ?? ErrorCode.PROVIDER_ERROR,
  };
}

/**
 * Whether a line of a stream with a JSON object per line carries nothing: it is
 * blank, or a proxy added it, a comment that keeps the connection open or the
 * `[DONE]` of OpenAI.
 */
export function isIdleLine(line: string): boolean {
  return !line.trim() || line.startsWith(':') || /^(data:\s*)?\[DONE\]\s*$/.test(line);
}

/**
 * The failure for a frame of a stream that is not JSON. A part of the answer is
 * missing then, so the stream cannot go on.
 */
export function unreadableFrameFailure(
  backendName: string,
  redactor: ReturnType<typeof redactorOf>,
  parseError: unknown,
  frame: string
): OpenAICompatSSEFailure {
  return {
    type: 'failure',
    code: ErrorCode.STREAM_PARSE_ERROR,
    message: `Failed to parse stream chunk from ${backendName}: ${
      (redactor.unreadable(parseError, frame) as Error).message
    }`,
    details: { data: redactor.text(frame).slice(0, 200) },
  };
}

/** The failure for a finished answer that has a tool call without readable arguments. */
export function invalidToolArgumentsFailure(
  backendName: string,
  toolName: string,
  partialLength: number
): OpenAICompatSSEFailure {
  return {
    type: 'failure',
    code: ErrorCode.STREAM_INTERRUPTED,
    message: `${backendName} stream is incomplete: ${invalidToolArguments(toolName)}`,
    details: { partialLength },
  };
}

/** A streamed `delta.tool_calls[]` fragment. */
export interface ToolCallDelta {
  index?: number;
  id?: string;
  type?: 'function';
  function?: {
    name?: string;
    /** Text; some servers send an object. */ arguments?: string | object;
  };
}

/** The arguments of a tool call as JSON text. */
export function toolArgumentsText(args: unknown): string {
  if (args === undefined || args === null) {
    return '';
  }
  return typeof args === 'string' ? args : JSON.stringify(args);
}

/**
 * Assembles streamed OpenAI-compatible tool-call fragments by `index` (falling back to id /
 * position for providers that omit it), emitting one `tool_use` stream chunk per fragment.
 */
export class ToolCallAssembler {
  private readonly byIndex = new Map<number, StreamedToolCall>();

  /** Accumulated calls, in index order. */
  get calls(): StreamedToolCall[] {
    return [...this.byIndex.values()].sort((a, b) => a.index - b.index);
  }

  get size(): number {
    return this.byIndex.size;
  }

  /** Whether a fragment without a known `index` or `id` starts a new call, or goes on with the last. */
  private startsCall({ id, function: fn }: ToolCallDelta): boolean {
    const last = this.calls.at(-1);
    if (!last || id) {
      return true;
    }
    const complete = last.args.trim() !== '' && parseToolArguments(last.args) !== undefined;
    return !!fn?.name && (fn.name !== last.name || complete);
  }

  ingest(
    deltas: readonly ToolCallDelta[] | undefined,
    nextSequence: () => number
  ): IRStreamChunk[] {
    const chunks: IRStreamChunk[] = [];
    for (const delta of deltas ?? []) {
      let index = delta.index;
      // Some servers send null.
      if (index === undefined || index === null) {
        const known = delta.id ? this.calls.find((call) => call.id === delta.id) : undefined;
        index = known ? known.index : this.startsCall(delta) ? this.size : this.size - 1;
      }
      let call = this.byIndex.get(index);
      if (!call) {
        call = {
          id: delta.id ?? `call_${index}`,
          name: delta.function?.name ?? '',
          args: '',
          index,
        };
        this.byIndex.set(index, call);
      } else {
        if (delta.id) {
          call.id = delta.id;
        }
        if (delta.function?.name) {
          call.name = delta.function.name;
        }
      }
      const inputDelta = toolArgumentsText(delta.function?.arguments);
      call.args += inputDelta;
      chunks.push({
        type: 'tool_use',
        sequence: nextSequence(),
        id: call.id,
        name: call.name,
        inputDelta,
        index: call.index,
      });
    }
    return chunks;
  }
}

// ============================================================================
// Embeddings (OpenAI-compatible)
// ============================================================================

/**
 * Execute an embedding request against an OpenAI-compatible `/embeddings`
 * endpoint (OpenAI, Azure OpenAI, Mistral, Together, Fireworks, DeepInfra,
 * NVIDIA, LM Studio, ...).
 *
 * Providers wrap this with their base URL, headers, and default model; the
 * response is normalized to `IREmbedResponse` with input order preserved.
 */
export async function executeOpenAICompatibleEmbed(options: {
  baseURL: string;
  headers: Record<string, string>;
  request: IREmbedRequest;
  backendName: string;
  defaultModel: string;
  /** Endpoint path relative to baseURL. @default '/embeddings' */
  path?: string;
  signal?: AbortSignal;
}): Promise<IREmbedResponse> {
  const { baseURL, headers, request, backendName, defaultModel, path, signal } = options;

  const model = request.parameters?.model || defaultModel;
  const body: Record<string, unknown> = {
    model,
    input: request.input,
    ...(request.parameters?.dimensions !== undefined && {
      dimensions: request.parameters.dimensions,
    }),
    ...(request.parameters?.user !== undefined && { user: request.parameters.user }),
    ...request.parameters?.custom,
  };

  let response: Response;
  try {
    response = await safeFetch(`${baseURL}${path ?? '/embeddings'}`, {
      baseURL,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    throw new NetworkError({
      code: ErrorCode.NETWORK_ERROR,
      message: `Embedding request failed: ${error instanceof Error ? error.message : String(error)}`,
      provenance: { backend: backendName },
      cause: error instanceof Error ? error : undefined,
    });
  }

  if (!response.ok) {
    throw await httpError(response, { backend: backendName });
  }

  const json = (await response.json()) as {
    data: Array<{ index: number; embedding: number[] }>;
    model?: string;
    usage?: { prompt_tokens?: number; total_tokens?: number };
  };

  const embeddings = [...(json.data ?? [])]
    .sort((a, b) => a.index - b.index)
    .map((item) => ({ index: item.index, vector: item.embedding }));

  return {
    embeddings,
    model: json.model ?? model,
    dimensions: embeddings[0]?.vector.length ?? 0,
    usage: json.usage
      ? {
          promptTokens: json.usage.prompt_tokens ?? 0,
          totalTokens: json.usage.total_tokens ?? json.usage.prompt_tokens ?? 0,
        }
      : undefined,
    metadata: {
      ...request.metadata,
      provenance: {
        ...request.metadata.provenance,
        backend: backendName,
        locality: localityForBaseURL(baseURL),
        servedBy: servedByForBaseURL(baseURL),
      },
    },
    raw: json as unknown as Record<string, unknown>,
  };
}

export function safeParseJSON(text: string | undefined | null): Record<string, unknown> {
  if (!text) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

// ============================================================================
// Structured Output Fallback
// ============================================================================
//
// For backends with no native schema-constrained output mechanism, we emulate
// `IRChatRequest.responseFormat` by appending a schema instruction to the
// prompt and doing a best-effort, local (no network retry) extraction/repair
// of JSON from the plain-text reply. Callers should still validate the
// parsed result against their schema - this is best-effort, not a guarantee.

/**
 * Append a schema-instruction message for backends with no native
 * structured-output mechanism. Returns `messages` unchanged if no
 * `responseFormat` was requested.
 */
export function buildStructuredOutputFallbackMessages(
  messages: readonly IRMessage[],
  responseFormat: IRResponseFormat | undefined
): readonly IRMessage[] {
  if (!responseFormat) {
    return messages;
  }

  const instruction: IRMessage = {
    role: 'system',
    content:
      'Respond with ONLY valid JSON matching this JSON Schema - no prose, no markdown code ' +
      `fences, no explanation before or after the JSON:\n${JSON.stringify(responseFormat.schema)}`,
  };

  return [...messages, instruction];
}

/**
 * Best-effort extraction of a JSON value from a (possibly prose-wrapped)
 * model response, for backends emulating `responseFormat` via prompt
 * injection. Strips markdown code fences, locates the outermost balanced
 * `{...}`/`[...]` span, and tries one repair pass (removing trailing commas)
 * if the initial parse fails.
 *
 * Returns the cleaned JSON text if it parses successfully, otherwise
 * returns `text` unchanged - the caller is responsible for validating
 * whatever comes back.
 */
export function extractStructuredOutputJSON(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced?.[1] ?? text).trim();

  const span = extractBalancedJSONSpan(candidate);
  if (!span) {
    return text;
  }

  if (isValidJSON(span)) {
    return span;
  }

  const repaired = span.replace(/,(\s*[}\]])/g, '$1');
  return isValidJSON(repaired) ? repaired : text;
}

function extractBalancedJSONSpan(text: string): string | undefined {
  const start = text.search(/[{[]/);
  if (start === -1) {
    return undefined;
  }

  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;

  for (let i = start; i < text.length; i++) {
    if (text[i] === open) {
      depth++;
    } else if (text[i] === close) {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return undefined;
}

function isValidJSON(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build the semantic-drift warning for a fallback (non-native)
 * structured-output response, per the IR's warning-tracking convention.
 */
export function buildResponseFormatFallbackWarning(backendName: string): IRWarning {
  return {
    category: 'capability-unsupported',
    severity: 'info',
    message: `${backendName} has no native structured-output mechanism; responseFormat was emulated via prompt injection and best-effort JSON extraction.`,
    field: 'responseFormat',
  };
}

/**
 * Build the semantic-drift warning for a request that included `tools`
 * against a backend with no tool/function-calling mapping. The tools were
 * silently dropped from the outgoing request - this surfaces that instead.
 */
export function buildToolsUnsupportedWarning(backendName: string): IRWarning {
  return {
    category: 'tool-unsupported',
    severity: 'warning',
    message: `${backendName} does not support tool/function calling; the requested tools were dropped from the outgoing request.`,
    field: 'tools',
  };
}

/**
 * The media that a backend sends to its provider; `base64` when it cannot send a URL, or a
 * function when it depends on the format.
 */
export type SentMedia = Partial<
  Record<MediaContent['type'], true | 'base64' | ((source: MediaContent['source']) => boolean)>
> & {
  /** Takes the blocks of the Anthropic API: files by id, and media in the results of tools. */
  readonly anthropic?: true;
  /** Whether it sends this image in the result of a tool, where the others send only text. */
  readonly imageInResult?: (source: MediaContent['source']) => boolean;
  /** The parameters of {@link CHECKED_PARAMETERS} that it sends. Default: the penalties and `stopSequences`. */
  readonly parameters?: readonly CheckedParameter[];
};

/** The type of the image, such as `image/png`, when its data is in the block. */
export const inlineImageType = (source: MediaContent['source']): string | undefined =>
  source.type === 'base64' ? source.mediaType?.split(';')[0]!.trim().toLowerCase() : undefined;

/** Parameters that some backends do not send. `cache_control` is not here: it is only about cost. */
const CHECKED_PARAMETERS = [
  'topK',
  'seed',
  'frequencyPenalty',
  'presencePenalty',
  'user',
  'stopSequences',
  'thinking',
] as const;
type CheckedParameter = (typeof CHECKED_PARAMETERS)[number];

/** Warnings for the parameters that a backend does not send. A penalty of 0 is the same as none. */
function parameterWarnings(
  { parameters }: IRChatRequest,
  backendName: string,
  sent: readonly CheckedParameter[] = ['frequencyPenalty', 'presencePenalty', 'stopSequences']
): IRWarning[] {
  return CHECKED_PARAMETERS.filter((name) => {
    const value = name === 'thinking' ? parameters?.custom?.thinking : parameters?.[name];
    return (
      !sent.includes(name) &&
      value !== undefined &&
      value !== null &&
      !(name.endsWith('Penalty') && value === 0) &&
      !(Array.isArray(value) && value.length === 0) &&
      (value as { type?: unknown }).type !== 'disabled'
    );
  }).map((name) => ({
    category: 'parameter-unsupported',
    severity: 'warning',
    message: `${backendName} does not send '${name}'; it was left out`,
    field: name === 'thinking' ? 'parameters.custom.thinking' : `parameters.${name}`,
    source: backendName,
  }));
}

const isSent = ({ type, source }: MediaContent, sent: SentMedia): boolean => {
  const takes = sent[type];
  return typeof takes === 'function'
    ? takes(source)
    : takes === true || (takes === 'base64' && source.type === 'base64');
};

/** Put a note in the place of the media that a backend does not send. */
export function mediaToNotes(messages: readonly IRMessage[], sent: SentMedia = {}): IRMessage[] {
  return messages.map((message) =>
    typeof message.content === 'string'
      ? message
      : {
          ...message,
          content: message.content.map((block) =>
            isMediaContent(block) && !isSent(block, sent)
              ? { type: 'text' as const, text: contentToNote(block) }
              : block
          ),
        }
  );
}

/** The types of the media in `block` that become a note. */
function notedTypes(block: MessageContent, sent: SentMedia): string[] {
  if (isMediaContent(block)) {
    return isSent(block, sent) ? [] : [block.type];
  }
  if (sent.anthropic) {
    return [];
  }
  if (block.type === 'tool_result' && typeof block.content !== 'string') {
    return block.content.flatMap((part) => {
      if (part.type === 'image' && sent.imageInResult?.(part.source)) {
        return [];
      }
      return isMediaContent(part) ? [`${part.type} in a tool result`] : notedTypes(part, sent);
    });
  }
  const foreign = foreignAnthropicBlock(block);
  return (foreign?.source as { type?: string } | undefined)?.type === 'file'
    ? [`${foreign!.type} by file id`]
    : [];
}

/**
 * The request with warnings for the parameters that are not sent, and for the media that the
 * provider gets only a note about.
 */
export function withMediaWarning(
  request: IRChatRequest,
  backendName: string,
  sent: SentMedia = { image: true }
): IRChatRequest {
  const types = new Set(
    request.messages.flatMap(({ content }) =>
      typeof content === 'string' ? [] : content.flatMap((block) => notedTypes(block, sent))
    )
  );
  const warnings = parameterWarnings(request, backendName, sent.parameters);
  if (types.size > 0) {
    warnings.push({
      category: 'content-type-unsupported',
      severity: 'warning',
      message: `${backendName} cannot send this content (${[...types].join(', ')}); the model only got a note that it was there.`,
      field: 'messages',
      source: backendName,
    });
  }
  if (warnings.length === 0) {
    return request;
  }
  return {
    ...request,
    metadata: {
      ...request.metadata,
      warnings: [...(request.metadata.warnings ?? []), ...warnings],
    },
  };
}

/** Whether there is a call or a result of a tool, which `toolBlocksToText()` would change. */
export const hasToolBlocks = (messages: readonly IRMessage[]): boolean =>
  messages.some(
    ({ content }) =>
      typeof content !== 'string' &&
      content.some(({ type }) => type === 'tool_use' || type === 'tool_result')
  );

/**
 * The warnings of a backend without tools: for the `tools` that it leaves out, and for the
 * calls and results that `toolBlocksToText()` turned into text.
 */
export function buildToolWarnings(request: IRChatRequest, backendName: string): IRWarning[] {
  return [
    ...(request.tools?.length ? [buildToolsUnsupportedWarning(backendName)] : []),
    ...(hasToolBlocks(request.messages)
      ? [
          {
            category: 'tool-unsupported' as const,
            severity: 'warning' as const,
            message: `${backendName} does not support tool/function calling; the tool calls and results in the messages were sent as text.`,
            field: 'messages',
          },
        ]
      : []),
  ];
}

/**
 * Write the tool calls and results of a conversation as text, for a provider without tools.
 * So the model still knows what was asked and found, for example after a fallback from a
 * provider that has them. The results of parallel calls become one message.
 */
export function toolBlocksToText(messages: readonly IRMessage[]): IRMessage[] {
  const names = new Map<string, string>();
  const converted: IRMessage[] = [];
  /** The blocks of the last message, when it was one of the tools. */
  let results: MessageContent[] | undefined;

  for (const message of messages) {
    const role = message.role === 'tool' ? 'user' : message.role;
    if (typeof message.content === 'string') {
      results = undefined;
      converted.push({ ...message, role });
      continue;
    }

    const content = message.content.map((block): MessageContent => {
      if (block.type === 'tool_use') {
        names.set(block.id, block.name);
        return { type: 'text', text: `[Called ${block.name}: ${JSON.stringify(block.input)}]` };
      }
      if (block.type === 'tool_result') {
        const text = toolResultText(block.content);
        const name = names.get(block.toolUseId) ?? 'the tool';
        return {
          type: 'text',
          text: `[${block.isError ? 'Error' : 'Result'} of ${name}: ${text}]`,
        };
      }
      return block;
    });

    if (message.role === 'tool' && results) {
      results.push(...content);
      continue;
    }
    converted.push({ ...message, role, content });
    results = message.role === 'tool' ? content : undefined;
  }
  return converted;
}

// ============================================================================
// Default Model Lists
// ============================================================================

/**
 * Default OpenAI models with capabilities.
 * Updated: 2026-09-11
 */
export const DEFAULT_OPENAI_MODELS: readonly AIModel[] = [
  {
    id: 'gpt-5.6-sol',
    name: 'GPT-5.6 Sol',
    description: 'Flagship reasoning tier of the GPT-5.6 family',
    ownedBy: 'openai',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gpt-5.6-terra',
    name: 'GPT-5.6 Terra',
    description: 'Balanced default tier of the GPT-5.6 family',
    ownedBy: 'openai',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gpt-5.6-luna',
    name: 'GPT-5.6 Luna',
    description: 'Fast, low-cost tier of the GPT-5.6 family',
    ownedBy: 'openai',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gpt-6-astra',
    name: 'GPT-6 Astra',
    description: "OpenAI's flagship model, superseding the GPT-5.6 family",
    ownedBy: 'openai',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1050000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
] as const;

/**
 * Default Anthropic Claude models with capabilities, newest generation first.
 * Updated: 2026-12-24, from https://platform.claude.com/docs/en/models/overview
 */
export const DEFAULT_ANTHROPIC_MODELS: readonly AIModel[] = [
  {
    id: 'claude-fable-5-2',
    name: 'Claude Fable 5.2',
    description: 'For demanding reasoning and long-horizon agentic work',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-opus-5-6',
    name: 'Claude Opus 5.6',
    description: 'For long-running agentic coding and knowledge work',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-sonnet-5-6',
    name: 'Claude Sonnet 5.6',
    description: 'Best combination of speed and intelligence',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-haiku-5-5',
    name: 'Claude Haiku 5.5',
    description: 'For high-volume, latency-sensitive tasks',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-fable-5-1',
    name: 'Claude Fable 5.1',
    description: 'Previous Fable model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    description: 'Previous Opus model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    description: 'Previous Sonnet model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-fable-5',
    name: 'Claude Fable 5',
    description: 'Older Fable model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-opus-5',
    name: 'Claude Opus 5',
    description: 'Older Opus model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-sonnet-5',
    name: 'Claude Sonnet 5',
    description: 'Older Sonnet model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-opus-4-8',
    name: 'Claude Opus 4.8',
    description: 'Last Opus 4.x model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 128000,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-haiku-4-5-20251001',
    name: 'Claude Haiku 4.5',
    description: 'Previous Haiku model, still served',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 64000,
      contextWindow: 200000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'claude-opus-4-5-20251101',
    name: 'Claude Opus 4.5',
    description: 'Deprecated, retires 2027-01-22',
    ownedBy: 'anthropic',
    capabilities: {
      maxTokens: 64000,
      contextWindow: 200000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
] as const;

/**
 * Default AI21 models with capabilities.
 * Updated: 2025-11-30
 * Note: AI21 does not provide a models listing API
 */
export const DEFAULT_AI21_MODELS: readonly AIModel[] = [
  {
    id: 'jamba-1.5-mini',
    name: 'Jamba 1.5 Mini',
    description: 'Most lightweight and efficient model (12B active params)',
    ownedBy: 'ai21',
    capabilities: {
      maxTokens: 4096,
      contextWindow: 256000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'jamba-1.5-large',
    name: 'Jamba 1.5 Large',
    description: 'Most powerful model (94B active params)',
    ownedBy: 'ai21',
    capabilities: {
      maxTokens: 4096,
      contextWindow: 256000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
] as const;

/**
 * Default Gemini models with capabilities.
 * Updated: 2026-09-11
 */
export const DEFAULT_GEMINI_MODELS: readonly AIModel[] = [
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    description: 'Fast multimodal model, successor to 3.5 Flash (priced lower)',
    ownedBy: 'google',
    capabilities: {
      maxTokens: 65536,
      contextWindow: 1048576,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    description: 'Optimized for speed and cost in the 3.5 generation',
    ownedBy: 'google',
    capabilities: {
      maxTokens: 65536,
      contextWindow: 1048576,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gemini-3.5-flash',
    name: 'Gemini 3.5 Flash',
    description: 'Fast multimodal model with 1M context (GA)',
    ownedBy: 'google',
    capabilities: {
      maxTokens: 65536,
      contextWindow: 1048576,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    description: 'Best price-performance for large scale tasks',
    ownedBy: 'google',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    description: 'High-capability model for complex reasoning',
    ownedBy: 'google',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'gemini-3.1-pro',
    name: 'Gemini 3.1 Pro',
    description: 'Most powerful model for agentic workflows and coding',
    ownedBy: 'google',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 1000000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
] as const;

/**
 * Default Cohere models with capabilities.
 * Updated: 2025-11-30
 */
export const DEFAULT_COHERE_MODELS: readonly AIModel[] = [
  {
    id: 'command-r7b',
    name: 'Command R7B',
    description: 'Most cost-effective model (7B params)',
    ownedBy: 'cohere',
    capabilities: {
      maxTokens: 4096,
      contextWindow: 128000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'command-r-08-2024',
    name: 'Command R (Aug 2024)',
    description: 'Optimized for conversational interaction and long context',
    ownedBy: 'cohere',
    capabilities: {
      maxTokens: 4096,
      contextWindow: 128000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'command-r-plus-08-2024',
    name: 'Command R+ (Aug 2024)',
    description: 'Advanced model with enhanced capabilities',
    ownedBy: 'cohere',
    capabilities: {
      maxTokens: 4096,
      contextWindow: 128000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'command-a-03-2025',
    name: 'Command A (Mar 2025)',
    description: 'Most performant model (111B params) with vision support',
    ownedBy: 'cohere',
    capabilities: {
      maxTokens: 4096,
      contextWindow: 256000,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true,
      supportsJSON: true,
    },
  },
] as const;

/**
 * Default Mistral models with capabilities.
 * Updated: 2025-11-30
 */
export const DEFAULT_MISTRAL_MODELS: readonly AIModel[] = [
  {
    id: 'mistral-small-2501',
    name: 'Mistral Small (Jan 2025)',
    description: 'Most affordable for simpler tasks',
    ownedBy: 'mistralai',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 32000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'mistral-medium-2505',
    name: 'Mistral Medium (May 2025)',
    description: 'Balanced performance and cost',
    ownedBy: 'mistralai',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 128000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'mistral-large-2411',
    name: 'Mistral Large 24.11',
    description: 'Advanced dense LLM (123B params) with strong reasoning',
    ownedBy: 'mistralai',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 128000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
  {
    id: 'codestral-2501',
    name: 'Codestral (Jan 2025)',
    description: 'Specialized for code generation and completion',
    ownedBy: 'mistralai',
    capabilities: {
      maxTokens: 8192,
      contextWindow: 32000,
      supportsStreaming: true,
      supportsVision: false,
      supportsTools: true,
      supportsJSON: true,
    },
  },
] as const;

/**
 * The error to throw for one that `execute()` caught, with the codes that streams have too (see
 * {@link caughtErrorChunk}): a `NetworkError` when the provider was not reached or hung up in the
 * answer, a `StreamError` with `STREAM_CANCELLED` when the caller cancelled the request, which is
 * not retryable, else a `ProviderError`, with `PROVIDER_TIMEOUT` for a deadline that passed. When
 * the address is no URL, it is an `AdapterError` with `NETWORK_ERROR` that is not retryable.
 *
 * @param provider The name for the message
 */
export function requestError(
  error: unknown,
  provider: string,
  backend: string,
  signal: AbortSignal | undefined
): AdapterError {
  if (error instanceof AdapterError) {
    return error;
  }
  const chunk = errorToStreamChunk(error, 0, { signal, code: connectionErrorCode(error) });
  const { code, details } = chunk.error;
  const options = {
    message: `${provider} request failed: ${error instanceof Error ? error.message : String(error)}`,
    provenance: { backend },
    cause: error instanceof Error ? error : undefined,
  };
  if (code === ErrorCode.STREAM_CANCELLED) {
    return new StreamError({ ...options, code });
  }
  // Such as an address that is no URL. A `NetworkError` is always retryable.
  if (details?.retryable === false) {
    return new AdapterError({ ...options, code: code as ErrorCode, isRetryable: false });
  }
  if (code === ErrorCode.NETWORK_ERROR || code === ErrorCode.STREAM_INTERRUPTED) {
    return new NetworkError({ ...options, code: ErrorCode.NETWORK_ERROR });
  }
  return new ProviderError({
    ...options,
    code: code === ErrorCode.PROVIDER_TIMEOUT ? code : ErrorCode.PROVIDER_ERROR,
    isRetryable: true,
  });
}

/**
 * The terminal `error` chunk for an error that `executeStream()` caught. A request that got no
 * answer is a `NETWORK_ERROR`, a connection that broke in the answer `STREAM_INTERRUPTED`.
 *
 * @param signal The signal of the caller
 */
export const caughtErrorChunk = (
  error: unknown,
  sequence: number,
  signal: AbortSignal | undefined
): IRStreamChunk =>
  errorToStreamChunk(error, sequence, { signal, code: connectionErrorCode(error) });

// ============================================================================
// OpenAI-compatible SSE reading
// ============================================================================

/** A terminal failure found while reading an OpenAI-style SSE body. */
export interface OpenAICompatSSEFailure {
  readonly type: 'failure';
  readonly code: (typeof ErrorCode)[keyof typeof ErrorCode];
  readonly message: string;
  readonly details: Record<string, unknown>;
}

/** Why a stream that has its finish reason did not end properly. */
type StreamInterruption = NonNullable<StreamDoneChunk['interrupted']>;

/** One event from {@link readOpenAICompatSSE}. */
export type OpenAICompatSSEEvent =
  /** A `data:` line that parsed as JSON and is not an error event. */
  | { readonly type: 'data'; readonly value: unknown; readonly raw: string }
  /**
   * The `data: [DONE]` sentinel. With `interrupted`: a stream that broke when
   * the answer was already complete, or a `[DONE]` after text that came after
   * the last finish reason.
   */
  | { readonly type: 'done'; readonly interrupted?: StreamInterruption }
  | OpenAICompatSSEFailure;

/**
 * How long {@link readOpenAICompatChatSSE} waits in total, after the finish
 * reason, for the usage chunk and the end of the stream. It is long because
 * more text can follow a finish reason after a pause (a gateway that runs a
 * tool between two steps). Only time spent waiting for the provider counts.
 */
export const STREAM_FINISH_GRACE_MS = 30_000;

/**
 * How long to wait for the end of the body after `[DONE]`. Reading up to it
 * lets the connection be used again; nothing more is expected.
 */
export const STREAM_DONE_DRAIN_MS = 50;

type StreamChoice = {
  index?: number;
  delta?: Record<string, unknown> | null;
  finish_reason?: string | null;
};

const isEmpty = (value: unknown): boolean =>
  !value || (typeof value === 'object' && Object.keys(value).length === 0);

/** The fields of a delta that are part of the answer; others (`annotations`, ...) only describe it. */
const ANSWER_FIELDS = [
  'content',
  'refusal',
  'reasoning',
  'reasoning_content',
  'reasoning_details',
  'tool_calls',
  'function_call',
  'audio',
];

/** The parts of a Cohere stream event that say whether the answer is complete. */
type CohereEvent = {
  type: string;
  index?: number;
  delta?: {
    finish_reason?: string;
    message?: { content?: { text?: string }; tool_calls?: ToolCallDelta };
  };
};

/** Whether a choice of a chunk adds to the answer. */
function hasPayload(choice: StreamChoice | undefined): boolean {
  return ANSWER_FIELDS.some((field) => !isEmpty(choice?.delta?.[field]));
}

/**
 * Whether this is a Bun version before 1.3.14. Those send a POST again by
 * themselves when a reused connection is reset, even in the middle of the
 * response, and append the second response to the first body
 * (https://github.com/oven-sh/bun/pull/28708).
 */
function runtimeRepeatsRequests(): boolean {
  const version = (globalThis as { Bun?: { version?: string } }).Bun?.version;
  if (!version) {
    return false;
  }
  const [major = 0, minor = 0, patch = 0] = version.split('.').map((part) => parseInt(part, 10));
  return major < 1 || (major === 1 && (minor < 3 || (minor === 3 && patch < 14)));
}

/**
 * Follows the chunks of one stream to know whether the answer is complete: every
 * choice that started has a finish reason, and nothing was added after it.
 */
class StreamCompletion {
  /** Choices that started and have no finish reason. */
  private readonly open = new Set<number>();
  private readonly tools = new Map<number, ToolCallAssembler>();
  /** The `id` of the chunks so far, and how many in a row had it. */
  private id: unknown;
  private idCount = 0;
  /** Elsewhere another id is no sign of trouble: gateways change it within one answer. */
  private readonly checkRepeats = runtimeRepeatsRequests();
  /** Whether any choice had a finish reason. */
  finishSeen = false;
  /** Whether the answer went on after a finish reason. */
  resumed = false;
  /** Choices whose finish reason said that the token limit or a content filter cut them. */
  private readonly cutShort = new Set<number>();
  textLength = 0;

  get complete(): boolean {
    return this.finishSeen && this.open.size === 0;
  }

  /**
   * The name of a tool call whose arguments are not a JSON object, if there is one.
   * Not in a choice that was cut short: there the finish reason already says so.
   */
  get invalidToolCall(): string | undefined {
    return [...this.tools]
      .filter(([index]) => !this.cutShort.has(index))
      .flatMap(([, assembler]) => assembler.calls)
      .find(({ args }) => !parseToolArguments(args))?.name;
  }

  /**
   * Take in a chunk. False when it belongs to another response than the chunks
   * before it, on a runtime that repeats requests.
   */
  add(value: unknown): boolean {
    const chunk = value as { id?: unknown; type?: unknown; choices?: unknown } | null;
    if (typeof chunk?.type === 'string' && !Array.isArray(chunk.choices)) {
      return this.addCohere(chunk as CohereEvent);
    }
    const choices = Array.isArray(chunk?.choices) ? (chunk.choices as StreamChoice[]) : [];
    if (this.checkRepeats && !this.sameResponse(chunk?.id, choices)) {
      return false;
    }
    for (const choice of choices) {
      const index = choice?.index ?? 0;
      const payload = hasPayload(choice);
      // Known and not open: this choice already had its finish reason.
      if (payload && this.tools.has(index) && !this.open.has(index)) {
        this.resumed = true;
      }
      if (payload || !this.tools.has(index)) {
        this.open.add(index);
      }
      if (!this.tools.has(index)) {
        this.tools.set(index, new ToolCallAssembler());
      }
      if (payload) {
        const { content, tool_calls: calls } = choice.delta ?? {};
        this.textLength += openAICompatContentToText(content).length;
        if (Array.isArray(calls)) {
          this.tools.get(index)?.ingest(calls as ToolCallDelta[], () => 0);
        }
      }
      if (choice?.finish_reason) {
        this.open.delete(index);
        this.finishSeen = true;
        this.finish(index, choice.finish_reason);
      }
    }
    return true;
  }

  /** Note whether the finish reason of a choice says that it was cut. The last one counts. */
  private finish(index: number, reason: string | null | undefined): void {
    if (isCutShort(reason)) {
      this.cutShort.add(index);
    } else {
      this.cutShort.delete(index);
    }
  }

  /** Whether a chunk can belong to the response so far, by its `id`. */
  private sameResponse(id: unknown, choices: StreamChoice[]): boolean {
    if (id && id === this.id) {
      this.idCount++;
    } else if (id && choices.some(hasPayload)) {
      // One id for all chunks is the rule, but some servers make one per chunk.
      if (this.idCount > 1) {
        return false;
      }
      this.id = id;
      this.idCount = 1;
    }
    return true;
  }

  /** Cohere's typed events: `message-end` has the finish reason and comes last. */
  private addCohere({ type, index, delta }: CohereEvent): boolean {
    if (this.checkRepeats && type === 'message-start' && (this.finishSeen || this.open.size > 0)) {
      return false;
    }
    if (type === 'message-end') {
      this.finishSeen = !['ERROR', 'TIMEOUT'].includes(delta?.finish_reason ?? '');
      this.finish(0, delta?.finish_reason);
      this.open.clear();
    } else {
      this.open.add(0);
      const { content, tool_calls: call } = delta?.message ?? {};
      this.textLength += content?.text?.length ?? 0;
      if (call) {
        const tools = this.tools.get(0) ?? new ToolCallAssembler();
        this.tools.set(0, tools);
        tools.ingest([{ ...call, index: index ?? 0 }], () => 0);
      }
    }
    return true;
  }
}

/**
 * `value` with the text of each delta as a string. A Mistral model that thinks sends a list of
 * chunks first, and the last one can have both thinking and the start of the answer. The thinking
 * is left out, like `reasoning_content` of other providers.
 */
function withPlainContent(value: unknown): unknown {
  const choices = (value as { choices?: unknown } | null)?.choices;
  if (!Array.isArray(choices) || !choices.some((c) => Array.isArray(c?.delta?.content))) {
    return value;
  }
  return {
    ...(value as object),
    choices: (choices as StreamChoice[]).map((c) =>
      Array.isArray(c?.delta?.content)
        ? { ...c, delta: { ...c.delta, content: openAICompatContentToText(c.delta.content) } }
        : c
    ),
  };
}

/** `value` without the finish reasons that say that the answer failed, and one of them. */
function dropFailedFinish(value: unknown): { chunk: unknown; failed?: string } {
  const choices = (value as { choices?: unknown } | null)?.choices;
  const failed = Array.isArray(choices)
    ? (choices as StreamChoice[]).find((c) => isFailedFinish(c?.finish_reason))?.finish_reason
    : undefined;
  if (!failed) {
    return { chunk: value };
  }
  return {
    failed,
    chunk: {
      ...(value as object),
      choices: (choices as StreamChoice[]).map((c) =>
        isFailedFinish(c?.finish_reason) ? { ...c, finish_reason: null } : c
      ),
    },
  };
}

/** One read, or undefined when it takes longer than `ms`; the body is then cancelled. */
export async function readWithin(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  ms: number
): Promise<{ done: boolean; value?: Uint8Array } | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = reader.read();
  read.catch(() => {});
  try {
    const result = await Promise.race([
      read,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
    if (!result) {
      void reader.cancel().catch(() => {});
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read an OpenAI-style `text/event-stream` body (`data: {json}` lines ended by
 * `data: [DONE]`) and yield one event per data line. `[DONE]` ends the read.
 *
 * It does the three things every adapter with its own copy of this loop has to
 * get right (#195, #197):
 * - a `data:` line that is not JSON yields a `failure` with
 *   `STREAM_PARSE_ERROR` and ends the read, because the content can no longer
 *   be trusted to be complete;
 * - an in-stream error event (`data: {"error": ...}`) yields a `failure` with
 *   `PROVIDER_ERROR` and the provider's message, and ends the read;
 * - a final line without a trailing newline is still delivered, so a bare
 *   `data: [DONE]` at the end of the body is seen.
 *
 * It does not decide whether a body that simply ends was complete: only the
 * caller knows if it saw a finish reason. After the loop, a caller that got
 * no finish reason should report {@link streamInterruptedFailure}, even when it
 * got `done`: a gateway can send `[DONE]` after losing its upstream.
 *
 * A finish reason that says that the answer failed (`error`, `aborted`,
 * `network_error` ...) is delivered as `null`, and the stream then ends in a
 * `failure` that names it, unless another finish reason follows.
 *
 * Once every choice that started has a finish reason, the answer is complete
 * and only usage should follow. A stream that breaks from there (lost
 * connection, malformed line, error event, or not ended within `graceMs`)
 * yields `done` with `interrupted`, because a retry would pay for the same
 * answer twice. It is still a `failure` when a tool call cannot run (see below),
 * or when the answer had gone on after a finish reason, which
 * shows that the finish reason was not to be trusted. While more of the answer
 * is arriving after a finish reason, the read is as strict as before it, and
 * there is no time limit any more.
 *
 * A stream that ends normally is a `failure` too when the arguments of a tool call
 * are not a JSON object, because a tool must not run with input that the model did
 * not send. If the finish reason of that choice says that the token limit or a
 * content filter cut it, it stays `done`, however the stream ends.
 *
 * By default there is no time limit at all: text that comes after a finish
 * reason and a long pause must not be lost. The caller can abort the request;
 * after a finish reason that also yields `done` with `interrupted`.
 *
 * Lines that do not start with `data:` (comments, `event:`, blank) are skipped.
 * When the generator is closed early or stops on a failure, the body is
 * cancelled, which closes the connection to the provider.
 */
export async function* readOpenAICompatSSE(
  body: { getReader(): ReadableStreamDefaultReader<Uint8Array> },
  backendName: string,
  graceMs = Infinity
): AsyncGenerator<OpenAICompatSSEEvent, void, undefined> {
  const redactor = redactorOf(body);
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const completion = new StreamCompletion();
  let buffer = '';
  let graceLeft = graceMs;
  /** The last finish reason that said that the answer failed. */
  let failedFinish: string | undefined;

  const interruption = (reason: string): OpenAICompatSSEFailure => ({
    type: 'failure',
    code: ErrorCode.STREAM_INTERRUPTED,
    message: `${backendName} stream was interrupted: ${reason}`,
    details: { partialLength: completion.textLength },
  });

  /** The failure for a stream that ended normally after such a finish reason. */
  const failedAnswer = (): OpenAICompatSSEFailure | undefined =>
    failedFinish !== undefined && !completion.complete
      ? failedFinishFailure(backendName, redactor.text(failedFinish), completion.textLength)
      : undefined;

  /** How a break is reported: as a failure, unless the answer is complete. */
  const broken = (failure: OpenAICompatSSEFailure): OpenAICompatSSEEvent =>
    completion.complete && !completion.resumed && completion.invalidToolCall === undefined
      ? { type: 'done', interrupted: { code: failure.code, message: failure.message } }
      : failure;

  /**
   * The failure for a stream that ended normally, but with a tool call that cannot
   * run.
   */
  const unusable = (): OpenAICompatSSEFailure | undefined => {
    const name = completion.invalidToolCall;
    return completion.finishSeen && name !== undefined
      ? invalidToolArgumentsFailure(backendName, redactor.text(name), completion.textLength)
      : undefined;
  };

  try {
    while (true) {
      let result: { done: boolean; value?: Uint8Array } | undefined;
      if (completion.complete) {
        const start = performance.now();
        try {
          const limited = Number.isFinite(graceMs) && !completion.resumed;
          result = await (limited ? readWithin(reader, graceLeft) : reader.read());
        } catch (error) {
          yield broken(interruption(error instanceof Error ? error.message : String(error)));
          return;
        }
        if (!result) {
          yield broken(interruption(`not ended within ${graceMs} ms`));
          return;
        }
        graceLeft = Math.max(0, graceLeft - (performance.now() - start));
      } else {
        result = await reader.read();
      }
      const { done, value } = result;

      let lines: string[];
      if (done) {
        buffer += decoder.decode();
        lines = buffer.trim() ? [buffer] : [];
        buffer = '';
      } else {
        buffer += decoder.decode(value, { stream: true });
        lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
      }

      for (const line of lines) {
        if (!line.startsWith('data:')) {
          continue;
        }
        const data = line.slice(5).trim();
        if (!data) {
          continue;
        }
        if (data === '[DONE]') {
          const { code, message } = interruption('[DONE] came without a finish reason at the end');
          yield failedAnswer() ??
            unusable() ??
            (completion.resumed && !completion.complete
              ? { type: 'done', interrupted: { code, message } }
              : { type: 'done' });
          const until = performance.now() + STREAM_DONE_DRAIN_MS;
          let rest: { done: boolean } | undefined = { done };
          while (rest && !rest.done) {
            rest = await readWithin(reader, Math.max(0, until - performance.now())).catch(
              () => undefined
            );
          }
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch (parseError) {
          // Without a line break after it, it is the start of a frame: the stream was cut.
          yield broken(
            done
              ? interruption('the body ended in the middle of an event')
              : unreadableFrameFailure(backendName, redactor, parseError, data)
          );
          return;
        }

        // Mistral sends the error as the whole event: `{"object":"error","message":...}`.
        const whole = (parsed as { object?: unknown } | null)?.object === 'error';
        const err =
          parsed && typeof parsed === 'object'
            ? (((parsed as { error?: unknown }).error ?? (whole ? parsed : undefined)) as
                | Record<string, unknown>
                | string
                | undefined)
            : undefined;
        if (err) {
          yield broken({
            type: 'failure',
            code: ErrorCode.PROVIDER_ERROR,
            message: `${backendName} stream error: ${redactor.text(streamedErrorText(err))}`,
            details:
              typeof err === 'object'
                ? {
                    ...redactor.value({ type: err.type, code: err.code }),
                    // Without a status it stays what it is for a broken stream: worth a retry.
                    ...(whole && { retryable: true }),
                    ...streamedErrorDetails(err.raw_status_code ?? err.code),
                  }
                : {},
          });
          return;
        }

        const { chunk, failed } = dropFailedFinish(parsed);
        failedFinish = failed ?? failedFinish;
        if (!completion.add(chunk)) {
          yield interruption('another response started in the same stream');
          return;
        }
        yield { type: 'data', value: withPlainContent(chunk), raw: data };
      }

      if (done) {
        const failedEnd = failedAnswer();
        if (failedEnd) {
          yield failedEnd;
          return;
        }
        // A finish reason that was followed by more of the answer, or that not
        // every choice has, does not make a body that just ends complete.
        if (completion.finishSeen && !completion.complete) {
          yield streamInterruptedFailure(backendName, completion.textLength);
          return;
        }
        const failure = unusable();
        if (failure) {
          yield failure;
        }
        return;
      }
    }
  } finally {
    // Close the connection when the consumer stops early; no effect after the end.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** A data event of {@link readOpenAICompatChatSSE}. */
export type OpenAICompatChatSSEEvent = OpenAICompatSSEEvent & {
  /** The stream's token usage, on the event that has the finish reason. */
  readonly usage?: IRUsage;
  /** On the event that has the finish reason: see {@link StreamDoneChunk.interrupted}. */
  readonly interrupted?: StreamInterruption;
};

/**
 * `details` of {@link IRUsage}, with the part of the prompt that was read from the cache, and
 * that was written to it. Nothing when the provider named neither.
 */
export function cacheDetails(read: unknown, written?: unknown): Pick<IRUsage, 'details'> {
  const details = {
    ...(typeof read === 'number' && { cache_read_input_tokens: Math.max(0, read) }),
    ...(typeof written === 'number' && { cache_creation_input_tokens: Math.max(0, written) }),
  };
  return Object.keys(details).length > 0 ? { details } : {};
}

/** {@link cacheDetails} of a `usage` in OpenAI's format, whose `prompt_tokens` has both parts. */
export function promptCacheDetails(usage: object | null | undefined): Pick<IRUsage, 'details'> {
  const { prompt_tokens_details: parts } = (usage ?? {}) as {
    prompt_tokens_details?: {
      cached_tokens?: unknown;
      cache_write_tokens?: unknown;
      /** The name in DashScope */
      cache_creation_input_tokens?: unknown;
    } | null;
  };
  return cacheDetails(
    parts?.cached_tokens,
    parts?.cache_write_tokens ?? parts?.cache_creation_input_tokens
  );
}

/**
 * Token usage of an OpenAI-style chunk, or undefined when it has none. A count
 * that is left out is worked out from the other two, or else 0.
 */
function readOpenAICompatUsage(value: unknown): IRUsage | undefined {
  const usage = (value as { usage?: Record<string, unknown> | null } | null)?.usage;
  const count = (key: string): number | undefined =>
    typeof usage?.[key] === 'number' ? usage[key] : undefined;
  const prompt = count('prompt_tokens');
  const completion = count('completion_tokens');
  const total = count('total_tokens');
  if (prompt === undefined && completion === undefined) {
    return undefined;
  }
  const rest = (known: number | undefined): number =>
    total === undefined ? 0 : Math.max(0, total - (known ?? 0));
  const promptTokens = prompt ?? rest(completion);
  const completionTokens = completion ?? rest(prompt);
  return {
    promptTokens,
    completionTokens,
    totalTokens: total ?? promptTokens + completionTokens,
    ...promptCacheDetails(usage),
  };
}

/**
 * {@link readOpenAICompatSSE} for chat completions, with token usage (#341).
 *
 * Providers send usage with the finish reason, in a later chunk with empty
 * `choices`, or as a running count on every chunk. So the finish reason is held
 * back until `[DONE]` or the end of the body, and is then delivered in one
 * event together with the last usage seen. Everything else in the chunk that
 * had the finish reason is delivered at once. Because of that, a server that
 * never ends the stream is waited for 30 seconds at most, unless more of the
 * answer came after the finish reason.
 */
export async function* readOpenAICompatChatSSE(
  body: { getReader(): ReadableStreamDefaultReader<Uint8Array> },
  backendName: string
): AsyncGenerator<OpenAICompatChatSSEEvent, void, undefined> {
  type Chunk = { choices?: StreamChoice[] } | null;
  let finish: OpenAICompatChatSSEEvent | undefined;
  let usage: IRUsage | undefined;
  let resumed = false;

  for await (const event of readOpenAICompatSSE(body, backendName, STREAM_FINISH_GRACE_MS)) {
    if (event.type === 'failure') {
      yield event;
      return;
    }
    if (event.type === 'done') {
      if (finish) {
        yield {
          ...finish,
          usage,
          ...(event.interrupted && { interrupted: event.interrupted }),
        };
        finish = undefined;
      }
      yield event;
      continue;
    }

    usage = readOpenAICompatUsage(event.value) ?? usage;
    const chunk = event.value as Chunk;
    const choice = chunk?.choices?.[0];
    resumed ||= hasPayload(choice);
    if (!choice?.finish_reason) {
      yield event;
      continue;
    }
    // The first reason counts, unless the answer went on after it.
    if (!finish || resumed) {
      finish = { ...event, value: { ...chunk, choices: [{ ...choice, delta: {} }] } };
    }
    resumed = false;
    yield { ...event, value: { ...chunk, choices: [{ ...choice, finish_reason: null }] } };
  }

  if (finish) {
    yield { ...finish, usage };
  }
}

/**
 * The failure for a body that ended without a finish reason, whether or not it
 * sent `[DONE]`: the output has to be treated as incomplete.
 */
export function streamInterruptedFailure(
  backendName: string,
  partialLength: number
): OpenAICompatSSEFailure {
  return {
    type: 'failure',
    code: ErrorCode.STREAM_INTERRUPTED,
    message: `${backendName} stream ended before completion (no finish_reason)`,
    details: { partialLength },
  };
}

/**
 * The terminal `error` stream chunk for a failure. Unless the failure says itself
 * whether it is `retryable`, that is true only for `STREAM_INTERRUPTED`, matching
 * `StreamError`. A more exact `errorCode` in the details is also the `code`.
 */
export function streamFailureChunk(
  failure: Pick<OpenAICompatSSEFailure, 'code' | 'message' | 'details'>,
  sequence: number
): IRStreamChunk {
  const code = (failure.details.errorCode as ErrorCode | undefined) ?? failure.code;
  const retryable = failure.code === ErrorCode.STREAM_INTERRUPTED;
  return {
    type: 'error',
    sequence,
    error: {
      code,
      message: failure.message,
      details: { retryable, ...failure.details, errorCode: code },
    },
  };
}
