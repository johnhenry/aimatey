/**
 * Node-LlamaCpp Backend Adapter
 *
 * Backend adapter using node-llama-cpp native bindings.
 * This provides direct access to llama.cpp without spawning external processes.
 *
 * @example Basic Usage
 * ```typescript
 * import { NodeLlamaCppBackend } from '@johnhenry/aimatey-native-node-llamacpp';
 *
 * const backend = new NodeLlamaCppBackend({
 *   modelPath: './models/tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf',
 *   contextSize: 2048,
 *   gpuLayers: 0, // Set to > 0 for GPU acceleration
 * });
 *
 * await backend.initialize();
 * const response = await backend.execute(request);
 * ```
 *
 * @module
 */

import type {
  BackendAdapter,
  BackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRMetadata,
  MessageContent,
} from '@johnhenry/aimatey-types';
import {
  AdapterError,
  ErrorCode,
  ProviderError,
  StreamError,
  ValidationError,
} from '@johnhenry/aimatey-errors';
import {
  contentToNote,
  createWarning,
  linkSignals,
  validateMaxTokens,
} from '@johnhenry/aimatey-utils';

// Dynamic import to handle node-llama-cpp
let getLlama: any;
let LlamaChatSession: any;

async function loadLlamaCpp() {
  if (!getLlama) {
    try {
      // @ts-expect-error - Optional peer dependency, may not be installed
      const llamaCpp = await import('node-llama-cpp');
      getLlama = llamaCpp.getLlama;
      LlamaChatSession = llamaCpp.LlamaChatSession;
    } catch {
      throw new AdapterError({
        code: ErrorCode.PROVIDER_ERROR,
        message:
          'Failed to load node-llama-cpp. Make sure it is installed: npm install node-llama-cpp',
      });
    }
  }
}

export interface NodeLlamaCppConfig extends Partial<BackendAdapterConfig> {
  /** Path to the GGUF model file. Can be relative (resolved from cwd) or absolute. */
  modelPath: string;
  /** Context window size. Default: 2048 */
  contextSize?: number;
  /** Number of layers to offload to GPU. 0 = CPU only. Default: 0 */
  gpuLayers?: number;
  /** Sampling temperature. Default: 0.7 */
  temperature?: number;
  /** Top-p sampling. Default: 0.9 */
  topP?: number;
  /** Top-k sampling. Default: 40 */
  topK?: number;
  /** Batch size for prompt processing. Default: 512 */
  batchSize?: number;
  /** Number of CPU threads to use. Defaults to optimal value. */
  threads?: number;
}

/**
 * Backend adapter for node-llama-cpp.
 *
 * Uses native bindings to llama.cpp for efficient local inference.
 *
 * Each request is a conversation of its own: the model sees the messages of that
 * request and nothing of any other. Requests on one backend take turns, in the
 * order in which they came.
 *
 * A conversation that is longer than the context loses its oldest turns, and the
 * response has a `token-limit-exceeded` warning in its metadata.
 */
export class NodeLlamaCppBackend implements BackendAdapter {
  readonly metadata: AdapterMetadata = {
    name: 'node-llamacpp-backend',
    version: '1.0.0',
    provider: 'llama.cpp (node bindings)',
    capabilities: {
      streaming: true,
      multiModal: false,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: false,
    },
  };

  private readonly config: NodeLlamaCppConfig;
  /** The loaded model, or null while there is none. */
  private engine: Engine | null = null;
  /** The load that `initialize()` started, shared by everyone who calls it. */
  private initializing: Promise<void> | null = null;
  /** Counts `dispose()` calls, so that a load can see that it is no longer wanted. */
  private disposals = 0;
  /** The load that a request started, if one did. */
  private loading: Promise<void> | null = null;

  constructor(config: NodeLlamaCppConfig) {
    this.config = {
      contextSize: 2048,
      gpuLayers: 0,
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
      batchSize: 512,
      ...config,
    };
  }

  /**
   * Initialize the model and context.
   * Must be called before using execute() or executeStream().
   */
  async initialize(): Promise<void> {
    if (this.engine) {
      return;
    }
    if (!this.initializing) {
      const load = this.load().finally(() => {
        if (this.initializing === load) {
          this.initializing = null;
        }
      });
      this.initializing = load;
    }
    await this.initializing;
  }

