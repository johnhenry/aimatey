/**
 * Ollama Backend Adapter
 *
 * Adapts Universal IR to Ollama API.
 * Ollama uses a local server with OpenAI-compatible chat format.
 *
 * @module
 */

import type {
  BackendAdapter,
  BackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type { IREmbedRequest, IREmbedResponse } from '@johnhenry/aimatey-types';
import type { IRDecisionRequest, IRDecisionResponse } from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRStreamChunk,
  IRWarning,
  MessageContent,
  FinishReason,
  ListModelsOptions,
  ListModelsResult,
  AIModel,
} from '@johnhenry/aimatey-types';
import { ProviderError, StreamError, ErrorCode, AdapterError } from '@johnhenry/aimatey-errors';
import {
  contentToNote,
  type MediaContent,
  normalizeSystemMessages,
  createWarning,
  parseToolArguments,
  toolResultText,
} from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import { localityForBaseURL, servedByForBaseURL } from '@johnhenry/aimatey-utils';
import {
  buildStaticResult,
  inlineImageType,
  type SentMedia,
  withMediaWarning,
  applyModelFilter,
  type StreamedToolCall,
  buildStreamDoneMessage,
  buildOpenAICompatResponseMessage,
  invalidToolArgumentsFailure,
  isCutShort,
  streamedErrorText,
  streamFailureChunk,
  streamInterruptedFailure,
  unreadableFrameFailure,
  isIdleLine,
  toolArgumentsText,
  caughtErrorChunk,
  requestError,
} from '../shared.js';
import { modelOf } from '../model-of.js';
import { peekModel } from '../stream-model.js';
import { linkRequest } from '../stream-abort.js';
import { decideViaSystemOne } from '../decisions/systemone-client.js';
import { httpError, redactorOf, safeFetch } from '../safe-fetch.js';

/** The model without one in the request or the configuration. */
const DEFAULT_MODEL = 'llama3.2';

// ============================================================================
// Ollama API Types
// ============================================================================

/** A tool call as Ollama's `/api/chat` sends and accepts it. */
export interface OllamaToolCall {
  /** Present on newer Ollama versions; absent on older ones. */
  id?: string;
  function: {
    /** Position of the call within the message (newer Ollama versions). */
    index?: number;
    name: string;
    /** A JSON OBJECT -- not a JSON string as in OpenAI's wire format. */
    arguments?: Record<string, unknown>;
  };
}

/** A tool definition as Ollama's `/api/chat` accepts it. */
export interface OllamaTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** For models with vision: PNG, JPEG or WebP as base64, without a `data:` prefix. */
  images?: string[];
  /** Assistant messages: the tool calls the model made. */
  tool_calls?: OllamaToolCall[];
  /** `role: 'tool'` messages: the tool the result belongs to (Ollama >= 0.4). */
  tool_name?: string;
}

export interface OllamaRequest {
  model: string;
  messages: OllamaMessage[];
  tools?: OllamaTool[];
  /** JSON Schema object that constrains the output (Ollama >= 0.5), or `'json'`. */
  format?: 'json' | Record<string, unknown>;
  options?: {
    temperature?: number;
    top_p?: number;
    top_k?: number;
    num_predict?: number;
    stop?: string[];
    seed?: number;
    frequency_penalty?: number;
    presence_penalty?: number;
    /** Ollama's own repetition penalty, from `parameters.custom.repeatPenalty`. */
    repeat_penalty?: number;
  };
  stream?: boolean;
}

export interface OllamaResponse {
  model: string;
  created_at: string;
  message: OllamaMessage;
  done: boolean;
  done_reason?: string;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
  /** A failure in the middle of a stream. */
  error?: string | { message?: string };
}

// ============================================================================
// Decision models
// ============================================================================

/**
 * Model families Ollama serves through `/v1/systemone` (typed-decision
 * models, not chat models). Ollama's `/api/tags` carries no "this is a
 * decision model" flag -- `details.family` is the backbone architecture
 * (`qwen35` for both nimble and tev1, indistinguishable from a chat qwen3.5)
 * -- so detection is by name. Extend this list as new decision models land
 * on ollama.com.
 */
