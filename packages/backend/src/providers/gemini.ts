/**
 * Google Gemini Backend Adapter
 *
 * Adapts Universal IR to Google Gemini API.
 * Handles Gemini's systemInstruction field and content array format.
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
  FinishReason,
  MessageContent,
  ToolUseContent,
} from '@johnhenry/aimatey-types';
import {
  AdapterConversionError,
  ProviderError,
  StreamError,
  ErrorCode,
} from '@johnhenry/aimatey-errors';
import {
  audioFormat,
  contentToNote,
  normalizeSystemMessages,
  requireResolvedContent,
  toolResultText,
  type ResolvedContent,
} from '@johnhenry/aimatey-utils';
import { getModelCache } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  withMediaWarning,
  buildStaticResult,
  applyModelFilter,
  DEFAULT_GEMINI_MODELS,
  ToolCallAssembler,
  safeParseJSON,
  caughtErrorChunk,
  failedFinishFailure,
  isFailedFinishReason,
  streamedErrorDetails,
  streamedErrorText,
  streamFailureChunk,
  streamInterruptedFailure,
  unreadableFrameFailure,
  requestError,
  cacheDetails,
} from '../shared.js';
import { peekModel } from '../stream-model.js';
import { linkRequest } from '../stream-abort.js';
import type { ListModelsOptions, ListModelsResult, AIModel } from '@johnhenry/aimatey-types';
import { httpError, redactorOf, safeFetch } from '../safe-fetch.js';
import { estimateListedCost } from '../pricing.js';

/** The model of a request that names none, when the config has no `defaultModel`. */
const DEFAULT_MODEL = 'gemini-3.6-flash';

// ============================================================================
// Gemini API Types
// ============================================================================

export type GeminiPart =
  | { text: string; thought?: boolean; thoughtSignature?: string }
  | { inlineData: { mimeType: string; data: string } }
  | {
      functionCall: { id?: string; name: string; args?: Record<string, unknown> };
      thoughtSignature?: string;
    }
  | { functionResponse: { id?: string; name: string; response: Record<string, unknown> } };

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiToolConfig {
  functionCallingConfig: {
    mode: 'AUTO' | 'ANY' | 'NONE';
    allowedFunctionNames?: string[];
  };
}

export interface GeminiRequest {
  contents: GeminiContent[];
  systemInstruction?: { parts: Array<{ text: string }> };
  tools?: Array<{
    functionDeclarations: Array<{
      name: string;
      description?: string;
      parametersJsonSchema?: Record<string, unknown>;
    }>;
  }>;
  toolConfig?: GeminiToolConfig;
  generationConfig?: {
    temperature?: number;
    topP?: number;
    topK?: number;
    maxOutputTokens?: number;
    stopSequences?: string[];
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
  };
}

export interface GeminiResponse {
  candidates: Array<{
    content: GeminiContent;
    finishReason?: 'STOP' | 'MAX_TOKENS' | 'SAFETY' | 'RECITATION' | 'OTHER' | (string & {});
  }>;
  usageMetadata?: {
    promptTokenCount: number;
    candidatesTokenCount: number;
    totalTokenCount: number;
    /** The part of `promptTokenCount` that came from the cache */
    cachedContentTokenCount?: number;
  };
  /**
   * The model version that generated the response ("Output only" in the Gemini API
   * reference for `GenerateContentResponse`).
   *
   * Gemini has no top-level `model` key, which is why the generic `raw.model` read the
   * OpenTelemetry middleware used before #113 could never see it. Declared here so
   * `toIR()` can put it on `provenance.servedModel` like every other provider's echo.
   */
  modelVersion?: string;
  /** Why the prompt was blocked. There are no candidates then. */
  promptFeedback?: { blockReason?: string };
  /** A failure in the middle of a stream. */
  error?: { code?: number; message?: string; status?: string };
}