  private async load(): Promise<void> {
    const disposals = this.disposals;
    const loaded: Disposable[] = [];
    try {
      await loadLlamaCpp();

      const llama = await getLlama();
      loaded.unshift(llama);

      const model = await llama.loadModel({
        modelPath: this.config.modelPath,
        gpuLayers: this.config.gpuLayers,
      });
      loaded.unshift(model);

      const context = await model.createContext({
        contextSize: this.config.contextSize,
        batchSize: this.config.batchSize,
        threads: this.config.threads,
      });
      loaded.unshift(context);

      if (disposals !== this.disposals) {
        throw new Error('the backend was disposed while the model was loading');
      }
      const sequence = context.getSequence();
      // How this model writes a conversation down. Asked once, it can take a while.
      const session = new LlamaChatSession({
        contextSequence: sequence,
        autoDisposeSequence: false,
      });
      const chatWrapper = session.chatWrapper;
      session.dispose({ disposeSequence: false });

      this.engine = {
        loaded,
        sequence,
        chatWrapper,
        contextSize: context.contextSize,
        countTokens: (history) =>
          chatWrapper
            .generateContextState({ chatHistory: history })
            .contextText.tokenize(model.tokenizer).length,
        closing: new AbortController(),
        busy: false,
        waiting: [],
      };
    } catch (error) {
      await disposeAll(loaded).catch(() => {}); // the load error is the one to report
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `Failed to initialize node-llama-cpp: ${error instanceof Error ? error.message : String(error)}`,
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }
  }

  /**
   * Load the model for the first request, once.
   *
   * The request that finds the model unloaded loads it and waits. A request
   * that arrives *while that load is running* is told so with `MODEL_LOADING`
   * instead of starting a second load of the same model (which this used to do,
   * doubling its memory) or queueing behind a load that can take tens of
   * seconds -- a router can send it to another backend, and its breaker does not
   * count a warm-up as a failure.
   */
  private async ensureInitialized(): Promise<void> {
    if (this.engine) {
      return;
    }
    if (this.loading) {
      throw new ProviderError({
        code: ErrorCode.MODEL_LOADING,
        message: 'node-llama-cpp is still loading the model; try again shortly.',
        isRetryable: true,
        provenance: { backend: this.metadata.name },
      });
    }
    const load = this.initialize();
    this.loading = load;
    try {
      await load;
    } finally {
      if (this.loading === load) {
        this.loading = null;
      }
    }
  }

  /**
   * Convert IR request to provider format (passthrough - uses IR internally).
   */
  fromIR(request: IRChatRequest): IRChatRequest {
    return request;
  }

  /**
   * Convert provider response to IR format (passthrough - uses IR internally).
   */
  toIR(
    response: IRChatResponse,
    _originalRequest: IRChatRequest,
    _latencyMs: number
  ): IRChatResponse {
    return response;
  }

  /**
   * Execute a non-streaming chat request.
   *
   * @param signal Stops the generation, or the wait for the requests before it
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    await this.ensureInitialized();

    try {
      const engine = this.requireEngine();
      const task = toTask(engine, request);
      let text = '';
      const generation = this.generate(engine, task, request, signal);
      let next = await generation.next();
      while (!next.done) {
        text += next.value;
        next = await generation.next();
      }

      return {
        message: {
          role: 'assistant',
          content: [{ type: 'text', text }],
        },
        finishReason: next.value,
        usage: estimateUsage(task, text),
        metadata: this.responseMetadata(request, task),
      };
    } catch (error) {
      if (error instanceof AdapterError) {
        throw error;
      }
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: `llama.cpp inference failed: ${error instanceof Error ? error.message : String(error)}`,
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }
  }

  /**
   * Execute a streaming chat request. The text arrives as the model writes it.
   *
   * @param signal Stops the generation, or the wait for the requests before it
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    await this.ensureInitialized();

    let sequence = 0;

    try {
      const engine = this.requireEngine();
      const task = toTask(engine, request);

      yield {
        type: 'start',
        sequence: sequence++,
        metadata: this.responseMetadata(request, task),
      };

      let text = '';
      let finishReason: 'stop' | 'length' = 'stop';
      const generation = this.generate(engine, task, request, signal);
      try {
        for (;;) {
          const next = await generation.next();
          if (next.done) {
            finishReason = next.value;
            break;
          }
          text += next.value;
          yield {
            type: 'content',
            sequence: sequence++,
            delta: next.value,
            role: 'assistant',
          };
        }
      } finally {
        await generation.return('stop'); // the reader may have left
      }

      yield {
        type: 'done',
        sequence: sequence++,
        message: {
          role: 'assistant',
          content: [{ type: 'text', text }],
        },
        finishReason,
        usage: estimateUsage(task, text),
      };
    } catch (error) {
      yield {
        type: 'error',
        sequence: sequence++,
        error:
          error instanceof AdapterError
            ? { code: error.code, message: error.message, details: {} }
            : {
                code: ErrorCode.PROVIDER_ERROR,
                message: `llama.cpp streaming failed: ${error instanceof Error ? error.message : String(error)}`,
                details: {},
              },
      };
    }
  }

  /**
   * Stop the requests that are running or waiting, and free the model.
   */
  async dispose(): Promise<void> {
    this.disposals++;
    // A load that runs gives up; a later request starts a new one.
    this.initializing = null;
    this.loading = null;
    const engine = this.engine;
    if (!engine) {
      return;
    }
    // First, so that a later request loads the model again and does not use this one.
    this.engine = null;
    engine.closing.abort();
    // The native side must not lose its context while it still generates.
    await takeTurn(engine);
    await disposeAll(engine.loaded);
  }