export const OLLAMA_DECISION_MODEL_FAMILIES: readonly string[] = [
  'nimble',
  'tev1',
  'kev',
  'clef',
  'strands-decider',
  'laya',
];

const DECISION_MODEL_RE = new RegExp(
  `(^|[^a-z0-9])(${OLLAMA_DECISION_MODEL_FAMILIES.join('|')})($|[^a-z])`
);

/**
 * Whether an Ollama model is a typed-decision model, judged by its name
 * (`nimble:latest`, `tev1:0.8b`, `library/kev:4b`) or, for a re-tagged
 * model, by its GGUF `parent_model` (`Bespoke-Nimble-9B-...gguf`). The
 * match must start at a word boundary so `monkey` does not read as `kev`.
 */
export function isOllamaDecisionModel(name: string, parentModel?: string): boolean {
  const base = name.split(':')[0]!.split('/').pop()!.toLowerCase();
  return (
    DECISION_MODEL_RE.test(base) ||
    (parentModel !== undefined && DECISION_MODEL_RE.test(parentModel.toLowerCase()))
  );
}

/** The finish reason for a `done_reason`. Ollama has no own one for tool calls. */
function mapDoneReason(reason: string | undefined, hasToolCalls: boolean): FinishReason {
  if (reason === 'length') {
    return 'length';
  }
  return hasToolCalls ? 'tool_calls' : 'stop';
}

/** What Ollama reads. It takes no URLs. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

const takesImage = (source: MediaContent['source']): boolean =>
  IMAGE_TYPES.has(inlineImageType(source) ?? '');

const SENT_MEDIA: SentMedia = {
  image: takesImage,
  parameters: ['topK', 'seed', 'frequencyPenalty', 'presencePenalty', 'stopSequences'],
};

// ============================================================================
// Ollama Backend Adapter
// ============================================================================

/**
 * Id for a tool call Ollama did not label. Older Ollama versions send no
 * `id`; the IR needs one to pair a `tool_result` with its `tool_use`. The id
 * is `call_<index>` -- deterministic, so replaying a recorded response yields
 * identical ids -- where `index` is the call's position in the assistant
 * message (across stream chunks too). Ids are unique within a turn, not
 * across turns; Ollama itself never reads them back.
 */
function generateToolCallId(index: number): string {
  return `call_${index}`;
}

export class OllamaBackendAdapter implements BackendAdapter<OllamaRequest, OllamaResponse> {
  readonly metadata: AdapterMetadata;
  private readonly config: BackendAdapterConfig;
  private readonly baseURL: string;

  constructor(config: BackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'http://localhost:11434';
    this.metadata = {
      name: 'ollama-backend',
      version: '1.0.0',
      provider: 'Ollama',
      capabilities: {
        // Typed decisions via `/v1/systemone` (Ollama >= 0.35); limits are
        // Ollama's documented ones: 64 questions, 255 options, 2-26 levels.
        decisions: true,
        decisionModels: ['nimble', 'tev1'],
        decisionTypes: ['choice', 'score', 'noul'],
        decisionImages: true,
        decisionLimits: { maxQuestions: 64, maxChoiceOptions: 255, maxScoreLevels: 26 },
        streaming: true,
        multiModal: true, // With models that have vision
        // `tools` / `tool_calls` on `/api/chat`. Models that lack tool support
        // make Ollama answer HTTP 400 ("does not support tools"), which is
        // surfaced as the usual provider error.
        tools: true,
        // `format` on `/api/chat` takes a JSON Schema (Ollama >= 0.5).
        structuredOutput: 'native',
        embeddings: true,
        maxContextTokens: 4096, // Varies by model
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: true,
        supportsSeed: true,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
      },
      config: { baseURL: this.baseURL },
    };
  }