/** https://ai.google.dev/api/generate-content#FinishReason */
const GEMINI_FINISH_REASONS: ReadonlyMap<string, FinishReason> = new Map([
  ['STOP', 'stop'],
  ['MAX_TOKENS', 'length'],
  ['CONTINUATION', 'length'],
  ['SAFETY', 'content_filter'],
  ['RECITATION', 'content_filter'],
  ['LANGUAGE', 'content_filter'],
  ['BLOCKLIST', 'content_filter'],
  ['PROHIBITED_CONTENT', 'content_filter'],
  ['SPII', 'content_filter'],
  ['ESCALATION', 'content_filter'],
  ['IMAGE_SAFETY', 'content_filter'],
  ['IMAGE_PROHIBITED_CONTENT', 'content_filter'],
  ['IMAGE_RECITATION', 'content_filter'],
  ['MALFORMED_FUNCTION_CALL', 'error'],
  ['MALFORMED_RESPONSE', 'error'],
  ['UNEXPECTED_TOOL_CALL', 'error'],
  ['TOO_MANY_TOOL_CALLS', 'error'],
  ['MISSING_THOUGHT_SIGNATURE', 'error'],
  ['PUP_LIMITED_DISABLED', 'error'],
  ['IMAGE_OTHER', 'error'],
  ['NO_IMAGE', 'error'],
]);

/** Failures of the request or the account: the same request fails again. */
const NOT_RETRYABLE_FINISH_REASONS: ReadonlySet<string> = new Set([
  'MISSING_THOUGHT_SIGNATURE',
  'PUP_LIMITED_DISABLED',
  'UNEXPECTED_TOOL_CALL',
]);

/** An error that came as plain JSON is not longer than this. */
const MAX_PLAIN_ERROR_LENGTH = 65_536;

/** How many characters of one stream are parsed in the search for such an error. */
const MAX_PLAIN_ERROR_PARSED = 1_000_000;

/** `text` without the brackets, commas and white space of an array at its end. */
function withoutArrayEnd(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s,\]]/.test(text[end - 1]!)) {
    end--;
  }
  return text.slice(0, end);
}

/**
 * Finds an error that Gemini sends as plain JSON, without `data:`: in one line, printed
 * over several, or as an element of an array. Takes the lines in turn, and returns the
 * JSON text of the object with the `error` once it is complete.
 */