  private requireEngine(): Engine {
    if (!this.engine) {
      throw this.disposedError();
    }
    return this.engine;
  }

  private responseMetadata(request: IRChatRequest, { leftOut }: Task): IRMetadata {
    return {
      ...request.metadata,
      provenance: {
        backend: this.metadata.name,
        locality: 'in-process',
      },
      ...(leftOut > 0 && {
        warnings: [
          ...(request.metadata.warnings ?? []),
          createWarning(
            'token-limit-exceeded',
            `The conversation is longer than the context of the model. Its oldest ${leftOut} message(s) were left out.`,
            { field: 'messages', source: this.metadata.name, details: { leftOut } }
          ),
        ],
      }),
    };
  }

  /**
   * Yield the answer to one conversation, as the model writes it, and return why it ended.
   *
   * The generation does not wait for the reader. So a reader that stops reading
   * without saying so cannot keep the model from the other requests: it is free
   * again when the answer is complete, at the latest after `maxTokens`.
   */
  private async *generate(
    engine: Engine,
    task: Task,
    request: IRChatRequest,
    callerSignal: AbortSignal | undefined
  ): AsyncGenerator<string, 'stop' | 'length', undefined> {
    const { signal, abort } = linkSignals(engine.closing.signal, callerSignal);

    const chunks: string[] = [];
    let ended = false;
    let wake = (): void => {};
    signal.addEventListener('abort', () => wake(), { once: true });

    const generation = this.prompt(engine, task, request, signal, (text) => {
      chunks.push(text);
      wake();
    }).finally(() => {
      ended = true;
      wake();
    });
    generation.catch(() => {}); // reported below, unless the reader has gone

    try {
      for (;;) {
        // At once: the model may need a while to notice, in a long prompt for example.
        if (callerSignal?.aborted) {
          throw new StreamError({
            code: ErrorCode.STREAM_CANCELLED,
            message: 'llama.cpp request aborted',
            provenance: { backend: this.metadata.name },
          });
        }
        if (engine.closing.signal.aborted) {
          throw this.disposedError();
        }
        const chunk = chunks.shift();
        if (chunk !== undefined) {
          yield chunk;
        } else if (ended) {
          return await generation;
        } else {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
    } finally {
      // Stops the generation if the reader left early.
      abort();
    }
  }

  /**
   * Run one conversation on the model, alone and from an empty state.
   *
   * There is one sequence (the model's working memory), so requests take turns.
   * The session is new for each request: a `LlamaChatSession` keeps everything
   * that was said in it, and a request must never see the conversation of another.
   */
  private async prompt(
    engine: Engine,
    { history, prompt, maxTokens }: Task,
    request: IRChatRequest,
    signal: AbortSignal,
    onTextChunk: (text: string) => void
  ): Promise<'stop' | 'length'> {
    await takeTurn(engine, signal);
    let session: any;
    try {
      signal.throwIfAborted();
      await engine.sequence.clearHistory();
      session = new LlamaChatSession({
        contextSequence: engine.sequence,
        chatWrapper: engine.chatWrapper,
        autoDisposeSequence: false,
      });
      session.setChatHistory(history);
      const { stopReason } = await session.promptWithMeta(prompt, {
        temperature: request.parameters?.temperature ?? this.config.temperature,
        topP: request.parameters?.topP ?? this.config.topP,
        topK: request.parameters?.topK ?? this.config.topK,
        maxTokens,
        signal,
        onTextChunk,
      });
      return stopReason === 'maxTokens' ? 'length' : 'stop';
    } finally {
      try {
        session?.dispose({ disposeSequence: false });
      } finally {
        endTurn(engine);
      }
    }
  }

  private disposedError(): ProviderError {
    return new ProviderError({
      code: ErrorCode.PROVIDER_ERROR,
      message: 'The node-llama-cpp backend was disposed.',
      isRetryable: false,
      provenance: { backend: this.metadata.name },
    });
  }
}

// ============================================================================
// Taking turns on the model
// ============================================================================

interface Disposable {
  dispose(): void | Promise<void>;
}

/** What `initialize()` loaded, and who uses it now. */
interface Engine {
  /** Context, model and llama instance, in the order to free them. */
  readonly loaded: readonly Disposable[];
  readonly sequence: any;
  readonly chatWrapper: any;
  /** In tokens, for the conversation and the answer together. */
  readonly contextSize: number;
  /** The tokens of a conversation, as the model gets it. */
  countTokens(history: readonly Turn[]): number;
  /** Aborted by `dispose()`: stops the running request and the waiting ones. */
  readonly closing: AbortController;
  busy: boolean;
  /** Requests that wait for their turn, the oldest first. */
  readonly waiting: Array<() => void>;
}

/** Wait for the model, first come first served. Give the place up when `signal` aborts. */
async function takeTurn(engine: Engine, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!engine.busy) {
    engine.busy = true;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const start = (): void => {
      signal?.removeEventListener('abort', leave);
      resolve();
    };
    const leave = (): void => {
      engine.waiting.splice(engine.waiting.indexOf(start), 1);
      reject(signal?.reason as Error);
    };
    engine.waiting.push(start);
    signal?.addEventListener('abort', leave, { once: true });
  });
}

