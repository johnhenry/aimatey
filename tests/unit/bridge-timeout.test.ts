/**
 * The `timeout` of a bridge and of a call (#613).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { ErrorCode, NetworkError } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { getHTTPStatusCode } from '@johnhenry/aimatey-http-core';
import type {
  BackendAdapter,
  BridgeConfig,
  IRChatRequest,
  IRStreamChunk,
  RequestOptions,
} from '@johnhenry/aimatey-types';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Needs `before` ms for its answer or first chunk, and `between` ms for the next. No signal ends it. */
function slow(before: number, between = 0, fail?: () => Error) {
  const signals: Array<AbortSignal | undefined> = [];
  const adapter = {
    metadata: {
      name: 'slow',
      version: '1',
      provider: 'Mock',
      capabilities: { streaming: true, chat: true, systemMessageStrategy: 'in-messages' },
    },
    async execute(request: IRChatRequest, signal?: AbortSignal) {
      signals.push(signal);
      await wait(before);
      if (fail) throw fail();
      return {
        message: { role: 'assistant', content: 'Hello' },
        finishReason: 'stop',
        metadata: request.metadata,
      };
    },
    async *executeStream(_request: IRChatRequest, signal?: AbortSignal) {
      signals.push(signal);
      await wait(before);
      yield { type: 'content', sequence: 0, delta: 'Hel' };
      await wait(between);
      yield { type: 'content', sequence: 1, delta: 'lo' };
      yield { type: 'done', sequence: 2, finishReason: 'stop' };
    },
  } as unknown as BackendAdapter;
  return { adapter, signals };
}

const ir = (): IRChatRequest => ({
  messages: [{ role: 'user', content: 'Hi' }],
  parameters: { model: 'm' },
  metadata: { requestId: 'r', timestamp: 0 },
});
const openai = { model: 'm', messages: [{ role: 'user' as const, content: 'Hi' }] };
const bridgeTo = (backend: BackendAdapter, config?: Partial<BridgeConfig>) =>
  new Bridge(new OpenAIFrontendAdapter(), backend, config);

const fail = () =>
  new NetworkError({ code: ErrorCode.NETWORK_ERROR, message: 'reset', provenance: {} });

