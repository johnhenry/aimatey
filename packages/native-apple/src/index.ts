/**
 * Apple Backend Adapter
 *
 * Backend adapter using Apple's Foundation Models via @johnhenry/apple-foundation-models
 * (previously published unscoped as apple-foundation-models).
 * Only works on macOS 26+ with Apple Intelligence -- the `FoundationModels`
 * framework itself requires macOS 26 (it shipped with the WWDC 2025
 * developer-facing framework, not with Sequoia's Apple Intelligence
 * features); verified live against `apple-foundation-models` on macOS 27,
 * not assumed.
 *
 * Gracefully fails on unsupported platforms (Linux, Windows, older macOS).
 *
 * @example Basic Usage
 * ```typescript
 * import { AppleBackend } from '@johnhenry/aimatey-native-apple';
 *
 * const backend = new AppleBackend({
 *   maxTokens: 2048,
 *   temperature: 0.7,
 * });
 *
 * await backend.initialize();
 * const response = await backend.execute(request);
 * ```
 *
 * @module
 */

import type { BackendAdapter, AdapterMetadata } from '@johnhenry/aimatey-types';
import type { IRChatRequest, IRChatResponse, IRChatStream } from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode, ProviderError, StreamError } from '@johnhenry/aimatey-errors';
import { contentToNote, errorToStreamChunk } from '@johnhenry/aimatey-utils';
import { platform } from 'node:os';

// Dynamic import to handle @johnhenry/apple-foundation-models
let appleAI: any;

/**
 * Check if the current platform supports Apple Foundation Models.
 */
function isPlatformSupported(): boolean {
  // Only works on macOS 26+ with Apple Intelligence. Not version-checked here
  // (`platform() === 'darwin'` is the only gate) -- an unsupported macOS
  // version surfaces as a load/call failure from @johnhenry/apple-foundation-models
  // itself rather than a preflight check.
  return platform() === 'darwin';
}

/**
 * Load @johnhenry/apple-foundation-models with graceful failure.
 */
async function loadAppleAI() {
  if (!appleAI) {
    // Check platform first
    if (!isPlatformSupported()) {
      throw new AdapterError({
        code: ErrorCode.PROVIDER_ERROR,
        message:
          'Apple Foundation Models are only supported on macOS 26+ with Apple Intelligence. ' +
          `Current platform: ${platform()}`,
      });
    }

    try {
      // Non-literal specifier: the optional peer may or may not be installed,
      // and the package must type-check and build either way.
      const specifier: string = '@johnhenry/apple-foundation-models';
      appleAI = await import(specifier);
    } catch (error) {
      throw new AdapterError({
        code: ErrorCode.PROVIDER_ERROR,
        message:
          'Failed to load @johnhenry/apple-foundation-models. ' +
          'Install it with: npm install @johnhenry/apple-foundation-models\n' +
          `Error: ${error instanceof Error ? error.message : String(error)}`,
        cause: error instanceof Error ? error : undefined,
      });
    }
  }
  return appleAI;
}

/** Free the session. A failure there must not replace the answer or the error. */
async function closeSession(session: any): Promise<void> {
  try {
    await session?.close();
  } catch {
    // Ignore cleanup errors
  }
}

// ============================================================================
// Configuration
// ============================================================================

export interface AppleConfig {
  /**
   * API key (not used for Apple Foundation Models, but required by base interface).
   */
  apiKey?: string;

  /**
   * System instructions for the model.
   */
  instructions?: string;

  /**
   * Maximum response tokens to generate.
   * @default 2048
   */
  maximumResponseTokens?: number;

  /**
   * Temperature for sampling (0.0-1.0).
   * @default 0.7
   */
  temperature?: number;

  /**
   * Sampling mode: 'random' for creative, 'greedy' for deterministic
   * (always picks the highest-probability token). Matches
   * `apple-foundation-models`'s real `SamplingMode` enum, which has no
   * 'default' member -- verified against the installed package's
   * `dist/types.d.ts`, not assumed.
   * @default 'greedy'
   */
  samplingMode?: 'random' | 'greedy';
}

// ============================================================================
// Apple MLX Backend Adapter
// ============================================================================

