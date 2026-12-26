/**
 * node-llama-cpp backend: every request is a conversation of its own (nothing
 * said in one request may reach another), and nothing keeps the model busy
 * after a request has ended.
 *
 * The library is played by `tests/helpers/node-llama-cpp.ts`.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { ErrorCode } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter, type OpenAIStreamChunk } from '@johnhenry/aimatey-frontend';
import type { IRChatRequest, IRMessage, IRStreamChunk } from '@johnhenry/aimatey-types';
import { NodeLlamaCppBackend } from '@johnhenry/aimatey-native-node-llamacpp';
import { llama, type PromptOptions } from '../helpers/node-llama-cpp.js';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Says its prompt back, word by word, and stops when it is told to. */
const echo = async (prompt: string, { signal, onTextChunk }: PromptOptions): Promise<string> => {
  let text = '';
  for (const word of `echo ${prompt}`.split(/(?= )/)) {
    await tick();
    signal?.throwIfAborted();
    text += word;
    onTextChunk?.(word);
  }
  return text;
};

/** Writes one word, then generates until it is told to stop. */
const endless = (_prompt: string, { signal, onTextChunk }: PromptOptions): Promise<string> =>
  new Promise((_resolve, reject) => {
    onTextChunk?.('one');
    if (signal?.aborted) {
      reject(signal.reason as Error);
    }
    signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
  });

function request(messages: string | IRMessage[]): IRChatRequest {
  return {
    messages: typeof messages === 'string' ? [{ role: 'user', content: messages }] : messages,
    parameters: {},
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  };
}

async function collect(stream: AsyncIterable<IRStreamChunk>): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

const deltas = (chunks: IRStreamChunk[]): string =>
  chunks.map((chunk) => (chunk.type === 'content' ? chunk.delta : '')).join('');

