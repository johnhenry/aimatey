/**
 * Mistral Frontend Adapter
 *
 * Pass-through adapter for Mistral format.
 *
 * @module
 */

import type { FrontendAdapter, AdapterMetadata } from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRStreamChunk,
  IRMessage,
  IRUsage,
  MessageContent,
} from '@johnhenry/aimatey-types';
import type { StreamConversionOptions } from '@johnhenry/aimatey-types';
import { resolveServedModel } from '@johnhenry/aimatey-types';
import { AdapterConversionError, ErrorCode } from '@johnhenry/aimatey-errors';
import { cachedTokens, parseToolArguments, urlToSource } from '@johnhenry/aimatey-utils';
import { stopSequencesOf } from '../stop-sequences.js';

// Mistral API Types (defined locally to avoid cross-package type warnings)
/** A tool call of the model. */
export interface MistralToolCall {
  id: string;
  type?: 'function';
  /** Its position, in a stream */
  index?: number;
  /** `arguments` is JSON text. A request may also have the object itself. */
  function: { name: string; arguments: string | Record<string, unknown> };
}

/** A tool that the model can call. */
export interface MistralTool {
  type?: 'function';
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

/**
 * Mistral message structure.
 *
 * Mistral uses a straightforward message format similar to OpenAI with
 * system, user, assistant and tool roles. Content is always a simple string.
 *
 * @see MistralRequest
 */
export interface MistralMessage {
  /** Message role: system, user, assistant, or tool (the result of a call) */
  role: 'system' | 'user' | 'assistant' | 'tool';

  /** Message content as plain text */
  content: string;

  /** Assistant messages: the calls that the model made */
  tool_calls?: MistralToolCall[];

  /** Tool messages: the id of the call that this is the result of */
  tool_call_id?: string;

  /** Tool messages: the name of the tool */
  name?: string;
}

/**
 * Mistral AI API request structure.
 *
 * Follows OpenAI-compatible format with some Mistral-specific features like
 * safe_mode and random_seed. Compatible with Mistral's chat completion endpoint.
 *
 * @see MistralMessage
 * @see MistralResponse
 * @see https://docs.mistral.ai/api/
 *
 * @example
 * ```typescript
 * const request: MistralRequest = {
 *   model: 'mistral-small',
 *   messages: [
 *     { role: 'user', content: 'Hello!' }
 *   ],
 *   temperature: 0.7,
 *   max_tokens: 150
 * };
 * ```
 */
export interface MistralRequest {
  /** Model ID (e.g., 'mistral-small', 'mistral-medium', 'mistral-large') */
  model: string;

  /** Array of conversation messages */
  messages: MistralMessage[];

  /** Sampling temperature 0-1. Higher = more random */
  temperature?: number;

  /** Maximum tokens to generate */
  max_tokens?: number;

  /** Nucleus sampling parameter 0-1 */
  top_p?: number;

  /** Enable streaming responses */
  stream?: boolean;

  /** Enable Mistral's content safety filter */
  safe_mode?: boolean;

  /** Deterministic sampling seed */
  random_seed?: number;

  /** The answer ends before any of these */
  stop?: string | string[];

  /** Tools that the model can call */
  tools?: MistralTool[];

  /** Whether the model calls a tool. `any` and `required` both make it call one. */
  tool_choice?:
    | 'auto'
    | 'none'
    | 'any'
    | 'required'
    | { type?: 'function'; function: { name: string } };
}

/**
 * Mistral AI API response structure.
 *
 * OpenAI-compatible response format with Mistral-specific finish reasons.
 * Includes generated message and token usage statistics.
 *
 * @see MistralRequest
 * @see MistralMessage
 *
 * @example
 * ```typescript
 * const response: MistralResponse = {
 *   id: 'cmpl-123',
 *   object: 'chat.completion',
 *   created: 1677652288,
 *   model: 'mistral-small',
 *   choices: [{
 *     index: 0,
 *     message: {
 *       role: 'assistant',
 *       content: 'Hello! How can I help?'
 *     },
 *     finish_reason: 'stop'
 *   }],
 *   usage: {
 *     prompt_tokens: 10,
 *     completion_tokens: 6,
 *     total_tokens: 16
 *   }
 * };
 * ```
 */
export interface MistralResponse {
  /** Unique completion identifier */
  id: string;