  /**
   * Generate embeddings via Ollama's /api/embed endpoint.
   */
  async embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    const model = request.parameters?.model || this.config.defaultModel || 'nomic-embed-text';
    const inputs = typeof request.input === 'string' ? [request.input] : [...request.input];

    const response = await safeFetch(`${this.baseURL}/api/embed`, {
      baseURL: this.baseURL,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: inputs, truncate: request.parameters?.truncate }),
      signal,
    });

    if (!response.ok) {
      throw await httpError(response, { backend: this.metadata.name });
    }

    const json = (await response.json()) as {
      model?: string;
      embeddings: number[][];
      prompt_eval_count?: number;
    };

    const embeddings = json.embeddings.map((vector, index) => ({ index, vector }));

    return {
      embeddings,
      model: json.model ?? model,
      dimensions: embeddings[0]?.vector.length ?? 0,
      usage:
        json.prompt_eval_count !== undefined
          ? { promptTokens: json.prompt_eval_count, totalTokens: json.prompt_eval_count }
          : undefined,
      metadata: {
        ...request.metadata,
        provenance: {
          ...request.metadata.provenance,
          backend: this.metadata.name,
          locality: localityForBaseURL(this.baseURL),
          servedBy: servedByForBaseURL(this.baseURL),
        },
      },
      raw: json as unknown as Record<string, unknown>,
    };
  }

  /**
   * Answer a typed-decision request via Ollama's `/v1/systemone`.
   *
   * Needs a decision model (`nimble`, `tev1`, ... -- see
   * {@link isOllamaDecisionModel}); defaults to `nimble`. Images go through
   * as base64 only: a `url` image source throws a `ProviderError` rather
   * than being silently dropped, because Ollama does not fetch URLs and a
   * decision made without the image the caller sent would be a wrong answer
   * to a different question. `parameters.custom.keepAlive` becomes
   * `keep_alive`. Decision calls are slow on CPU (nimble is ~2 minutes), so
   * pass a `signal` to bound them. Node's `fetch` itself gives up on a
   * response that sends no headers for 5 minutes, which a cold load of a
   * large model on CPU can exceed.
   */
  decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
    return decideViaSystemOne(request, {
      url: `${this.baseURL}/v1/systemone`,
      baseURL: this.baseURL,
      dialect: 'systemone',
      model: request.parameters?.model || this.config.defaultModel || 'nimble',
      sendImages: true,
      headers: this.config.headers,
      signal,
      backendName: this.metadata.name,
      locality: localityForBaseURL(this.baseURL),
      servedBy: servedByForBaseURL(this.baseURL),
    });
  }

  /** Local inference is free. */
  estimateDecisionCost(_request: IRDecisionRequest): Promise<number | null> {
    return Promise.resolve(0);
  }

  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, SENT_MEDIA);
    let model: string | undefined;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const ollamaRequest = this.fromIR(request);
      model = ollamaRequest.model;
      ollamaRequest.stream = false; // Explicitly disable streaming for non-streaming requests
      const startTime = Date.now();

      const response = await safeFetch(`${this.baseURL}/api/chat`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.config.headers },
        body: JSON.stringify(ollamaRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw (
          this.loadingFromResponse(response, errorBody) ??
          (await httpError(response, { backend: this.metadata.name }, errorBody))
        );
      }

      const data = (await response.json()) as OllamaResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      if (error instanceof AdapterError) {
        throw error;
      }
      const warming = await this.loadingFromDeadline(error, link.signal, model);
      if (warming) {
        throw warming;
      }
      throw requestError(error, 'Ollama', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, SENT_MEDIA);
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    let model: string | undefined;
    try {
      const ollamaRequest = this.fromIR(request);
      model = ollamaRequest.model;
      ollamaRequest.stream = true;

      // Get effective streaming configuration
      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(`${this.baseURL}/api/chat`, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.config.headers },
        body: JSON.stringify(ollamaRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw (
          this.loadingFromResponse(response, errorBody) ??
          (await httpError(response, { backend: this.metadata.name }, errorBody))
        );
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
            locality: localityForBaseURL(this.baseURL),
            servedBy: servedByForBaseURL(this.baseURL),
            servedModel: answer.model,
            requestedModel: modelOf(request, this.config, DEFAULT_MODEL),
          },
          warnings: this.withToolChoiceWarnings(request),
        },
      };

      // Ollama delivers each tool call whole (arguments is a finished object),
      // so every call becomes a single `tool_use` chunk carrying the complete
      // JSON in `inputDelta` rather than incremental fragments.
      const toolCalls: StreamedToolCall[] = [];

      const reader = answer.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // Sequence number of the `done` chunk, once it was sent.
      let doneAt: number | undefined;
      let contentBuffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          // At the end of the body, a last line without a newline is read too.
          buffer = done ? '' : lines.pop() || '';

          for (const line of lines) {
            if (isIdleLine(line)) {
              continue;
            }

            let chunk: OllamaResponse;
            try {
              chunk = JSON.parse(line) as OllamaResponse;
            } catch (parseError) {
              // At the end of the body it is the start of a frame: the stream was cut.
              if (done || doneAt !== undefined) {
                continue;
              }
              yield streamFailureChunk(
                unreadableFrameFailure(this.metadata.name, redactorOf(response), parseError, line),
                sequence++
              );
              return;
            }

            try {
              if (chunk.error && doneAt === undefined) {
                yield streamFailureChunk(
                  {
                    code: ErrorCode.PROVIDER_ERROR,
                    message: `${this.metadata.name} stream error: ${redactorOf(response).text(streamedErrorText(chunk.error))}`,
                    details: {},
                  },
                  sequence++
                );
                return;
              }

              if (chunk.message?.content) {
                contentBuffer += chunk.message.content;

                // Build content chunk with optional accumulated field
                const contentChunk: IRStreamChunk = {
                  type: 'content',
                  sequence: sequence++,
                  delta: chunk.message.content,
                  role: 'assistant',
                };

                // Add accumulated field if configured
                if (includeBoth) {
                  (contentChunk as any).accumulated = contentBuffer;
                }

                yield contentChunk;
              }

              for (const call of chunk.message?.tool_calls ?? []) {
                const index = toolCalls.length;
                const toolCall: StreamedToolCall = {
                  id: call.id ?? generateToolCallId(index),
                  name: call.function.name,
                  args: toolArgumentsText(call.function.arguments ?? {}),
                  index,
                };
                toolCalls.push(toolCall);
                yield {
                  type: 'tool_use',
                  sequence: sequence++,
                  id: toolCall.id,
                  name: toolCall.name,
                  inputDelta: toolCall.args,
                  index,
                };
              }

              if (chunk.done) {
                const invalid = toolCalls.find(({ args }) => !parseToolArguments(args));
                if (invalid && !isCutShort(chunk.done_reason)) {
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
                const message: IRMessage = buildStreamDoneMessage(contentBuffer, toolCalls);
                doneAt = sequence;
                yield {
                  type: 'done',
                  sequence: sequence++,
                  finishReason: mapDoneReason(chunk.done_reason, toolCalls.length > 0),
                  usage:
                    chunk.prompt_eval_count && chunk.eval_count
                      ? {
                          promptTokens: chunk.prompt_eval_count,
                          completionTokens: chunk.eval_count,
                          totalTokens: chunk.prompt_eval_count + chunk.eval_count,
                        }
                      : undefined,
                  message,
                };
              }
            } catch (parseError) {
              const redactor = redactorOf(response);
              console.warn(
                'Failed to read Ollama JSONL chunk:',
                redactor.text(line),
                redactor.unreadable(parseError, line)
              );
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
      // A warm-up is reported under its own code so the router can tell it from a fault.
      const warming =
        error instanceof ProviderError && error.code === ErrorCode.MODEL_LOADING
          ? error
          : await this.loadingFromDeadline(error, link.signal, model);
      yield caughtErrorChunk(warming ?? error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /**
   * A 503 whose body says the runner is loading a model: a warm-up, not a fault.
   * Ollama answers `llm server loading model` while a model is being brought
   * into memory. Any other 503 (`server busy`, ...) stays an ordinary failure.
   */
  private loadingFromResponse(response: Response, body: string): ProviderError | undefined {
    if (response.status !== 503 || !/loading model|model is loading/i.test(body)) {
      return undefined;
    }
    return new ProviderError({
      code: ErrorCode.MODEL_LOADING,
      message: `Ollama is loading model into memory: ${redactorOf(response).text(body.trim()).slice(0, 200)}`,
      isRetryable: true,
      provenance: { backend: this.metadata.name },
    });
  }

  /**
   * A request that outlived its *deadline* while Ollama was still bringing the
   * model into memory. Ollama does not answer while it loads; the request just
   * blocks, and a 40 s first token on a 7B model looks exactly like a hung one.
   * `/api/ps` lists what is resident, so when a deadline expires (a
   * `TimeoutError` -- the caller's own cancel is an `AbortError` and is never
   * relabelled) and the model is not on that list, the request died during the
   * load. If the list cannot be read the failure is left as it is: no guessing.
   */
  private async loadingFromDeadline(
    error: unknown,
    signal: AbortSignal | undefined,
    model: string | undefined
  ): Promise<ProviderError | undefined> {
    const expired =
      (error as { name?: string } | undefined)?.name === 'TimeoutError' ||
      (signal?.reason as { name?: string } | undefined)?.name === 'TimeoutError';
    if (!expired || !model) {
      return undefined;
    }

    try {
      const response = await safeFetch(`${this.baseURL}/api/ps`, {
        baseURL: this.baseURL,
        headers: this.config.headers,
        signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) {
        return undefined;
      }
      const body = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
      if (!Array.isArray(body.models)) {
        return undefined;
      }
      const tagged = (name: string): string => (name.includes(':') ? name : `${name}:latest`);
      const resident = body.models.some((m) =>
        [m.name, m.model].some((n) => typeof n === 'string' && tagged(n) === tagged(model))
      );
      if (resident) {
        return undefined;
      }
    } catch {
      return undefined;
    }

    return new ProviderError({
      code: ErrorCode.MODEL_LOADING,
      message: `Ollama did not answer before the deadline and '${model}' is not yet loaded; it is probably still loading`,
      isRetryable: true,
      provenance: { backend: this.metadata.name },
      cause: error instanceof Error ? error : undefined,
    });
  }

  async healthCheck(): Promise<boolean> {
    try {
      const response = await safeFetch(`${this.baseURL}/api/tags`, {
        baseURL: this.baseURL,
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  estimateCost(_request: IRChatRequest): Promise<number | null> {
    return Promise.resolve(0); // Ollama is free (local)
  }

  /**
   * Convert IR request to Ollama format.
   *
   * Public method for testing and debugging - see what will be sent to Ollama.
   */
  public fromIR(request: IRChatRequest): OllamaRequest {
    const { messages } = normalizeSystemMessages(
      request.messages,
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const ollamaMessages = this.convertMessages(messages);
    // `toolChoice: 'none'` is honoured by not offering the tools at all.
    const offerTools =
      request.tools && request.tools.length > 0 && request.toolChoice !== 'none'
        ? request.tools
        : undefined;

    const repeatPenalty = request.parameters?.custom?.repeatPenalty;

    return {
      model: modelOf(request, this.config, DEFAULT_MODEL),
      messages: ollamaMessages,
      ...(request.responseFormat
        ? { format: request.responseFormat.schema as unknown as Record<string, unknown> }
        : {}),
      ...(offerTools
        ? {
            tools: offerTools.map((tool) => ({
              type: 'function' as const,
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters as unknown as Record<string, unknown>,
              },
            })),
          }
        : {}),
      options: {
        temperature: request.parameters?.temperature,
        top_p: request.parameters?.topP,
        top_k: request.parameters?.topK,
        num_predict: request.parameters?.maxTokens,
        stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
        seed: request.parameters?.seed,
        frequency_penalty: request.parameters?.frequencyPenalty,
        presence_penalty: request.parameters?.presencePenalty,
        repeat_penalty: typeof repeatPenalty === 'number' ? repeatPenalty : undefined,
      },
      stream: request.stream,
    };
  }

  /**
   * Convert IR messages to Ollama messages.
   *
   * - `tool_use` blocks become the assistant message's `tool_calls`
   *   (`arguments` stays an object).
   * - Each `tool_result` block becomes its own `role: 'tool'` message; the
   *   `tool_name` is resolved from the matching earlier `tool_use` id when
   *   there is one (Ollama >= 0.4 uses it, older versions ignore it).
   * - The text of the rest is joined, images go in `images`, and what Ollama does not take,
   *   such as an image by URL, becomes a note in the text.
   */
  private convertMessages(messages: readonly IRMessage[]): OllamaMessage[] {
    const toolNames = new Map<string, string>();
    const out: OllamaMessage[] = [];

    for (const msg of messages) {
      if (typeof msg.content === 'string') {
        out.push({ role: msg.role, content: msg.content });
        continue;
      }

      const contentOf = (
        blocks: readonly MessageContent[]
      ): Pick<OllamaMessage, 'content' | 'images'> => {
        const images = blocks.flatMap((c) =>
          c.type === 'image' && c.source.type === 'base64' && takesImage(c.source)
            ? [c.source.data]
            : []
        );
        return {
          content: blocks
            .filter((c) => !(c.type === 'image' && takesImage(c.source)))
            .map(contentToNote)
            .join(''),
          ...(images.length > 0 && { images }),
        };
      };

      const toolUses = msg.content.filter((c) => c.type === 'tool_use');
      const toolResults = msg.content.filter((c) => c.type === 'tool_result');
      const rest = msg.content.filter((c) => c.type !== 'tool_use' && c.type !== 'tool_result');

      for (const use of toolUses) {
        toolNames.set(use.id, use.name);
      }

      for (const result of toolResults) {
        const toolName = toolNames.get(result.toolUseId);
        out.push({
          role: 'tool',
          content: toolResultText(result.content),
          ...(toolName ? { tool_name: toolName } : {}),
        });
      }

      if (toolUses.length > 0) {
        out.push({
          role: 'assistant',
          ...contentOf(rest),
          tool_calls: toolUses.map((use) => ({
            function: { name: use.name, arguments: { ...use.input } },
          })),
        });
      } else if (rest.length > 0 || toolResults.length === 0) {
        out.push({ role: msg.role, ...contentOf(rest) });
      }
    }

    return out;
  }

  /**
   * `parameter-unsupported` warnings for the part of `toolChoice` Ollama has
   * no wire equivalent for (`'required'` and a forced `{ name }`); `'auto'`
   * is Ollama's behaviour and `'none'` is honoured by omitting the tools.
   */
  private withToolChoiceWarnings(request: IRChatRequest): IRWarning[] | undefined {
    const existing = request.metadata.warnings;
    const choice = request.toolChoice;
    if (!request.tools?.length || choice === undefined || choice === 'auto' || choice === 'none') {
      return existing ? [...existing] : undefined;
    }
    return [
      ...(existing ?? []),
      createWarning(
        'parameter-unsupported',
        `Ollama's /api/chat has no tool_choice; toolChoice ${
          typeof choice === 'string' ? `'${choice}'` : `{ name: '${choice.name}' }`
        } was not forwarded and the model decides whether to call a tool.`,
        { field: 'toolChoice', source: this.metadata.name }
      ),
    ];
  }

  /**
   * Convert Ollama response to IR format.
   *
   * Public method for testing and debugging - parse Ollama responses manually.
   */
  public toIR(
    response: OllamaResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    const content = response.message.content;
    const toolCalls = response.message.tool_calls ?? [];
    const message = buildOpenAICompatResponseMessage(
      'assistant',
      content,
      toolCalls.map((call, index) => ({ ...call, id: call.id ?? generateToolCallId(index) })),
      { finishReason: response.done_reason, backendName: this.metadata.name, response }
    );
    const finishReason = mapDoneReason(response.done_reason, toolCalls.length > 0);

    return {
      message,
      finishReason,
      usage:
        response.prompt_eval_count && response.eval_count
          ? {
              promptTokens: response.prompt_eval_count,
              completionTokens: response.eval_count,
              totalTokens: response.prompt_eval_count + response.eval_count,
            }
          : undefined,
      metadata: {
        ...originalRequest.metadata,
        providerResponseId: undefined, // Ollama does not provide a response ID
        provenance: {
          ...originalRequest.metadata.provenance,
          backend: this.metadata.name,
          locality: localityForBaseURL(this.baseURL),
          servedBy: servedByForBaseURL(this.baseURL),
          servedModel: response.model,
          requestedModel: modelOf(originalRequest, this.config, DEFAULT_MODEL),
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs,
          ...(originalRequest.responseFormat ? { responseFormatEnforced: true } : {}),
        },
        warnings: this.withToolChoiceWarnings(originalRequest),
      },
      raw: response as unknown as Record<string, unknown>,
    };
  }

  /**
   * List locally available models from Ollama.
   *
   * Priority order:
   * 1. Static config override (this.config.models)
   * 2. API fetch (http://localhost:11434/api/tags)
   * 3. Empty array (Ollama not running or no models installed)
   *
   * Note: Unlike cloud providers, Ollama models are local and dynamic.
   * No caching or fallback list - always fetches fresh from local server.
   *
   * @param options - Optional filter settings
   * @returns Promise resolving to list of locally installed models
   */
  async listModels(options?: ListModelsOptions): Promise<ListModelsResult> {
    try {
      // 1. Check static config override first
      if (this.config.models) {
        return buildStaticResult(this.config.models, 'ollama');
      }

      // 2. Fetch from Ollama local API
      const response = await safeFetch(`${this.baseURL}/api/tags`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: { 'Content-Type': 'application/json', ...this.config.headers },
        signal: AbortSignal.timeout(this.config.timeout || 5000),
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as { models: any[] };

      // 3. Transform to AIModel format
      const models = data.models.map((model) => this.transformOllamaModel(model));

      // 4. Build result
      const result: ListModelsResult = {
        models,
        source: 'remote',
        fetchedAt: Date.now(),
        isComplete: true,
      };

      // 5. Apply filter if requested
      return applyModelFilter(result, options?.filter);
    } catch {
      // 6. Return empty list if Ollama not running or error
      // No fallback models for Ollama since it's dynamic/local
      const result: ListModelsResult = {
        models: [],
        source: 'static',
        fetchedAt: Date.now(),
        isComplete: true,
      };
      return applyModelFilter(result, options?.filter);
    }
  }

  /**
   * Transform Ollama API model to AIModel format.
   */
  private transformOllamaModel(model: any): AIModel {
    // Parse parameter size from details (e.g., "3B", "7B", "13B")
    const paramSize = model.details?.parameter_size || 'unknown';

    if (isOllamaDecisionModel(model.name, model.details?.parent_model)) {
      return {
        id: model.name,
        name: model.name,
        description: `Typed-decision model (${paramSize})`,
        ownedBy: 'ollama',
        capabilities: {
          contextWindow: model.details?.context_length || 4096,
          supportsStreaming: false,
          supportsVision: true,
          supportsTools: false,
          supportsJSON: false,
        },
        metadata: { kind: 'decision' },
      };
    }

    return {
      id: model.name,
      name: model.name,
      description: `${model.details?.family || 'Local'} model (${paramSize})`,
      ownedBy: 'ollama',
      capabilities: {
        maxTokens: 4096,
        contextWindow: model.details?.context_length || 4096,
        supportsStreaming: true,
        supportsVision: false,
        supportsTools: false,
        supportsJSON: false,
      },
    };
  }
}