/** What becomes of `work`, and after how many ms. */
async function outcome(work: Promise<unknown>) {
  const start = Date.now();
  const settled = work.then(
    (value) => ({ value, error: undefined, ms: Date.now() - start }),
    (error: any) => ({ value: undefined, error, ms: Date.now() - start })
  );
  await vi.runAllTimersAsync();
  return settled;
}
async function chunksOf(stream: AsyncIterable<unknown>) {
  const chunks: any[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const WHOLE: Record<string, (bridge: Bridge, options?: RequestOptions) => Promise<unknown>> = {
  'chat()': (bridge, options) => bridge.chat(openai, options),
  'executeIR()': (bridge, options) => bridge.executeIR(ir(), options),
};

describe.each(Object.entries(WHOLE))('%s', (_name, call) => {
  it.each([
    ['of the bridge', { timeout: 50 }, undefined],
    ['of the call', {}, { timeout: 50 }],
    ['of the call before that of the bridge', { timeout: 1000 }, { timeout: 50 }],
  ])('ends at the limit %s', async (_, config, options) => {
    const { adapter, signals } = slow(200);
    const { error, ms } = await outcome(call(bridgeTo(adapter, config) as never, options));
    expect(error).toMatchObject({ code: ErrorCode.PROVIDER_TIMEOUT, isRetryable: true });
    expect(ms).toBe(50);
    // A router takes that name for a failure, and other aborts not
    expect(signals[0]!.reason).toMatchObject({ name: 'TimeoutError' });
  });

  it.each([
    ['without a limit', {}, undefined],
    ['with 0 for the call', { timeout: 50 }, { timeout: 0 }],
    ['with a limit that is long enough', { timeout: 100_000 }, undefined],
  ])('waits %s', async (_, config, options) => {
    const { value, ms } = await outcome(
      call(bridgeTo(slow(90_000).adapter, config) as never, options)
    );
    expect(value).toBeDefined();
    expect(ms).toBe(90_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the caller can still cancel', async () => {
    const controller = new AbortController();
    const { adapter, signals } = slow(200);
    setTimeout(() => controller.abort(new Error('stop')), 10);
    await outcome(
      call(bridgeTo(adapter, { timeout: 1000 }) as never, { signal: controller.signal })
    );
    expect(signals[0]!.reason).toMatchObject({ message: 'stop' });
  });
});

it('the limit is for all retries and all backends together', async () => {
  const backends = [slow(40, 0, fail), slow(40, 0, fail), slow(40, 0, fail)];
  const router = new Router({ defaultBackend: '0' });
  backends.forEach(({ adapter }, index) => router.register(String(index), adapter));
  const bridge = bridgeTo(router, { timeout: 100, retries: 3 });
  const { error, ms } = await outcome(bridge.chat(openai));
  expect(error).toMatchObject({ code: ErrorCode.PROVIDER_TIMEOUT });
  expect(ms).toBe(100);
  expect(backends.map(({ signals }) => signals.length)).toEqual([1, 1, 1]);
  expect(bridge.getStats()).toMatchObject({ failedRequests: 1, successfulRequests: 0 });
});

it('the limit can pass between two retries', async () => {
  const { adapter, signals } = slow(0, 0, fail);
  const bridge = bridgeTo(adapter, { timeout: 300, retries: 5 });
  const { error, ms } = await outcome(bridge.chat(openai));
  expect(error).toMatchObject({ code: ErrorCode.PROVIDER_TIMEOUT, isRetryable: true });
  expect(error.cause).toMatchObject({ code: ErrorCode.NETWORK_ERROR });
  expect(getHTTPStatusCode(error)).toBe(504);
  expect(ms).toBe(300);
  expect(signals).toHaveLength(1);
  expect(bridge.getStats().errorBreakdown).toEqual({ [ErrorCode.PROVIDER_TIMEOUT]: 1 });
});

it('the last try keeps its error when there is time left', async () => {
  const { adapter } = slow(0, 0, fail);
  const { error } = await outcome(bridgeTo(adapter, { timeout: 5000, retries: 1 }).chat(openai));
  expect(error).toMatchObject({ code: ErrorCode.NETWORK_ERROR });
});

describe('a stream', () => {
  it('of a middleware can be without return()', async () => {
    const bridge = bridgeTo(slow(10).adapter, { timeout: 50 });
    bridge.useStreaming(async (_context, next) => {
      const iterator = (await next())[Symbol.asyncIterator]();
      return { [Symbol.asyncIterator]: () => ({ next: () => iterator.next() }) } as never;
    });
    const { value, error } = await outcome(chunksOf(bridge.executeIRStream(ir())));
    expect(error).toBeUndefined();
    expect((value as IRStreamChunk[]).at(-1)).toMatchObject({ type: 'done' });

    const late = bridgeTo(slow(200).adapter, { timeout: 50 });
    late.useStreaming(
      async () =>
        ({
          [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
        }) as never
    );
    const passed = await outcome(chunksOf(late.executeIRStream(ir())));
    expect(passed.value).toMatchObject([{ error: { code: ErrorCode.PROVIDER_TIMEOUT } }]);
  });

  it('has to begin in time', async () => {
    const bridge = bridgeTo(slow(200).adapter, { timeout: 50 });
    const { value } = await outcome(chunksOf(bridge.executeIRStream(ir())));
    expect(value).toEqual([
      expect.objectContaining({
        type: 'error',
        error: expect.objectContaining({ code: ErrorCode.PROVIDER_TIMEOUT }),
      }),
    ]);

    const thrown = await outcome(
      chunksOf(bridge.chatStream({ ...openai, stream: true }, { throwBeforeFirstChunk: true }))
    );
    expect(thrown.error).toMatchObject({ code: ErrorCode.PROVIDER_TIMEOUT });
    expect(thrown.ms).toBe(50);
    expect(bridge.getStats()).toMatchObject({ failedRequests: 1 });
  });

  it('can take longer once it has begun', async () => {
    const bridge = bridgeTo(slow(10, 500).adapter, { timeout: 50 });
    const { value, ms } = await outcome(chunksOf(bridge.executeIRStream(ir())));
    expect((value as IRStreamChunk[]).map(({ type }) => type)).toEqual([
      'content',
      'content',
      'done',
    ]);
    expect(ms).toBe(510);
    const chat = await outcome(chunksOf(bridge.chatStream({ ...openai, stream: true })));
    expect(JSON.stringify(chat.value)).toContain('"lo"');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('that the client leaves early keeps no timer', async () => {
    const bridge = bridgeTo(slow(10).adapter, { timeout: 100_000 });
    const stream = bridge.executeIRStream(ir());
    const first = stream.next();
    await vi.advanceTimersByTimeAsync(10);
    expect((await first).value).toMatchObject({ type: 'content' });
    const end = stream.return();
    await vi.runAllTimersAsync();
    await end;
    expect(vi.getTimerCount()).toBe(0);
  });
});