  /** Object type - always 'chat.completion' */
  object: 'chat.completion';

  /** Unix timestamp of creation */
  created: number;

  /** Model used for generation */
  model: string;

  /** Array of completion choices (usually one) */
  choices: Array<{
    /** Choice index */
    index: number;

    /** Generated message */
    message: MistralMessage;

    /** Stop reason: 'stop', 'length', 'model_length', 'tool_calls', 'error', or null */
    finish_reason: 'stop' | 'length' | 'model_length' | 'tool_calls' | 'error' | null;
  }>;

  /** Token usage statistics */
  usage: {
    /** Tokens in prompt */
    prompt_tokens: number;

    /** Tokens in completion */
    completion_tokens: number;

    /** Total tokens used */
    total_tokens: number;

    /** The part of `prompt_tokens` that came from the cache, if the provider named it */
    prompt_tokens_details?: { cached_tokens?: number };
  };
}

/** Mistral's blocks for files, which our type does not have. Others stay as they are. */
function blockToIR(block: MessageContent): MessageContent {
  if (typeof block !== 'object' || block === null) {
    throw new TypeError('a part of `content` must be an object');
  }
  const { type, ...fields } = block as unknown as Record<string, unknown>;
  if (type === 'image_url') {
    // Mistral takes the URL with and without an object around it
    const image = fields.image_url as { url: string } | string | undefined;
    const url = typeof image === 'string' ? image : image?.url;
    return { type: 'image', source: urlToSource(url as string, 'image_url') };
  }
  if (type === 'document_url') {
    const { document_url: url, document_name: filename } = fields;
    return {
      type: 'document',
      source: urlToSource(url as string, 'document_url'),
      ...(typeof filename === 'string' && { filename }),
    };
  }
  return block;
}

/** A message of a request. One without tools is passed on as it is. */
function messageToIR(msg: MistralMessage): IRMessage {
  if (typeof (msg.content ?? '') !== 'string' && !Array.isArray(msg.content)) {
    throw new TypeError('`content` must be a string or a list of parts');
  }
  if (msg.role === 'tool' && msg.tool_call_id) {
    return {
      role: 'tool',
      content: [{ type: 'tool_result', toolUseId: msg.tool_call_id, content: msg.content ?? '' }],
      ...(msg.name && { name: msg.name }),
    };
  }
  // Mistral also takes a list of blocks, which our type does not have.
  const list = (msg.content ?? '') as string | MessageContent[];
  const content = Array.isArray(list) ? list.map(blockToIR) : list;
  if (!msg.tool_calls?.length) {
    return { role: msg.role, content };
  }
  return {
    role: msg.role,
    content: [
      ...(typeof content === 'string' && content ? [{ type: 'text' as const, text: content }] : []),
      ...(Array.isArray(content) ? content : []),
      ...msg.tool_calls.map(({ id, function: call }) => ({
        type: 'tool_use' as const,
        id,
        name: call.name,
        input: parseToolArguments(call.arguments) ?? {},
      })),
    ],
  };
}

/** Mistral has `error` for an answer that did not end well. Null is for a stream that goes on. */
function finishReasonOf(
  // A custom backend may leave it out
  reason: IRChatResponse['finishReason'] | null | undefined
): MistralResponse['choices'][number]['finish_reason'] {
  if (!reason) {
    return null;
  }
  return reason === 'stop' || reason === 'length' || reason === 'tool_calls' ? reason : 'error';
}

/** Mistral only names the part of the prompt that came from the cache. */
function promptDetails(
  usage: Partial<IRUsage>
): Pick<MistralResponse['usage'], 'prompt_tokens_details'> {
  const { read } = cachedTokens(usage);
  return read === undefined ? {} : { prompt_tokens_details: { cached_tokens: read } };
}

function toolCallsOf(content: string | readonly MessageContent[]): MistralToolCall[] {
  return typeof content === 'string'
    ? []
    : content.flatMap((block) =>
        block.type === 'tool_use'
          ? [
              {
                id: block.id,
                type: 'function' as const,
                function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
              },
            ]
          : []
      );
}

export class MistralFrontendAdapter implements FrontendAdapter<MistralRequest, MistralResponse> {
  readonly metadata: AdapterMetadata = {
    name: 'mistral-frontend',
    version: '1.0.0',
    provider: 'Mistral',
    capabilities: {
      streaming: true,
      multiModal: false,
      tools: true,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: false,
    },
  };

