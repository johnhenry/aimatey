/**
 * Retry middleware on streaming requests, and the error a retry middleware
 * rethrows (#192).
 */

import { describe, it, expect, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { GenericFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { createRetryMiddleware } from '@johnhenry/aimatey-middleware';
import { ProviderError, NetworkError, ErrorCode } from '@johnhenry/aimatey-errors';
import type { BackendAdapter, IRChatStream, IRStreamChunk } from '@johnhenry/aimatey-types';

type Attempt = 'throw' | 'error-chunk' | 'start-then-throw' | 'content-then-throw' | 'ok';

const blip = () =>
  new NetworkError({ code: ErrorCode.NETWORK_ERROR, message: 'blip', provenance: {} });

function backend(plan: Attempt[]) {
  let calls = 0;
  const adapter = {
    metadata: {
      name: 'flaky',
      version: '1',
      provider: 'flaky',
      capabilities: {
        streaming: true,
        multiModal: false,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
      },
    },
    fromIR: (x: unknown) => x,
    toIR: (x: unknown) => x,
    async execute() {
      throw blip();
    },
    async *executeStream(request: { metadata: never }): IRChatStream {
      const attempt = plan[calls++] ?? 'ok';
      if (attempt === 'throw') throw blip();
      if (attempt === 'error-chunk') {
        yield {
          type: 'error',
          sequence: 0,
          error: { code: 'NetworkError', message: 'blip', details: { retryable: true } },
        };
        return;
      }
      yield { type: 'start', sequence: 0, metadata: request.metadata };
      if (attempt === 'start-then-throw') throw blip();
      yield { type: 'content', sequence: 1, delta: 'ok' };
      if (attempt === 'content-then-throw') throw blip();
      yield { type: 'done', sequence: 2, finishReason: 'stop' };
    },
  } as unknown as BackendAdapter;
  return { adapter, calls: () => calls };
}

async function run(plan: Attempt[], maxAttempts = 3) {
  const { adapter, calls } = backend(plan);
  const bridge = new Bridge(new GenericFrontendAdapter(), adapter);
  const onRetry = vi.fn();
  bridge.use(createRetryMiddleware({ maxAttempts, initialDelay: 1, onRetry }));
  const chunks: IRStreamChunk[] = [];
  let thrown: unknown;
  try {
    for await (const chunk of bridge.chatStream({
      messages: [{ role: 'user', content: 'x' }],
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    } as never)) {
      chunks.push(chunk as IRStreamChunk);
    }
  } catch (error) {
    thrown = error;
  }
  return { chunks, thrown, calls: calls(), onRetry };
}

const types = (chunks: IRStreamChunk[]) => chunks.map((c) => c.type);

describe('retry middleware on streams', () => {
  it.each<Attempt>(['throw', 'error-chunk', 'start-then-throw'])(
    'retries a stream that fails before content (%s)',
    async (failure) => {
      const { chunks, thrown, calls } = await run([failure, failure, 'ok']);
      expect(thrown).toBeUndefined();
      expect(calls).toBe(3);
      expect(types(chunks)).toEqual(['start', 'content', 'done']);
    }
  );

  it.each<Attempt>(['throw', 'error-chunk'])(
    'delivers the failure once attempts run out (%s)',
    async (failure) => {
      const { chunks, thrown, calls } = await run([failure, failure], 2);
      expect(calls).toBe(2);
      if (failure === 'throw') {
        expect((thrown as Error).message).toContain('blip');
      } else {
        expect(types(chunks)).toEqual(['error']);
      }
    }
  );

  it('does not retry once content has been delivered', async () => {
    const { chunks, thrown, calls, onRetry } = await run(['content-then-throw']);
    expect(calls).toBe(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(types(chunks).filter((t) => t === 'content')).toHaveLength(1);
    expect((thrown as Error).message).toContain('blip');
  });
});

describe('retry middleware in front of a Router (#420)', () => {
  /** Fails `failures` times, then answers. */
  function flaky(failures: number, isRetryable = true) {
    let calls = 0;
    const attempt = () => {
      if (calls++ < failures) {
        throw new ProviderError({
          code: ErrorCode.PROVIDER_UNAVAILABLE,
          message: '503 down',
          isRetryable,
          provenance: {},
        });
      }
    };
    const { adapter } = backend([]);
    const answering = {
      ...adapter,
      async execute({ metadata }: { metadata: never }) {
        attempt();
        return { message: { role: 'assistant', content: 'ok' }, finishReason: 'stop', metadata };
      },
      async *executeStream(request: never): IRChatStream {
        attempt();
        yield* adapter.executeStream!(request);
      },
    } as unknown as BackendAdapter;
    return { adapter: answering, calls: () => calls };
  }

  const request = {
    messages: [{ role: 'user', content: 'x' }],
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  } as never;

  const strategies = ['sequential', 'parallel', 'none'] as const;
  const cases = strategies.flatMap((strategy) => [1, 2].map((count) => [strategy, count] as const));

  function setup(strategy: (typeof strategies)[number], count: number, isRetryable?: boolean) {
    const router = new Router({ fallbackStrategy: strategy });
    const backends = Array.from({ length: count }, () => flaky(1, isRetryable));
    backends.forEach(({ adapter }, i) => router.register(`b${i}`, adapter));
    const bridge = new Bridge(new GenericFrontendAdapter(), router);
    bridge.use(createRetryMiddleware({ maxAttempts: 3, initialDelay: 1 }));
    const calls = () => backends.reduce((sum, b) => sum + b.calls(), 0);
    return { bridge, calls };
  }

  async function stream(bridge: Bridge): Promise<IRStreamChunk[]> {
    const chunks: IRStreamChunk[] = [];
    for await (const chunk of bridge.chatStream(request) as AsyncIterable<IRStreamChunk>) {
      chunks.push(chunk);
    }
    return chunks;
  }

  it.each(cases)('retries chat() (fallback %s, %i backends)', async (strategy, count) => {
    const { bridge } = setup(strategy, count);
    expect(await bridge.chat(request)).toMatchObject({ message: { content: 'ok' } });
  });

  it.each(cases)('retries a stream (fallback %s, %i backends)', async (strategy, count) => {
    const { bridge } = setup(strategy, count);
    expect(types(await stream(bridge))).toEqual(['start', 'content', 'done']);
  });

  it.each(cases)('leaves a permanent error (fallback %s, %i backends)', async (strategy, count) => {
    const tried = strategy === 'none' ? 1 : count;
    const chat = setup(strategy, count, false);
    await expect(chat.bridge.chat(request)).rejects.toMatchObject({ isRetryable: false });
    expect(chat.calls()).toBe(tried);

    const streamed = setup(strategy, count, false);
    expect(types(await stream(streamed.bridge))).toEqual(['error']);
    expect(streamed.calls()).toBe(tried);
  });

  describe('when a parallel fallback is cut off, not failed', () => {
    /** `a` fails with a retryable error, `b` runs until it is cut. */
    async function cutOff(cut: (router: Router, abort: AbortController) => void) {
      const first = flaky(Infinity);
      let started!: () => void;
      const running = new Promise<void>((resolve) => (started = resolve));
      const slow = {
        ...backend([]).adapter,
        execute: (_request: never, signal: AbortSignal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason as Error));
            started();
          }),
      } as unknown as BackendAdapter;
      const router = new Router({ fallbackStrategy: 'parallel' })
        .register('a', first.adapter)
        .register('b', slow);
      const bridge = new Bridge(new GenericFrontendAdapter(), router);
      const onRetry = vi.fn();
      bridge.use(createRetryMiddleware({ maxAttempts: 3, initialDelay: 1, onRetry }));
      const abort = new AbortController();
      const failure = bridge.chat(request, { signal: abort.signal }).catch((e: unknown) => e);
      await running;
      cut(router, abort);
      const error = await failure;
      expect(onRetry).not.toHaveBeenCalled();
      expect(first.calls()).toBe(1);
      return error as Error & { isRetryable?: boolean };
    }

    it('by the caller', async () => {
      const error = await cutOff((_router, abort) => abort.abort());
      expect(error.isRetryable ?? false).toBe(false);
    });

    it('by unregister({ abort: true })', async () => {
      const error = await cutOff((router) => router.unregister('b', { abort: true }));
      expect(error.isRetryable ?? false).toBe(false);
    });
  });

  it.each([true, false])('says it with throwBeforeFirstChunk (%s)', async (isRetryable) => {
    const router = new Router().register('only', flaky(1, isRetryable).adapter);
    const bridge = new Bridge(new GenericFrontendAdapter(), router);
    const read = async () => {
      for await (const _chunk of bridge.chatStream(request, { throwBeforeFirstChunk: true })) {
        // nothing arrives
      }
    };
    await expect(read()).rejects.toMatchObject({ message: '503 down', isRetryable });
  });

  it('names the failure of the only backend', async () => {
    const router = new Router().register('only', flaky(1).adapter);
    await expect(router.execute(request)).rejects.toMatchObject({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      attemptedBackends: ['only'],
      cause: { message: '503 down' },
    });
  });
});

describe('the error retry middleware rethrows (#192)', () => {
  it('keeps its class, message and code', async () => {
    const original = new ProviderError({
      code: ErrorCode.PROVIDER_UNAVAILABLE,
      message: '503 down',
      isRetryable: true,
      provenance: {},
    });
    const middleware = createRetryMiddleware({ maxAttempts: 2, initialDelay: 1 });
    const error = (await middleware({ request: {} } as never, () => Promise.reject(original)).catch(
      (e: unknown) => e
    )) as ProviderError;

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.message).toBe('503 down');
    expect(error.name).toBe('ProviderError');
    expect(error.code).toBe(ErrorCode.PROVIDER_UNAVAILABLE);
    expect(error.stack).toBe(original.stack);
    expect(error.details).toMatchObject({ retryAttempts: 2, retrySuccess: false });
    expect(original.details).not.toHaveProperty('retryAttempts');
  });
});
