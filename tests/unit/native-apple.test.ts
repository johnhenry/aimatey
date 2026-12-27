/**
 * Apple backend: a request ends when it is aborted, and its session is closed in every case.
 *
 * The library needs a Mac with Apple Intelligence, so its part is played by a mock here.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '@johnhenry/aimatey-errors';
import { AppleBackend } from '@johnhenry/aimatey-native-apple';
import type { IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const library = vi.hoisted(() => ({
  respond: undefined as unknown as (prompt: string, options: unknown) => Promise<unknown>,
  stream: undefined as unknown as (prompt: string, options: unknown) => AsyncGenerator<string>,
  close: undefined as unknown as () => Promise<void>,
  opened: 0,
  closed: 0,
  instructions: undefined as string | undefined,
  model: { isAvailable: true, availability: 'available' },
}));

vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  platform: () => 'darwin',
}));

vi.mock('@johnhenry/apple-foundation-models', () => ({
  SystemLanguageModel: {
    get default() {
      return library.model;
    },
  },
  SamplingMode: { Random: 'random', Greedy: 'greedy' },
  Instructions: class {
    constructor(readonly text: string) {}
  },
  LanguageModelSession: class {
    constructor(_model: unknown, _guardrails: unknown, _tools: unknown, i?: { text: string }) {
      library.opened++;
      library.instructions = i?.text;
    }
    respond(prompt: string, options: unknown) {
      return library.respond(prompt, options);
    }
    streamResponse(prompt: string, options: unknown) {
      return library.stream(prompt, options);
    }
    close() {
      library.closed++;
      return library.close();
    }
  },
}));

const request: IRChatRequest = {
  messages: [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hello' },
  ],
  parameters: { maxTokens: 9 },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
};

const never = <T>(): Promise<T> => new Promise<T>(() => {});

async function collect(stream: AsyncIterable<IRStreamChunk>): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

let backend: AppleBackend;
beforeEach(() => {
  backend = new AppleBackend({ samplingMode: 'random' });
  library.opened = library.closed = 0;
  library.model = { isAvailable: true, availability: 'available' };
  library.close = () => Promise.resolve();
  library.respond = (prompt) => Promise.resolve({ content: `re: ${prompt}` });
  library.stream = async function* () {
    yield 'one ';
    yield 'two';
  };
});

describe('Apple backend', () => {
  it('answers, with the options of the request, and closes the session', async () => {
    const respond = vi.fn(library.respond);
    library.respond = respond;
    expect(await backend.execute(request)).toMatchObject({
      message: { role: 'assistant', content: 're: hello' },
      metadata: { requestId: 'r', provenance: { backend: 'apple-backend' } },
    });
    expect(respond).toHaveBeenCalledWith('hello', { maximumResponseTokens: 9, sampling: 'random' });
    expect(library.instructions).toBe('be brief');
    expect(library).toMatchObject({ opened: 1, closed: 1 });
  });

  it('streams, and closes the session', async () => {
    const chunks = await collect(backend.executeStream(request));
    expect(chunks.map((chunk) => chunk.type)).toEqual(['start', 'content', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({ message: { content: 'one two' } });
    expect(library).toMatchObject({ opened: 1, closed: 1 });
  });

  it('closes the session after an error', async () => {
    library.respond = () => Promise.reject(new Error('guardrail'));
    await expect(backend.execute(request)).rejects.toThrow('guardrail');
    // eslint-disable-next-line require-yield
    library.stream = async function* () {
      throw new Error('guardrail');
    };
    const chunks = await collect(backend.executeStream(request));
    expect(chunks.at(-1)).toMatchObject({ type: 'error', error: { message: 'guardrail' } });
    expect(library).toMatchObject({ opened: 2, closed: 2 });
  });

  it('says that a retry does not help if this Mac does not have the model', async () => {
    library.model = { isAvailable: false, availability: 'deviceNotEligible' };
    const message = 'Apple Foundation Model is not available. Status: deviceNotEligible';
    await expect(backend.execute(request)).rejects.toMatchObject({ message, isRetryable: false });
    expect(await collect(backend.executeStream(request))).toMatchObject([
      { type: 'error', error: { message, details: { retryable: false } } },
    ]);
    expect(library.opened).toBe(0);
  });

  it('says that a retry may help after an error of the library', async () => {
    library.respond = () => Promise.reject(new Error('Swift process exited with code 1'));
    await expect(backend.execute(request)).rejects.toMatchObject({ isRetryable: true });
  });

  it('gives the answer although the session cannot be closed', async () => {
    library.close = () => Promise.reject(new Error('close failed'));
    expect(await backend.execute(request)).toMatchObject({ message: { content: 're: hello' } });
    expect((await collect(backend.executeStream(request))).at(-1)?.type).toBe('done');
  });

  it('closes the session when the reader stops early', async () => {
    let ended = false;
    library.stream = async function* () {
      try {
        yield 'one';
        await never();
      } finally {
        ended = true;
      }
    };
    for await (const chunk of backend.executeStream(request)) {
      if (chunk.type === 'content') {
        break;
      }
    }
    expect(ended).toBe(true);
    expect(library).toMatchObject({ opened: 1, closed: 1 });
  });

  describe('abort', () => {
    it('ends a request that waits for its answer', async () => {
      library.respond = never;
      const abort = new AbortController();
      const answer = backend.execute(request, abort.signal);
      await vi.waitFor(() => expect(library.opened).toBe(1));
      abort.abort();
      await expect(answer).rejects.toMatchObject({
        code: ErrorCode.STREAM_CANCELLED,
        isRetryable: false,
        cause: { name: 'AbortError' },
      });
      expect(library.closed).toBe(1);
    });

    it('ends a stream that waits for its next chunk', async () => {
      library.stream = async function* () {
        yield 'one';
        await never();
      };
      const abort = new AbortController();
      const chunks: IRStreamChunk[] = [];
      for await (const chunk of backend.executeStream(request, abort.signal)) {
        chunks.push(chunk);
        if (chunk.type === 'content') {
          setImmediate(() => abort.abort());
        }
      }
      expect(chunks.map((chunk) => chunk.type)).toEqual(['start', 'content', 'error']);
      expect(chunks.at(-1)).toMatchObject({ error: { code: ErrorCode.STREAM_CANCELLED } });
      expect(library.closed).toBe(1);
    });

    it('by a deadline is a timeout, which a retry can help', async () => {
      library.respond = never;
      library.stream = async function* () {
        yield 'one';
        await never();
      };
      await expect(backend.execute(request, AbortSignal.timeout(20))).rejects.toMatchObject({
        code: ErrorCode.PROVIDER_TIMEOUT,
        isRetryable: true,
        cause: { name: 'TimeoutError' },
      });
      const chunks = await collect(backend.executeStream(request, AbortSignal.timeout(20)));
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { code: ErrorCode.PROVIDER_TIMEOUT, details: { retryable: true } },
      });
      expect(library).toMatchObject({ opened: 2, closed: 2 });
    });

    it('before the request opens no session', async () => {
      const signal = AbortSignal.abort();
      await expect(backend.execute(request, signal)).rejects.toMatchObject({
        code: ErrorCode.STREAM_CANCELLED,
      });
      const chunks = await collect(backend.executeStream(request, signal));
      expect(chunks).toMatchObject([
        { type: 'error', error: { code: ErrorCode.STREAM_CANCELLED } },
      ]);
      expect(library.opened).toBe(0);
    });
  });
});