describe('native-node-llamacpp', () => {
  let backend: NodeLlamaCppBackend;
  const ask = async (text: string): Promise<unknown> =>
    (await backend.execute(request(text))).message.content;
  const says = (text: string): unknown => [{ type: 'text', text }];

  beforeEach(async () => {
    Object.assign(llama, {
      seen: [],
      answer: echo,
      running: 0,
      mostRunning: 0,
      leftover: [],
      disposed: [],
      openSessions: 0,
      loadModel: undefined,
      createContext: undefined,
      contextSize: 2048,
      stopReason: 'eogToken',
      counted: 0,
    });
    backend = new NodeLlamaCppBackend({ modelPath: '/model.gguf' });
    await backend.initialize();
  });

  describe('a request sees only its own conversation', () => {
    const only = (text: string): unknown => ({
      history: [
        { type: 'system', text: 'default' },
        { type: 'user', text },
      ],
      leftover: [],
    });

    it('one after the other', async () => {
      await backend.execute(request('my door code is 7731'));
      await collect(backend.executeStream(request('second')));
      await backend.execute(request('third'));
      expect(llama.seen).toEqual([only('my door code is 7731'), only('second'), only('third')]);
    });

    it('at the same time, and each gets its own answer', async () => {
      const [first, second, third] = await Promise.all([
        ask('alice'),
        collect(backend.executeStream(request('bob'))),
        ask('carol'),
      ]);
      expect(first).toEqual(says('echo alice'));
      expect(deltas(second)).toBe('echo bob');
      expect(third).toEqual(says('echo carol'));
      expect(llama.mostRunning).toBe(1);
      expect(llama.seen).toHaveLength(3);
      expect(llama.seen).toEqual(
        expect.arrayContaining([only('alice'), only('bob'), only('carol')])
      );
    });

    it('also after a request that failed or was aborted', async () => {
      llama.answer = () => Promise.reject(new Error('out of memory'));
      await expect(backend.execute(request('secret one'))).rejects.toThrow('out of memory');
      llama.answer = endless;
      const abort = new AbortController();
      const aborted = backend.execute(request('secret two'), abort.signal);
      await tick();
      abort.abort();
      await expect(aborted).rejects.toMatchObject({ code: ErrorCode.STREAM_CANCELLED });
      llama.answer = echo;
      await backend.execute(request('next'));
      expect(llama.seen.at(-1)).toEqual(only('next'));
      expect(llama.openSessions).toBe(0);
    });
  });

  it('passes the whole conversation of the request on', async () => {
    await backend.execute(
      request([
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'my dog is Bruno' },
        { role: 'assistant', content: 'noted' },
        { role: 'user', content: [{ type: 'text', text: 'weather there?' }] },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't', name: 'weather', input: { city: 'Rome' } }],
        },
        { role: 'tool', content: [{ type: 'tool_result', toolUseId: 't', content: 'sunny' }] },
        { role: 'user', content: 'and my dog?' },
      ])
    );
    expect(llama.seen).toEqual([
      {
        history: [
          { type: 'system', text: 'be brief' },
          { type: 'user', text: 'my dog is Bruno' },
          { type: 'model', response: ['noted'] },
          { type: 'user', text: 'weather there?' },
          { type: 'model', response: ['Tool call weather: {"city":"Rome"}'] },
          { type: 'user', text: 'Tool result: sunny\n\nand my dog?' },
        ],
        leftover: [],
      },
    ]);
  });

  describe('a conversation that is longer than the context', () => {
    /** Each exchange has 12 tokens: 2 turns of 5 words, and one token around each. */
    const exchanges = (count: number): IRMessage[] =>
      Array.from({ length: count }, (_, i): IRMessage[] => [
        { role: 'user', content: `question ${i} in five words` },
        { role: 'assistant', content: `answer ${i} in five words` },
      ]).flat();
    const long = (count: number, last: IRMessage[], maxTokens = 20): IRChatRequest => ({
      ...request([{ role: 'system', content: 'be brief' }, ...exchanges(count), ...last]),
      parameters: { maxTokens },
    });
    const question: IRMessage = { role: 'user', content: 'the last question' };
    const seen = (): Array<{ type: string; text?: string; response?: string[] }> =>
      (llama.seen.at(-1) as { history: [] }).history;

    beforeEach(async () => {
      llama.contextSize = 100;
      backend = new NodeLlamaCppBackend({ modelPath: '/model.gguf' });
      await backend.initialize();
    });

    it.each([5, 6, 7, 40, 400])('keeps the system message and the question (%i)', async (count) => {
      const { metadata } = await backend.execute(long(count, [question]));
      const history = seen();
      expect(history[0]).toEqual({ type: 'system', text: 'be brief' });
      expect(history.at(-1)).toEqual({ type: 'user', text: 'the last question' });
      expect(history.slice(1, -1)).toHaveLength(2 * 5); // 3 + 5 * 12 + 4 + 1 = 68 of 72
      expect(history[1]).toEqual({ type: 'user', text: `question ${count - 5} in five words` });
      expect(metadata.warnings ?? []).toEqual(
        count === 5
          ? []
          : [
              expect.objectContaining({
                category: 'token-limit-exceeded',
                details: { leftOut: 2 * (count - 5) },
              }),
            ]
      );
      expect(llama.maxTokens).toBe(20);
    });

    it('says so in the first chunk of a stream', async () => {
      const [start] = await collect(backend.executeStream(long(40, [question])));
      expect(start).toMatchObject({
        type: 'start',
        metadata: { warnings: [{ category: 'token-limit-exceeded' }] },
      });
    });

    it('counts about as much for a very long one as for a long one', async () => {
      await backend.execute(long(20, [question]));
      const { counted } = llama;
      llama.counted = 0;
      await backend.execute(long(20_000, [question]));
      expect(llama.counted).toBeLessThan(counted * 2);
    });

    it('never separates a tool result from its question', async () => {
      const call: IRMessage[] = [
        { role: 'user', content: 'weather in Rome please now' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'w', input: {} }] },
        { role: 'tool', content: [{ type: 'tool_result', toolUseId: 't', content: 'sunny' }] },
      ];
      await backend.execute(long(40, call));
      expect(seen().slice(-3)).toEqual([
        { type: 'user', text: 'weather in Rome please now' },
        { type: 'model', response: ['Tool call w: {}'] },
        { type: 'user', text: 'Tool result: sunny' },
      ]);

      const answered: IRMessage[] = [...call, { role: 'assistant', content: 'It is sunny.' }];
      for (const filler of [30, 35, 40, 45, 50, 55, 60]) {
        const words = 'word '.repeat(filler);
        await backend.execute(long(0, [...answered, { role: 'user', content: words }]));
        const texts = JSON.stringify(seen());
        expect(texts.includes('Tool result')).toBe(texts.includes('weather in Rome'));
      }
      expect(JSON.stringify(seen())).not.toContain('Tool');
    });

    it('fails when the system message and the question alone do not fit', async () => {
      const big = long(3, [{ role: 'user', content: 'word '.repeat(90) }]);
      await expect(backend.execute(big)).rejects.toMatchObject({
        code: ErrorCode.CONTEXT_LENGTH_EXCEEDED,
        isRetryable: false,
        message: expect.stringContaining('the context has 100'),
      });
      expect((await collect(backend.executeStream(big))).at(-1)).toMatchObject({
        type: 'error',
        error: { code: ErrorCode.CONTEXT_LENGTH_EXCEEDED },
      });
      expect(llama.seen).toHaveLength(0);
      expect(await ask('small')).toEqual(says('echo small'));
    });

    it('ends the answer with the context, so that nothing is lost while it is written', async () => {
      llama.stopReason = 'maxTokens';
      const { finishReason } = await backend.execute(long(40, [question], 4096));
      // Half of the context for the conversation: 3 + 2 * 12 + 4 + 1 = 32 of 42
      expect(seen().slice(1, -1)).toHaveLength(2 * 2);
      expect(llama.maxTokens).toBe(100 - 8 - 32);
      expect(finishReason).toBe('length');
      const chunks = await collect(backend.executeStream(long(1, [question])));
      expect(chunks.at(-1)).toMatchObject({ type: 'done', finishReason: 'length' });
    });
  });

  it.each([0, -1, Number.NaN, 1.5, Infinity])('refuses maxTokens %s', async (maxTokens) => {
    const invalid = { ...request('hi'), parameters: { maxTokens } };
    await expect(backend.execute(invalid)).rejects.toMatchObject({
      code: ErrorCode.INVALID_PARAMETERS,
    });
    expect(await collect(backend.executeStream(invalid))).toMatchObject([
      { type: 'error', error: { code: ErrorCode.INVALID_PARAMETERS } },
    ]);
    expect(llama.seen).toEqual([]);
  });

  it('uses 512 without maxTokens', async () => {
    await backend.execute({ ...request('hi'), parameters: { maxTokens: undefined } });
    expect(llama.maxTokens).toBe(512);
  });

  it('streams while the model writes, not after it', async () => {
    llama.answer = endless;
    const stream = backend.executeStream(request('go'));
    expect((await stream.next()).value).toMatchObject({ type: 'start', sequence: 0 });
    expect((await stream.next()).value).toMatchObject({
      type: 'content',
      delta: 'one',
      sequence: 1,
    });
    expect(llama.running).toBe(1);
    await stream.return(undefined);
  });

  it('streams to an OpenAI client', async () => {
    const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
    let text = '';
    const chunks = await bridge.chatStream({
      model: 'local',
      messages: [{ role: 'user', content: 'hello' }],
      stream: true,
    });
    for await (const chunk of chunks) {
      expect(chunk).not.toHaveProperty('error');
      text += (chunk as OpenAIStreamChunk).choices[0]?.delta.content ?? '';
    }
    expect(text).toBe('echo hello');
  });

  describe('the model is free for the next request', () => {
    it('after an abort', async () => {
      llama.answer = endless;
      const abort = new AbortController();
      const chunks = collect(backend.executeStream(request('first'), abort.signal));
      await tick();
      llama.answer = echo;
      const next = ask('next');
      abort.abort();
      expect((await chunks).at(-1)).toMatchObject({
        type: 'error',
        error: { code: ErrorCode.STREAM_CANCELLED },
      });
      expect(await next).toEqual(says('echo next'));
    });

    it('after an abort while waiting, which does not reach the model', async () => {
      const first = ask('first');
      const abort = new AbortController();
      const waiting = backend.execute(request('waiting'), abort.signal);
      const last = ask('last');
      abort.abort();
      await expect(waiting).rejects.toMatchObject({ code: ErrorCode.STREAM_CANCELLED });
      expect(await first).toEqual(says('echo first'));
      expect(await last).toEqual(says('echo last'));
      expect(llama.seen).toHaveLength(2);
    });

    it('not for a request that was aborted before it began', async () => {
      await expect(backend.execute(request('never'), AbortSignal.abort())).rejects.toMatchObject({
        code: ErrorCode.STREAM_CANCELLED,
      });
      expect(llama.seen).toHaveLength(0);
    });

    it('after the reader left the stream', async () => {
      llama.answer = endless;
      for await (const chunk of backend.executeStream(request('first'))) {
        if (chunk.type === 'content') break;
      }
      llama.answer = echo;
      expect(await ask('next')).toEqual(says('echo next'));
    });

    it('when a reader stops reading and says nothing', async () => {
      const stream = backend.executeStream(request('a long answer'));
      await stream.next();
      await stream.next();
      expect(await ask('next')).toEqual(says('echo next'));
    });
  });

  describe('dispose()', () => {
    it('stops running and waiting requests, then frees everything', async () => {
      llama.answer = endless;
      const running = backend.execute(request('running'));
      const waiting = collect(backend.executeStream(request('waiting')));
      const settled = Promise.allSettled([running, waiting]);
      await tick();
      await backend.dispose();
      expect(llama.disposed).toEqual(['context', 'model', 'llama']);
      const [first, second] = await settled;
      expect(first).toMatchObject({ status: 'rejected', reason: { isRetryable: false } });
      expect(second).toMatchObject({ status: 'fulfilled' });
      expect((await waiting).at(-1)).toMatchObject({
        type: 'error',
        error: { message: 'The node-llama-cpp backend was disposed.' },
      });
      expect(llama.openSessions).toBe(0);

      llama.answer = echo;
      expect(await ask('again')).toEqual(says('echo again')); // loads the model again
    });

    it('frees a model that was still loading', async () => {
      const other = new NodeLlamaCppBackend({ modelPath: '/model.gguf' });
      let finish!: () => void;
      llama.loadModel = () => new Promise((resolve) => (finish = resolve));
      const loading = other.initialize();
      loading.catch(() => {});
      await tick();
      await other.dispose();
      finish();
      await expect(loading).rejects.toThrow('disposed while the model was loading');
      expect(llama.disposed).toEqual(['context', 'model', 'llama']);
    });
  });

  it('loads again for a request after dispose() during a load', async () => {
    const other = new NodeLlamaCppBackend({ modelPath: '/model.gguf' });
    const finish: Array<() => void> = [];
    llama.loadModel = () => new Promise((resolve) => finish.push(resolve));
    const first = other.execute(request('first'));
    first.catch(() => {});
    await tick();
    await other.dispose();
    const second = other.execute(request('second'));
    await tick();
    finish[0]!();
    await expect(first).rejects.toThrow('disposed while the model was loading');
    // The second load still runs, and a third request does not start one more.
    await expect(other.execute(request('third'))).rejects.toMatchObject({
      code: ErrorCode.MODEL_LOADING,
    });
    finish[1]!();
    expect((await second).message.content).toEqual(says('echo second'));
    expect(finish).toHaveLength(2);
  });

  it('frees what was loaded when a later step of the load fails', async () => {
    const other = new NodeLlamaCppBackend({ modelPath: '/model.gguf' });
    llama.createContext = () => Promise.reject(new Error('not enough memory'));
    await expect(other.initialize()).rejects.toThrow('not enough memory');
    expect(llama.disposed).toEqual(['model', 'llama']);
  });
});