/**
 * Backend adapter for Apple MLX Framework.
 */
export class AppleBackend implements BackendAdapter {
  readonly metadata: AdapterMetadata;
  private config: AppleConfig;
  private initialized: boolean = false;

  constructor(config: AppleConfig = {}) {
    this.config = config;

    this.metadata = {
      name: 'apple-backend',
      version: '1.0.0',
      provider: 'Apple Foundation Models',
      capabilities: {
        streaming: true,
        multiModal: false,
        tools: true, // @johnhenry/apple-foundation-models supports tools
        maxContextTokens: this.config.maximumResponseTokens || 2048,
        systemMessageStrategy: 'separate-parameter', // Uses Instructions object
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: false,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 0,
      },
      config: {},
    };
  }

  /**
   * Initialize the Apple Foundation Models.
   * Must be called before execute().
   */
  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    try {
      // Load the library to verify it's available
      await loadAppleAI();
      this.initialized = true;
    } catch (error) {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Failed to initialize Apple Foundation Models: ${error instanceof Error ? error.message : String(error)}`,
        isRetryable: false,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * Execute non-streaming chat completion request.
   *
   * @param signal Ends the wait for the answer. The library cannot be told to stop, so the
   *   model may go on in the background until its answer is complete.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    await this.initialize();

    let session: any;
    try {
      this.throwIfAborted(signal);
      const { ai, model } = await this.loadModel();
      this.throwIfAborted(signal);
      session = this.createSession(ai, model, request);

      const response: { content: string } = await this.orAborted(
        session.respond(this.fromIR(request).prompt, this.generationOptions(ai, request)),
        signal
      );
      return this.toIR(response, request);
    } catch (error) {
      // An error of this adapter knows whether a retry can help.
      if (error instanceof AdapterError) {
        throw error;
      }
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Apple Foundation Models execution failed: ${error instanceof Error ? error.message : String(error)}`,
        isRetryable: true,
        provenance: {
          backend: this.metadata.name,
        },
        cause: error instanceof Error ? error : undefined,
      });
    } finally {
      await closeSession(session);
    }
  }

  /**
   * Execute streaming chat completion request using Apple Foundation Models streaming.
   *
   * @param signal Ends the stream, also while it waits for the next chunk. As in
   *   {@link execute}, the model may go on in the background.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    await this.initialize();

    let session: any;
    let chunks: AsyncIterator<string> | undefined;
    let sequence = 0;

    try {
      this.throwIfAborted(signal);
      const { ai, model } = await this.loadModel();
      this.throwIfAborted(signal);
      session = this.createSession(ai, model, request);

      // Yield start chunk
      yield {
        type: 'start',
        sequence: sequence++,
        metadata: {
          ...request.metadata,
          provenance: {
            ...request.metadata.provenance,
            backend: this.metadata.name,
            locality: 'in-process',
            // Not those of an earlier answer
            servedModel: undefined,
            requestedModel: undefined,
          },
        },
      };

      const stream: AsyncIterable<string> = session.streamResponse(
        this.fromIR(request).prompt,
        this.generationOptions(ai, request)
      );
      chunks = stream[Symbol.asyncIterator]();
      let fullContent = '';

      for (;;) {
        this.throwIfAborted(signal);
        const next = await this.orAborted(chunks.next(), signal);
        if (next.done) {
          break;
        }
        fullContent += next.value;
        yield {
          type: 'content',
          sequence: sequence++,
          delta: next.value,
          role: 'assistant',
        };
      }

      // Yield done chunk
      yield {
        type: 'done',
        sequence: sequence,
        finishReason: 'stop',
        message: {
          role: 'assistant',
          content: fullContent,
        },
      };
    } catch (error) {
      yield errorToStreamChunk(error, sequence++, { signal });
    } finally {
      // Not awaited: it only takes effect when the chunk that is on its way has arrived.
      chunks?.return?.()?.catch(() => {});
      await closeSession(session);
    }
  }

  /** The library and its default model, or an error if this Mac does not have it. */
  private async loadModel(): Promise<{ ai: any; model: any }> {
    const ai = await loadAppleAI();
    const model = ai.SystemLanguageModel.default;
    if (!model.isAvailable) {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Apple Foundation Model is not available. Status: ${model.availability}`,
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }
    return { ai, model };
  }

  /** A session for one request, with its system message as instructions. */
  private createSession(ai: any, model: any, request: IRChatRequest): any {
    const { instructions } = this.fromIR(request);
    return new ai.LanguageModelSession(
      model,
      undefined, // guardrails (use default)
      [], // tools (empty for now)
      instructions ? new ai.Instructions(instructions) : undefined
    );
  }

  /** The options of {@link fromIR} with the enum of the library. */
  private generationOptions(ai: any, request: IRChatRequest): Record<string, unknown> {
    const { sampling, ...options } = this.fromIR(request).options;
    return {
      ...options,
      ...(sampling && {
        sampling: sampling === 'random' ? ai.SamplingMode.Random : ai.SamplingMode.Greedy,
      }),
    };
  }

  /** A deadline that passed (`AbortSignal.timeout()`) can be retried, a cancelled request not. */
  private abortedError({ reason }: AbortSignal): AdapterError {
    const options = {
      provenance: { backend: this.metadata.name },
      cause: reason instanceof Error ? reason : undefined,
    };
    return (reason as { name?: unknown } | null | undefined)?.name === 'TimeoutError'
      ? new ProviderError({
          ...options,
          code: ErrorCode.PROVIDER_TIMEOUT,
          message: 'Apple Foundation Models did not answer in time',
          isRetryable: true,
        })
      : new StreamError({
          ...options,
          code: ErrorCode.STREAM_CANCELLED,
          message: 'Apple Foundation Models request aborted',
        });
  }

  private throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) {
      throw this.abortedError(signal);
    }
  }

  /** Wait for `work`, or reject as soon as `signal` is aborted. */
  private async orAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    if (!signal) {
      return work;
    }
    let onAbort = (): void => {};
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(this.abortedError(signal));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([work, aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Convert IR request to Apple Foundation Models format.
   */
  fromIR(request: IRChatRequest): {
    prompt: string;
    instructions?: string;
    options: {
      temperature?: number;
      maximumResponseTokens?: number;
      sampling?: 'random' | 'greedy';
    };
  } {
    const systemMessages = request.messages.filter((m) => m.role === 'system');
    const instructions =
      systemMessages.length > 0
        ? typeof systemMessages[0]?.content === 'string'
          ? systemMessages[0].content
          : ''
        : this.config.instructions;

    // Convert non-system messages to prompt
    const userMessages = request.messages.filter((m) => m.role !== 'system');
    const prompt = userMessages
      .map((msg) =>
        typeof msg.content === 'string' ? msg.content : msg.content.map(contentToNote).join('')
      )
      .join('\n\n');

    // Build options
    const options: any = {};
    if (request.parameters?.temperature !== undefined) {
      options.temperature = request.parameters.temperature;
    } else if (this.config.temperature !== undefined) {
      options.temperature = this.config.temperature;
    }

    if (request.parameters?.maxTokens !== undefined) {
      options.maximumResponseTokens = request.parameters.maxTokens;
    } else if (this.config.maximumResponseTokens !== undefined) {
      options.maximumResponseTokens = this.config.maximumResponseTokens;
    }

    if (this.config.samplingMode) {
      options.sampling = this.config.samplingMode;
    }

    return {
      prompt,
      instructions,
      options,
    };
  }

  /**
   * Convert Apple Foundation Models response to IR format.
   */
  toIR(response: { content: string }, originalRequest: IRChatRequest): IRChatResponse {
    return {
      message: {
        role: 'assistant',
        content: response.content,
      },
      finishReason: 'stop',
      metadata: {
        requestId: originalRequest.metadata.requestId,
        timestamp: Date.now(),
        provenance: {
          ...originalRequest.metadata.provenance,
          backend: this.metadata.name,
          locality: 'in-process',
          // Not those of an earlier answer
          servedModel: undefined,
          requestedModel: undefined,
        },
      },
    };
  }

  /**
   * Health check.
   */
  healthCheck(): Promise<boolean> {
    try {
      return Promise.resolve(this.initialized || isPlatformSupported());
    } catch {
      return Promise.resolve(false);
    }
  }
}