function plainErrorReader(): (line: string) => string | undefined {
  let text = '';
  let indent = 0;
  let left = MAX_PLAIN_ERROR_PARSED;

  const parse = (json: string): string | undefined => {
    // A failed attempt costs time for the exception also when the text is short.
    left -= json.length + 100;
    try {
      const value = JSON.parse(json) as GeminiResponse | GeminiResponse[] | null;
      text = '';
      const failed = Array.isArray(value) ? value.find((element) => element?.error) : value;
      return failed?.error ? JSON.stringify(failed) : undefined;
    } catch {
      // More lines follow.
      return undefined;
    }
  };

  return (line) => {
    if (left < 0) {
      return undefined;
    }
    // An object starts at a brace that is not further in than the one before. So text
    // that only looked like JSON does not hide an error after it.
    const before = /^[\s,[]*(?=\{)/.exec(line)?.[0];
    if (before !== undefined && (!text || before.length <= indent)) {
      text = line.slice(before.length);
      indent = before.length;
    } else if (text) {
      text += `\n${line}`;
    }
    if (text.length > MAX_PLAIN_ERROR_LENGTH) {
      text = '';
    }
    if (!text || !withoutArrayEnd(line).endsWith('}')) {
      return undefined;
    }
    return (
      parse(withoutArrayEnd(text)) ??
      // Several elements in one line.
      (line.startsWith('[') && text ? parse(line.trimEnd().replace(/,$/, '')) : undefined)
    );
  };
}

/** Gemini-keyed `providerMetadata` for a tool call, or undefined when there is nothing to keep. */
function geminiToolMetadata(
  thoughtSignature: string | undefined,
  nativeCallId: string | undefined
): Record<string, unknown> | undefined {
  if (!thoughtSignature && !nativeCallId) {
    return undefined;
  }
  return {
    gemini: {
      ...(thoughtSignature ? { thoughtSignature } : {}),
      ...(nativeCallId ? { callId: nativeCallId } : {}),
    },
  };
}

function withMeta(meta: Record<string, unknown> | undefined): {
  providerMetadata?: Record<string, unknown>;
} {
  return meta ? { providerMetadata: meta } : {};
}

// ============================================================================
// Gemini Backend Adapter
// ============================================================================

export class GeminiBackendAdapter implements BackendAdapter<GeminiRequest, GeminiResponse> {
  readonly metadata: AdapterMetadata;
  private readonly config: ApiKeyBackendAdapterConfig;
  private readonly baseURL: string;
  private readonly modelCache: ReturnType<typeof getModelCache>;

  constructor(config: ApiKeyBackendAdapterConfig) {
    this.config = config;
    this.baseURL = config.baseURL || 'https://generativelanguage.googleapis.com/v1beta';
    this.modelCache = getModelCache(config.modelsCacheScope || 'global');

    // Note: Gemini is already browser-compatible by default (its API accepts the key header cross-origin)
    // The browserMode flag has no effect for this adapter

    this.metadata = {
      name: 'gemini-backend',
      version: '1.0.0',
      provider: 'Google Gemini',
      capabilities: {
        embeddings: true,
        embeddingModels: ['gemini-embedding-001'],
        maxEmbeddingBatchSize: 100,
        supportsEmbeddingDimensions: true,
        streaming: true,
        multiModal: true,
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 2000000,
        systemMessageStrategy: 'separate-parameter',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: true,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 5,
      },
      config: { baseURL: this.baseURL },
    };
  }

  /**
   * Generate embeddings via Gemini's batchEmbedContents endpoint.
   */
  async embed(request: IREmbedRequest, signal?: AbortSignal): Promise<IREmbedResponse> {
    const model = request.parameters?.model || this.config.defaultModel || 'gemini-embedding-001';
    const inputs = typeof request.input === 'string' ? [request.input] : [...request.input];
    const taskTypeMap: Record<string, string> = {
      query: 'RETRIEVAL_QUERY',
      document: 'RETRIEVAL_DOCUMENT',
      classification: 'CLASSIFICATION',
      clustering: 'CLUSTERING',
    };
    const taskType = request.parameters?.inputType
      ? taskTypeMap[request.parameters.inputType]
      : undefined;

    const endpoint = `${this.baseURL}/models/${model}:batchEmbedContents`;
    const response = await safeFetch(endpoint, {
      baseURL: this.baseURL,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
      body: JSON.stringify({
        requests: inputs.map((text) => ({
          model: `models/${model}`,
          content: { parts: [{ text }] },
          ...(taskType && { taskType }),
          ...(request.parameters?.dimensions !== undefined && {
            outputDimensionality: request.parameters.dimensions,
          }),
        })),
      }),
      signal,
    });

    if (!response.ok) {
      throw await httpError(response, { backend: this.metadata.name });
    }

    const json = (await response.json()) as { embeddings: Array<{ values: number[] }> };
    const embeddings = json.embeddings.map((item, index) => ({ index, vector: item.values }));

    return {
      embeddings,
      model,
      dimensions: embeddings[0]?.vector.length ?? 0,
      metadata: {
        ...request.metadata,
        provenance: {
          ...request.metadata.provenance,
          backend: this.metadata.name,
          locality: 'external',
        },
      },
      raw: json as unknown as Record<string, unknown>,
    };
  }

  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['topK', 'stopSequences'],
      image: 'base64',
      audio: 'base64',
      document: 'base64',
      video: 'base64',
    });
    const link = linkRequest(signal, this.config.timeout);
    try {
      const geminiRequest = this.fromIR(request);
      const model = this.resolveModel(request);
      const endpoint = `${this.baseURL}/models/${model}:generateContent`;

      const startTime = Date.now();
      const response = await safeFetch(endpoint, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(geminiRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as GeminiResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'Gemini', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {
      parameters: ['topK', 'stopSequences'],
      image: 'base64',
      audio: 'base64',
      document: 'base64',
      video: 'base64',
    });
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const geminiRequest = this.fromIR(request);
      const model = this.resolveModel(request);
      const endpoint = `${this.baseURL}/models/${model}:streamGenerateContent?alt=sse`;

      // Get effective streaming configuration
      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const response = await safeFetch(endpoint, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(geminiRequest),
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
            requestedModel: this.resolveModel(request),
          },
        },
      };

      const reader = answer.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // Sequence number of the `done` chunk, once it was sent.
      let doneAt: number | undefined;
      let contentBuffer = '';
      const toolAssembler = new ToolCallAssembler();
      const signatures = new Map<number, string>();
      const nativeIds = new Set<number>();
      const plainError = plainErrorReader();

      try {
        while (true) {
          const { done, value } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          // At the end of the body, a last line without a newline is read too.
          buffer = done ? '' : lines.pop() || '';

          for (const line of lines) {
            const data = line.startsWith('data:') ? line.slice(5).trim() : plainError(line);
            // Some proxies end the stream as OpenAI does.
            if (!data || data === '[DONE]') {
              continue;
            }

            let chunk: GeminiResponse;
            try {
              chunk = JSON.parse(data) as GeminiResponse;
            } catch (parseError) {
              // At the end of the body it is the start of a frame: the stream was cut.
              if (done || doneAt !== undefined) {
                continue;
              }
              yield streamFailureChunk(
                unreadableFrameFailure(this.metadata.name, redactorOf(response), parseError, data),
                sequence++
              );
              return;
            }

            try {
              const candidate = chunk.candidates?.[0];
              if (!candidate) {
                const reason = chunk.error
                  ? `stream error: ${streamedErrorText(chunk.error)}`
                  : chunk.promptFeedback?.blockReason &&
                    `blocked the prompt: ${chunk.promptFeedback.blockReason}`;
                if (reason && doneAt === undefined) {
                  yield streamFailureChunk(
                    {
                      code: ErrorCode.PROVIDER_ERROR,
                      message: `${this.metadata.name} ${redactorOf(response).text(reason)}`,
                      details: streamedErrorDetails(chunk.error?.code),
                    },
                    sequence++
                  );
                  return;
                }
                continue;
              }

              for (const part of candidate.content?.parts ?? []) {
                if ('text' in part && typeof part.text === 'string') {
                  contentBuffer += part.text;

                  // Build content chunk with optional accumulated field
                  const contentChunk: IRStreamChunk = {
                    type: 'content',
                    sequence: sequence++,
                    delta: part.text,
                    role: 'assistant',
                  };

                  // Add accumulated field if configured
                  if (includeBoth) {
                    (contentChunk as any).accumulated = contentBuffer;
                  }

                  yield contentChunk;
                } else if ('functionCall' in part) {
                  // Gemini sends each function call whole inside a single part.
                  const index = toolAssembler.size;
                  const call = part.functionCall;
                  if (part.thoughtSignature) {
                    signatures.set(index, part.thoughtSignature);
                  }
                  if (call.id) {
                    nativeIds.add(index);
                  }
                  const meta = geminiToolMetadata(part.thoughtSignature, call.id);
                  for (const toolChunk of toolAssembler.ingest(
                    [
                      {
                        index,
                        id: call.id ?? `call_${index}`,
                        function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
                      },
                    ],
                    () => sequence++
                  )) {
                    yield meta
                      ? ({ ...toolChunk, providerMetadata: meta } as IRStreamChunk)
                      : toolChunk;
                  }
                }
              }

              if (candidate.finishReason) {
                const calls = toolAssembler.calls;
                const message: IRMessage =
                  calls.length === 0
                    ? { role: 'assistant', content: contentBuffer }
                    : {
                        role: 'assistant',
                        content: [
                          ...(contentBuffer
                            ? [{ type: 'text' as const, text: contentBuffer }]
                            : []),
                          ...calls.map(
                            (call): ToolUseContent => ({
                              type: 'tool_use',
                              id: call.id,
                              name: call.name,
                              input: safeParseJSON(call.args),
                              ...withMeta(
                                geminiToolMetadata(
                                  signatures.get(call.index),
                                  nativeIds.has(call.index) ? call.id : undefined
                                )
                              ),
                            })
                          ),
                        ],
                      };
                const mapped = this.mapFinishReason(candidate.finishReason);
                if (isFailedFinishReason(mapped)) {
                  if (doneAt !== undefined) {
                    return;
                  }
                  const failure = failedFinishFailure(
                    this.metadata.name,
                    redactorOf(response).text(candidate.finishReason),
                    contentBuffer.length
                  );
                  yield streamFailureChunk(
                    NOT_RETRYABLE_FINISH_REASONS.has(candidate.finishReason)
                      ? { ...failure, code: ErrorCode.PROVIDER_ERROR }
                      : failure,
                    sequence++
                  );
                  return;
                }
                doneAt = sequence;
                yield {
                  type: 'done',
                  sequence: sequence++,
                  finishReason: calls.length > 0 && mapped === 'stop' ? 'tool_calls' : mapped,
                  usage: chunk.usageMetadata
                    ? {
                        promptTokens: chunk.usageMetadata.promptTokenCount,
                        completionTokens: chunk.usageMetadata.candidatesTokenCount,
                        totalTokens: chunk.usageMetadata.totalTokenCount,
                        ...cacheDetails(chunk.usageMetadata.cachedContentTokenCount),
                      }
                    : undefined,
                  message,
                };
              }
            } catch (parseError) {
              const redactor = redactorOf(response);
              console.warn(
                'Failed to read Gemini SSE chunk:',
                redactor.text(data),
                redactor.unreadable(parseError, data)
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
      yield caughtErrorChunk(error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /** The key goes in a header, not in `?key=`: URLs end up in logs and error messages. */
  private getAuthHeaders(): Record<string, string> {
    return this.config.apiKey ? { 'x-goog-api-key': this.config.apiKey } : {};
  }

  private getHeaders(): Record<string, string> {
    const custom = this.config.headers ?? {};
    // A custom key header replaces ours, however it is capitalized. Sent
    // together, the two would be joined into one value.
    const hasOwnKey = Object.keys(custom).some((name) => name.toLowerCase() === 'x-goog-api-key');
    return {
      'Content-Type': 'application/json',
      ...(!hasOwnKey && this.getAuthHeaders()),
      ...custom,
    };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const response = await safeFetch(`${this.baseURL}/models`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: this.getAuthHeaders(),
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
    return estimateListedCost('gemini', model, request);
  }

  /**
   * List available Gemini models.
   *
   * Fetches from Gemini's models API with fallback to static list.
   * Results are cached for 1 hour by default.
   */
  async listModels(options?: ListModelsOptions): Promise<ListModelsResult> {
    try {
      // 1. Check static config override first
      if (this.config.models && !options?.forceRefresh) {
        return buildStaticResult(this.config.models, 'google');
      }

      // 2. Check cache
      if (this.config.cacheModels !== false && !options?.forceRefresh) {
        const cached = this.modelCache.get(this.metadata.name);
        if (cached) {
          return applyModelFilter(cached, options?.filter);
        }
      }

      // 3. Fetch from Gemini API
      const endpoint = `${this.baseURL}/models`;
      const response = await safeFetch(endpoint, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(this.config.timeout || 30000),
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as { models: any[] };

      // 4. Transform to AIModel format
      const models = data.models
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((model) => this.transformGeminiModel(model));

      // 5. Build result
      const result: ListModelsResult = {
        models,
        source: 'remote',
        fetchedAt: Date.now(),
        isComplete: true,
      };

      // 6. Cache the result
      if (this.config.cacheModels !== false) {
        const ttl = this.config.modelsCacheTTL || 3600000; // 1 hour default
        this.modelCache.set(this.metadata.name, result, ttl);
      }

      // 7. Apply filter if requested
      return applyModelFilter(result, options?.filter);
    } catch {
      // 8. Fallback to cached result on error
      if (!options?.forceRefresh) {
        const cached = this.modelCache.get(this.metadata.name);
        if (cached) {
          return cached;
        }
      }

      // 9. Final fallback to DEFAULT_GEMINI_MODELS
      const result: ListModelsResult = {
        models: [...DEFAULT_GEMINI_MODELS],
        source: 'static',
        fetchedAt: Date.now(),
        isComplete: true,
      };
      return applyModelFilter(result, options?.filter);
    }
  }

  /**
   * Transform Gemini API model to AIModel format.
   */
  private transformGeminiModel(model: any): AIModel {
    return {
      id: model.name.replace('models/', ''),
      name: model.displayName || model.name,
      description: model.description,
      ownedBy: 'google',
      capabilities: {
        maxTokens: model.outputTokenLimit || 8192,
        contextWindow: model.inputTokenLimit || 1000000,
        supportsStreaming: true,
        supportsVision: model.supportedGenerationMethods?.includes('generateContent'),
        supportsTools: true,
        supportsJSON: true,
      },
    };
  }

  /**
   * Invalidate the cached model list.
   */
  invalidateModelCache(): GeminiBackendAdapter {
    this.modelCache.invalidate(this.metadata.name);
    return this;
  }

  /**
   * Convert IR request to Gemini format.
   *
   * Public method for testing and debugging - see what will be sent to Gemini.
   */
  public fromIR(request: IRChatRequest): GeminiRequest {
    const { messages, systemParameter } = normalizeSystemMessages(
      request.messages,
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const toolNames = new Map<string, string>();
    const mapped: GeminiContent[] = [];
    for (const msg of messages) {
      const role: GeminiContent['role'] = msg.role === 'assistant' ? 'model' : 'user';
      const parts: GeminiPart[] = [];
      const responses: GeminiPart[] = [];
      if (typeof msg.content === 'string') {
        parts.push({ text: msg.content });
      } else {
        for (const rawBlock of msg.content) {
          const c = requireResolvedContent(rawBlock, 'gemini-backend');
          parts.push(...this.blockToParts(c, toolNames, responses));
        }
      }
      // functionResponse parts lead the turn and are grouped into a single `user` content
      // (parallel results must arrive together).
      const all = [...responses, ...parts];
      const prev = mapped[mapped.length - 1];
      const onlyResponses = (p: GeminiPart[]) => p.every((x) => 'functionResponse' in x);
      if (
        prev &&
        prev.role === role &&
        all.length > 0 &&
        onlyResponses(all) &&
        onlyResponses(prev.parts)
      ) {
        prev.parts.push(...all);
      } else {
        mapped.push({ role, parts: all });
      }
    }
    const contents = mapped;

    const systemInstruction = systemParameter ? { parts: [{ text: systemParameter }] } : undefined;

    return {
      contents,
      systemInstruction,
      ...this.buildToolFields(request),
      generationConfig: {
        // Pass temperature through unmodified, like every other backend
        // adapter -- do not rescale it. A previous `? value / 2 : undefined`
        // transform both applied an undocumented scale conversion and used
        // truthiness, which silently dropped an explicit `temperature: 0`.
        temperature: request.parameters?.temperature,
        topP: request.parameters?.topP,
        topK: request.parameters?.topK,
        maxOutputTokens: request.parameters?.maxTokens,
        stopSequences: request.parameters?.stopSequences
          ? [...request.parameters.stopSequences]
          : undefined,
        responseMimeType: request.responseFormat ? 'application/json' : undefined,
        responseSchema: request.responseFormat
          ? (request.responseFormat.schema as unknown as Record<string, unknown>)
          : undefined,
      },
    };
  }

  /**
   * Convert Gemini response to IR format.
   *
   * Public method for testing and debugging - parse Gemini responses manually.
   */
  public toIR(
    response: GeminiResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    const candidate = response.candidates?.[0];
    const blocked = response.promptFeedback?.blockReason;
    if (!candidate && blocked) {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `${this.metadata.name} blocked the prompt: ${redactorOf(response).text(blocked)}`,
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }
    if (!candidate) {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: 'No candidates in Gemini response',
        provenance: { backend: this.metadata.name },
      });
    }

    const parts = candidate.content?.parts ?? [];
    const content = parts.map((p) => ('text' in p ? p.text : '')).join('');
    const toolUses: ToolUseContent[] = [];
    for (const part of parts) {
      if ('functionCall' in part) {
        const index = toolUses.length;
        toolUses.push({
          type: 'tool_use',
          id: part.functionCall.id ?? `call_${index}`,
          name: part.functionCall.name,
          input: part.functionCall.args ?? {},
          ...withMeta(geminiToolMetadata(part.thoughtSignature, part.functionCall.id)),
        });
      }
    }
    const message: IRMessage =
      toolUses.length === 0
        ? { role: 'assistant', content }
        : {
            role: 'assistant',
            content: [...(content ? [{ type: 'text' as const, text: content }] : []), ...toolUses],
          };
    const mappedFinish = this.mapFinishReason(candidate.finishReason ?? 'STOP');

    return {
      message,
      finishReason: toolUses.length > 0 && mappedFinish === 'stop' ? 'tool_calls' : mappedFinish,
      usage: response.usageMetadata
        ? {
            promptTokens: response.usageMetadata.promptTokenCount,
            completionTokens: response.usageMetadata.candidatesTokenCount,
            totalTokens: response.usageMetadata.totalTokenCount,
            ...cacheDetails(response.usageMetadata.cachedContentTokenCount),
          }
        : undefined,
      metadata: {
        ...originalRequest.metadata,
        providerResponseId: undefined, // Gemini does not provide a response ID
        provenance: {
          ...originalRequest.metadata.provenance,
          backend: this.metadata.name,
          locality: 'external',
          // Gemini reports the served model as `modelVersion`, not `model`.
          servedModel: response.modelVersion,
          requestedModel: this.resolveModel(originalRequest),
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs,
          ...(originalRequest.responseFormat ? { responseFormatEnforced: true } : {}),
        },
        warnings: originalRequest.metadata.warnings,
      },
      raw: response as unknown as Record<string, unknown>,
    };
  }

  private blockToParts(
    c: ResolvedContent<MessageContent>,
    toolNames: Map<string, string>,
    responses: GeminiPart[]
  ): GeminiPart[] {
    switch (c.type) {
      case 'text':
        return [{ text: c.text }];

      case 'image':
        if (c.source.type === 'base64') {
          return [{ inlineData: { mimeType: c.source.mediaType, data: c.source.data } }];
        }
        // URL-based images: Gemini supports fileData for URLs
        return [{ text: contentToNote(c) }];

      case 'audio':
        // Gemini supports audio via inlineData, but knows WAV only as `audio/wav`
        if (c.source.type === 'base64') {
          const { mediaType, data } = c.source;
          const mimeType = audioFormat(mediaType) === 'wav' ? 'audio/wav' : mediaType;
          return [{ inlineData: { mimeType, data } }];
        }
        return [{ text: contentToNote(c) }];

      case 'video':
        // Gemini supports video via inlineData
        if (c.source.type === 'base64') {
          return [{ inlineData: { mimeType: c.source.mediaType, data: c.source.data } }];
        }
        return [{ text: contentToNote(c) }];

      case 'document':
        // Gemini supports documents (PDF) via inlineData
        if (c.source.type === 'base64') {
          return [{ inlineData: { mimeType: c.source.mediaType, data: c.source.data } }];
        }
        return [{ text: contentToNote(c) }];

      case 'tool_use': {
        toolNames.set(c.id, c.name);
        const meta = (c.providerMetadata?.gemini ?? {}) as {
          thoughtSignature?: string;
          callId?: string;
        };
        return [
          {
            functionCall: {
              ...(meta.callId ? { id: meta.callId } : {}),
              name: c.name,
              args: c.input ?? {},
            },
            ...(meta.thoughtSignature ? { thoughtSignature: meta.thoughtSignature } : {}),
          },
        ];
      }

      case 'tool_result': {
        const name = toolNames.get(c.toolUseId);
        if (!name) {
          throw new AdapterConversionError({
            code: ErrorCode.ADAPTER_CONVERSION_ERROR,
            message: `tool_result references unknown tool_use id "${c.toolUseId}"; Gemini needs the function name from the earlier tool_use block`,
            provenance: { backend: this.metadata.name },
          });
        }
        const text = toolResultText(c.content);
        let response: Record<string, unknown>;
        const parsed = safeParseJSON(text);
        if (Object.keys(parsed).length > 0 || text.trim() === '{}') {
          response = parsed;
        } else {
          response = { output: text };
        }
        if (c.isError) {
          response = { error: response.output ?? text };
        }
        responses.push({ functionResponse: { name, response } });
        return [];
      }

      default:
        return [{ text: contentToNote(c) }];
    }
  }

  private buildToolFields(request: IRChatRequest): Pick<GeminiRequest, 'tools' | 'toolConfig'> {
    if (!request.tools?.length) {
      return {};
    }
    const fields: Pick<GeminiRequest, 'tools' | 'toolConfig'> = {
      tools: [
        {
          functionDeclarations: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parametersJsonSchema: tool.parameters as unknown as Record<string, unknown>,
          })),
        },
      ],
    };
    const choice = request.toolChoice;
    if (choice !== undefined) {
      fields.toolConfig = {
        functionCallingConfig:
          choice === 'auto'
            ? { mode: 'AUTO' }
            : choice === 'none'
              ? { mode: 'NONE' }
              : choice === 'required'
                ? { mode: 'ANY' }
                : { mode: 'ANY', allowedFunctionNames: [choice.name] },
      };
    }
    return fields;
  }

  /** Without an entry, a reason counts as `stop`. */
  private mapFinishReason(reason: string): FinishReason {
    return GEMINI_FINISH_REASONS.get(reason) ?? 'stop';
  }

  /** The model that a chat request goes to. */
  private resolveModel(request: IRChatRequest): string {
    return request.parameters?.model || this.config.defaultModel || DEFAULT_MODEL;
  }
}
