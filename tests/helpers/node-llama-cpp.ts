/**
 * A stand-in for `node-llama-cpp`, which is an optional peer and needs a model
 * file. `vitest.config.ts` points the package name here, because `vi.mock`
 * cannot replace a package that is not installed.
 *
 * Like the real `LlamaChatSession`, it keeps what was said in a session and
 * shows all of it to the model at the next prompt. And like the real one, it
 * shortens a conversation that does not fit, down to the system message, and
 * says nothing about it.
 */
type Item = { type: string; text?: string; response?: string[] };
export interface PromptOptions {
  signal?: AbortSignal;
  onTextChunk?: (text: string) => void;
  maxTokens?: number;
}

export const llama = {
  /** What the model was shown, one entry per prompt. */
  seen: [] as unknown[],
  /** Writes the answer to a prompt. */
  answer: undefined as unknown as (prompt: string, options: PromptOptions) => Promise<string>,
  running: 0,
  mostRunning: 0,
  /** Tokens left in the sequence by earlier prompts. */
  leftover: [] as string[],
  disposed: [] as string[],
  openSessions: 0,
  loadModel: undefined as undefined | (() => Promise<void>),
  createContext: undefined as undefined | (() => Promise<void>),
  contextSize: 2048,
  /** Why the model stopped. */
  stopReason: 'eogToken',
  /** How many tokens were counted, for all conversations together. */
  counted: 0,
  /** The limit of the last prompt. */
  maxTokens: undefined as number | undefined,
};

/** One token per word, and one around each turn. */
const chatWrapper = {
  generateInitialChatHistory: (): Item[] => [{ type: 'system', text: 'default' }],
  generateContextState: ({ chatHistory }: { chatHistory: Item[] }) => ({
    contextText: {
      tokenize: () => {
        const tokens = chatHistory.flatMap((item) => [
          item.type,
          ...(item.text ?? item.response?.join(' ') ?? '').split(/\s+/).filter(Boolean),
        ]);
        llama.counted += tokens.length;
        return tokens;
      },
    },
  }),
};

const sequence = {
  clearHistory: () => {
    llama.leftover = [];
    return Promise.resolve();
  },
};
const part = (name: string): { dispose: () => Promise<void> } => ({
  dispose: () => {
    if (llama.running > 0) {
      throw new Error(`${name} freed while a generation runs`);
    }
    llama.disposed.push(name);
    return Promise.resolve();
  },
});
export class LlamaChatSession {
  private history: Item[] = [{ type: 'system', text: 'default' }];
  readonly chatWrapper = chatWrapper;
  constructor() {
    llama.openSessions++;
  }
  getChatHistory(): Item[] {
    return structuredClone(this.history);
  }
  setChatHistory(history: Item[]): void {
    this.history = structuredClone(history);
  }
  async promptWithMeta(text: string, options: PromptOptions = {}): Promise<unknown> {
    this.history.push({ type: 'user', text });
    const tokens = chatWrapper.generateContextState({ chatHistory: this.history }).contextText;
    if (tokens.tokenize().length >= llama.contextSize) {
      this.history = this.history.filter(({ type }) => type === 'system');
    }
    llama.maxTokens = options.maxTokens;
    llama.seen.push({ history: structuredClone(this.history), leftover: [...llama.leftover] });
    llama.leftover.push(text);
    llama.running++;
    llama.mostRunning = Math.max(llama.mostRunning, llama.running);
    try {
      const answer = await llama.answer(text, options);
      this.history.push({ type: 'model', response: [answer] });
      return { responseText: answer, stopReason: llama.stopReason };
    } finally {
      llama.running--;
    }
  }
  dispose(): void {
    llama.openSessions--;
  }
}
export const getLlama = () =>
  Promise.resolve({
    ...part('llama'),
    loadModel: async () => {
      await llama.loadModel?.();
      return {
        ...part('model'),
        createContext: async () => {
          await llama.createContext?.();
          return {
            ...part('context'),
            contextSize: llama.contextSize,
            getSequence: () => sequence,
          };
        },
      };
    },
  });