  /**
   * The stream is ready for the wire: an HTTP handler must not frame it again.
   * A subclass whose `fromIRStream()` yields anything else sets this to `false`.
   */
  readonly yieldsFramedEvents: boolean = true;

  /**
   * Convert Mistral API request to Universal IR format.
   *
   * This method transforms a Mistral-formatted request into the standardized
   * Intermediate Representation (IR) format. Since Mistral's format is similar
   * to OpenAI and close to IR, this is largely a pass-through adapter with
   * field name mapping (e.g., random_seed → seed).
   *
   * @param request - Mistral API request
   * @returns Promise resolving to IR chat request
   *
   * @example
   * ```typescript
   * const adapter = new MistralFrontendAdapter();
   * const irRequest = await adapter.toIR({
   *   model: 'mistral-small',
   *   messages: [{ role: 'user', content: 'Hello!' }],
   *   temperature: 0.7
   * });
   * ```
   */
  toIR(request: MistralRequest): Promise<IRChatRequest> {
    const { tools, tool_choice: choice } = request;
    let messages: IRMessage[];
    let stopSequences: string[] | undefined;
    try {
      messages = request.messages.map(messageToIR);
      stopSequences = stopSequencesOf(request.stop, 'stop');
    } catch (error) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: `Failed to convert Mistral request to IR: ${error instanceof Error ? error.message : String(error)}`,
        provenance: { frontend: this.metadata.name },
        cause: error instanceof Error ? error : undefined,
      });
    }

    return Promise.resolve({
      messages,
      ...(tools?.length && {
        tools: tools.map(({ function: tool }) => ({
          name: tool.name,
          description: tool.description ?? '',
          parameters: tool.parameters ?? { type: 'object', properties: {} },
        })),
      }),
      ...(choice && {
        toolChoice:
          typeof choice === 'object'
            ? { name: choice.function.name }
            : choice === 'any'
              ? 'required'
              : choice,
      }),
      parameters: {
        model: request.model,
        temperature: request.temperature,
        maxTokens: request.max_tokens,
        topP: request.top_p,
        seed: request.random_seed,
        stopSequences,
      },
      metadata: {
        requestId: `mistral-${Date.now()}`,
        timestamp: Date.now(),
        provenance: { frontend: this.metadata.name },
      },
      stream: request.stream,
    });
  }

  /**
   * Convert Universal IR response back to Mistral API format.
   *
   * This method transforms the standardized IR response into the format
   * expected by Mistral's API. It handles message conversion, finish reason
   * mapping (stop, length, tool_calls), and usage statistics formatting
   * specific to Mistral's response structure.
   *
   * @param response - Universal IR chat response
   * @returns Promise resolving to Mistral API response
   *
   * @example
   * ```typescript
   * const adapter = new MistralFrontendAdapter();
   * const mistralResponse = await adapter.fromIR(irResponse);
   * console.log(mistralResponse.choices[0].message.content);
   * ```
   */
  fromIR(response: IRChatResponse): Promise<MistralResponse> {
    const { content } = response.message;
    const calls = toolCallsOf(content);
    return Promise.resolve({
      id: `mistral-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      // Was `metadata.custom?.model`, which nothing writes onto an `IRChatResponse` -- a dead
      // read that always took the constant fallback, the same defect class as #112.
      model: resolveServedModel(response.metadata.provenance) ?? 'mistral-small',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content:
              typeof content === 'string'
                ? content
                : content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
            ...(calls.length > 0 && { tool_calls: calls }),
          },
          finish_reason: finishReasonOf(response.finishReason),
        },
      ],
      usage: response.usage
        ? {
            prompt_tokens: response.usage.promptTokens,
            completion_tokens: response.usage.completionTokens,
            total_tokens: response.usage.totalTokens,
            ...promptDetails(response.usage),
          }
        : { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });
  }

  /**
   * Convert Universal IR stream to Mistral Server-Sent Events format.
   *
   * This async generator method transforms a stream of IR chunks into
   * Mistral-formatted SSE responses. It yields Server-Sent Event strings
   * with the "data: " prefix containing a `chat.completion.chunk` as JSON. The
   * last one has the `finish_reason`, and the `usage` if the backend gave it.
   * Then comes "data: [DONE]". A stream that fails ends with
   * an error object in Mistral's format (`{"object":"error","message":...}`) instead.
   *
   * Tool calls come whole, in that last event, because Mistral does not send them in
   * parts either. One whose arguments were cut short is left out.
   *
   * @param stream - Universal IR chat stream
   * @param _options - Optional stream conversion options (currently unused)
   * @yields Server-Sent Event formatted strings
   *
   * @example
   * ```typescript
   * const adapter = new MistralFrontendAdapter();
   * for await (const sseData of adapter.fromIRStream(irStream)) {
   *   console.log(sseData); // "data: {...}\n\n" or "data: [DONE]\n\n"
   * }
   * ```
   */
  async *fromIRStream(
    stream: AsyncGenerator<IRStreamChunk>,
    _options?: StreamConversionOptions
  ): AsyncGenerator<string> {
    const calls = new Map<string, { name: string; args: string; index: number }>();
    let head = {
      id: `mistral-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: 'mistral-small',
    };
    let usage: Partial<IRUsage> = {};
    /** Only the first delta has the role. */
    let role: { role?: 'assistant' } = { role: 'assistant' };
    const event = (
      delta: object,
      finish_reason: ReturnType<typeof finishReasonOf> = null,
      more: object = {}
    ): string => {
      const choice = { index: 0, delta: { ...role, ...delta }, finish_reason };
      role = {};
      return `data: ${JSON.stringify({ ...head, choices: [choice], ...more })}\n\n`;
    };

    try {
      for await (const chunk of stream) {
        if (chunk.type === 'start') {
          const { requestId, timestamp, provenance } = chunk.metadata;
          head = {
            ...head,
            id: requestId,
            created: Number.isFinite(timestamp) ? Math.floor(timestamp / 1000) : head.created,
            model: resolveServedModel(provenance) ?? head.model,
          };
        } else if (chunk.type === 'metadata') {
          usage = { ...usage, ...chunk.usage };
        } else if (chunk.type === 'content') {
          yield event({ content: chunk.delta });
        } else if (chunk.type === 'tool_use') {
          const call = calls.get(chunk.id) ?? {
            name: chunk.name,
            args: '',
            index: chunk.index ?? calls.size,
          };
          call.args += chunk.inputDelta ?? '';
          calls.set(chunk.id, call);
        } else if (chunk.type === 'done') {
          const toolCalls = [...calls]
            .sort(([, a], [, b]) => a.index - b.index)
            .flatMap(([id, { name, args }]) =>
              parseToolArguments(args)
                ? [{ id, type: 'function', function: { name, arguments: args.trim() || '{}' } }]
                : []
            )
            .map((call, index) => ({ ...call, index }));
          const hasCalls = toolCalls.length > 0;
          let reason = finishReasonOf(chunk.finishReason);
          if (hasCalls && (reason === 'stop' || reason === null)) {
            reason = 'tool_calls';
          } else if (!hasCalls && reason === 'tool_calls') {
            // All of them were cut short.
            reason = 'length';
          }

          const total = { ...usage, ...chunk.usage };
          const { promptTokens, completionTokens, totalTokens } = total;
          yield event({ content: '', ...(hasCalls && { tool_calls: toolCalls }) }, reason, {
            ...(promptTokens !== undefined &&
              completionTokens !== undefined && {
                usage: {
                  prompt_tokens: promptTokens,
                  completion_tokens: completionTokens,
                  total_tokens: totalTokens ?? promptTokens + completionTokens,
                  ...promptDetails(total),
                },
              }),
          });
          yield `data: [DONE]\n\n`;
        } else if (chunk.type === 'error') {
          const { message, code, details } = chunk.error;
          yield this.streamError(
            message,
            typeof details?.type === 'string' ? details.type : 'api_error',
            typeof details?.code === 'string' ? details.code : code
          );
          return;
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

  private streamError(message: string, type: string, code: string): string {
    return `data: ${JSON.stringify({ object: 'error', message, type, param: null, code })}\n\n`;
  }
}