function endTurn(engine: Engine): void {
  const next = engine.waiting.shift();
  if (next) {
    next(); // `busy` stays: the turn goes straight to the next request
  } else {
    engine.busy = false;
  }
}

/** Free all of them, also when one fails; then report the first failure. */
async function disposeAll(items: readonly Disposable[]): Promise<void> {
  const errors: unknown[] = [];
  for (const item of items) {
    try {
      await item.dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw errors[0];
  }
}

// ============================================================================
// Request -> conversation
// ============================================================================

/** node-llama-cpp's `ChatHistoryItem`, the kinds used here. */
type Turn =
  | { type: 'system'; text: string }
  | { type: 'user'; text: string }
  | { type: 'model'; response: string[] };

/** What the model gets for one request: nothing in it comes from anywhere else. */
interface Task {
  /** The system message, and what was said before the prompt. */
  readonly history: readonly Turn[];
  /** The user's last turn; empty when the request does not end with the user. */
  readonly prompt: string;
  /** How long the answer can be. */
  readonly maxTokens: number;
  /** How many messages of the request did not fit. */
  readonly leftOut: number;
}

/** Tokens that stay free, for what the library writes around an answer. */
const SPARE_TOKENS = 8;

/**
 * Turn a request into what the model gets, and make it fit into the context.
 *
 * node-llama-cpp shortens a conversation that does not fit too, but it can drop
 * the question with the rest and says nothing. So nothing longer than the
 * context may reach it. The oldest exchanges are left out here, whole ones: a
 * question with its answer, its tool calls and their results.
 */
function toTask(engine: Engine, request: IRChatRequest): Task {
  if (request.messages.length === 0) {
    throw new AdapterError({
      code: ErrorCode.INVALID_REQUEST,
      message: 'No messages in request',
    });
  }
  // As the Bridge does. The library takes 0, a negative number and NaN as "no limit".
  validateMaxTokens(request.parameters?.maxTokens, { backend: 'node-llamacpp-backend' });

  const system = request.messages
    .filter((message) => message.role === 'system')
    .map((message) => toText(message.content));
  // Without a system message, the default of the model's chat format stays.
  const head: Turn[] =
    system.length > 0
      ? [{ type: 'system', text: system.join('\n') }]
      : engine.chatWrapper.generateInitialChatHistory();

  const exchanges = toExchanges(request.messages.filter((message) => message.role !== 'system'));
  /** The conversation from an exchange on. It ends with a turn of the user. */
  const from = (first: number): Turn[] => {
    const turns = exchanges.slice(first).flatMap((exchange) => exchange.turns);
    return turns.at(-1)?.type === 'user' ? turns : [...turns, { type: 'user', text: '' }];
  };
  const count = (first: number): number =>
    engine.countTokens([...head, ...from(first), { type: 'model', response: [] }]);

  const wanted = request.parameters?.maxTokens ?? 512;
  const size = engine.contextSize - SPARE_TOKENS;
  const last = Math.max(exchanges.length - 1, 0);

  // The last exchange always stays. It may leave less room for the answer than
  // was asked for, but not less than a tenth of the context.
  let first = last;
  let tokens = count(last);
  if (tokens > size - Math.min(wanted, Math.floor(engine.contextSize / 10))) {
    throw new ValidationError({
      code: ErrorCode.CONTEXT_LENGTH_EXCEEDED,
      message:
        `The request does not fit into the context of the model: the system message and the last ` +
        `question have ${tokens} tokens and leave no room for an answer, the context has ` +
        `${engine.contextSize}. ` +
        'Shorten them or set a larger `contextSize`.',
      validationDetails: [
        {
          field: 'messages',
          value: tokens,
          reason: 'longer than the context',
          expected: `${size}`,
        },
      ],
      provenance: { backend: 'node-llamacpp-backend' },
    });
  }

  // Older exchanges get what the answer leaves, and at least half of the context.
  // Go back in growing steps, then search between the last two. So the cost
  // depends on the size of the context and not on the length of the conversation.
  const room = size - Math.min(wanted, Math.floor(engine.contextSize / 2));
  let tooFar = -1;
  for (let step = 1; first > 0 && tooFar < 0; step *= 2) {
    const next = Math.max(first - step, 0);
    const nextTokens = count(next);
    if (nextTokens <= room) {
      first = next;
      tokens = nextTokens;
    } else {
      tooFar = next;
    }
  }
  while (first - tooFar > 1 && tooFar >= 0) {
    const middle = (first + tooFar) >> 1;
    const middleTokens = count(middle);
    if (middleTokens <= room) {
      first = middle;
      tokens = middleTokens;
    } else {
      tooFar = middle;
    }
  }

  const turns = from(first);
  const prompt = turns.pop() as { text: string };
  return {
    history: [...head, ...turns],
    prompt: prompt.text,
    maxTokens: Math.min(wanted, size - tokens),
    leftOut: exchanges.slice(0, first).reduce((sum, exchange) => sum + exchange.messages, 0),
  };
}

/** A question of the user and everything up to the next one. */
interface Exchange {
  /** User and model alternate. */
  readonly turns: Turn[];
  /** How many messages of the request it is made of. */
  messages: number;
}

function toExchanges(messages: readonly IRMessage[]): Exchange[] {
  const exchanges: Exchange[] = [];
  let last: Turn | undefined;
  for (const message of messages) {
    const user = message.role !== 'assistant'; // a tool result is input, as the user's is
    const text = toText(message.content);
    let exchange = exchanges.at(-1);
    // Many chat templates refuse two turns of the same speaker in a row.
    const joins = last !== undefined && (last.type === 'user') === user;
    if (!exchange || (!joins && user && !isToolResult(message))) {
      exchange = { turns: [], messages: 0 };
      exchanges.push(exchange);
    }
    exchange.messages++;
    if (joins && last?.type === 'user') {
      last.text += `\n\n${text}`;
    } else if (joins && last?.type === 'model') {
      last.response[0] += `\n\n${text}`;
    } else {
      last = user ? { type: 'user', text } : { type: 'model', response: [text] };
      exchange.turns.push(last);
    }
  }
  return exchanges;
}

/** Some APIs send tool results as messages of the user. */
function isToolResult({ role, content }: IRMessage): boolean {
  return (
    role === 'tool' ||
    (typeof content !== 'string' && content.some((block) => block.type === 'tool_result'))
  );
}

/** The text of a message. Tool calls and results are written out; of images and the like there is a note. */
function toText(content: string | readonly MessageContent[]): string {
  if (typeof content === 'string') {
    return content;
  }
  return content
    .flatMap((block) => {
      switch (block.type) {
        case 'text':
          return [block.text];
        case 'tool_use':
          return [`Tool call ${block.name}: ${JSON.stringify(block.input)}`];
        case 'tool_result':
          return [`Tool result: ${toText(block.content)}`];
        default:
          return [contentToNote(block)];
      }
    })
    .join('\n');
}

/** Rough: four characters per token. */
function estimateUsage(
  { history, prompt }: Task,
  answer: string
): NonNullable<IRChatResponse['usage']> {
  const input = [
    ...history.map((turn) => (turn.type === 'model' ? turn.response.join('') : turn.text)),
    prompt,
  ].join('');
  const promptTokens = Math.ceil(input.length / 4);
  const completionTokens = Math.ceil(answer.length / 4);
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
}
