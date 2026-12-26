/**
 * Replicate answers with a prediction that is polled until it has ended (#444).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplicateBackendAdapter, type ReplicateConfig } from '@johnhenry/aimatey-backend';
import { Router } from '@johnhenry/aimatey-core';
import type { IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const base = 'https://api.replicate.com/v1/predictions';
const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'm' },
  stream: true,
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

let calls: Array<{ call: string; init: RequestInit }>;

/** The prediction in each of these states in turn, and in the last one from then on. */
function predictions(...states: Array<Record<string, unknown> | Response>) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    calls.push({ call: `${init!.method} ${String(url)}`, init: init! });
    init!.signal?.throwIfAborted();
    if (String(url).endsWith('/cancel')) return Response.json({ id: 'p', status: 'canceled' });
    const state = states.length > 1 ? states.shift()! : states[0]!;
    if (state instanceof Response) return state;
    return Response.json({ id: 'p', urls: { get: `${base}/p` }, ...state });
  });
}

async function run(
  signal?: AbortSignal,
  onStart?: () => void,
  config: Partial<ReplicateConfig> = {}
): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  const adapter = new ReplicateBackendAdapter({ apiKey: 'k', ...config });
  for await (const chunk of adapter.executeStream(request, signal)) {
    chunks.push(chunk);
    onStart?.();
  }
  return chunks;
}

beforeEach(() => {
  calls = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const names = () => calls.map(({ call }) => call);
const created = `POST ${base}`;
const polled = `GET ${base}/p`;
const cancelled = `POST ${base}/p/cancel`;

describe('Replicate executeStream', () => {
  it('waits for the prediction and gives its output as one chunk', async () => {
    predictions(
      { status: 'starting' },
      { status: 'processing', output: ['Hel'] },
      {
        status: 'succeeded',
        output: ['Hel', 'lo'],
      }
    );
    const result = run();
    await vi.advanceTimersByTimeAsync(2000);
    const chunks = await result;
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    expect(chunks.map((c) => c.sequence)).toEqual([0, 1, 2]);
    expect(chunks[1]).toMatchObject({ delta: 'Hello' });
    expect(chunks[2]).toMatchObject({
      finishReason: 'stop',
      message: { role: 'assistant', content: 'Hello' },
    });
    expect(names()).toEqual([created, polled, polled]);
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ stream: false });
  });

  it.each([
    [{ status: 'failed', error: 'out of memory', output: ['Hel'] }, 'failed: out of memory'],
    [{ status: 'canceled', output: ['Hel'] }, 'was canceled'],
    [{ status: 'aborted' }, 'was aborted'],
  ])('ends with an error for %j', async (state, message) => {
    predictions(state);
    const chunks = await run();
    expect(chunks.map((c) => c.type)).toEqual(['start', 'error']);
    expect(chunks[1]).toMatchObject({
      error: { message: `Replicate prediction ${message}`, details: { retryable: false } },
    });
    expect(names()).toEqual([created]);
  });

  it('ends with an error when the prediction cannot be created', async () => {
    predictions(Response.json({ detail: 'no such version' }, { status: 422 }));
    const chunks = await run();
    expect(chunks.map((c) => c.type)).toEqual(['start', 'error']);
    expect(chunks[1]).toMatchObject({ error: { details: { statusCode: 422 } } });
    expect(names()).toEqual([created]);
  });

  it('creates no prediction for a consumer that stops at the start', async () => {
    predictions({ status: 'succeeded', output: 'Hi' });
    for await (const _ of new ReplicateBackendAdapter({ apiKey: 'k' }).executeStream(request)) {
      break;
    }
    expect(calls).toEqual([]);
  });
});

describe.each(['execute', 'executeStream'] as const)('Replicate %s', (method) => {
  /** The message of the failure. */
  const failure = async (
    signal?: AbortSignal,
    config?: Partial<ReplicateConfig>
  ): Promise<string> => {
    if (method === 'executeStream') {
      const last = (await run(signal, undefined, config)).at(-1)!;
      return last.type === 'error' ? last.error.message : last.type;
    }
    return new ReplicateBackendAdapter({ apiKey: 'k', ...config }).execute(request, signal).then(
      () => 'done',
      (error: Error) => error.message
    );
  };

  it('cancels the prediction at once when the caller aborts', async () => {
    predictions({ status: 'processing' });
    const controller = new AbortController();
    const result = failure(controller.signal);
    await vi.advanceTimersByTimeAsync(1500);
    expect(names()).toEqual([created, polled]);
    controller.abort(new DOMException('stop it', 'AbortError'));
    expect(await result).toContain('stop it');
    expect(names()).toEqual([created, polled, cancelled]);
    expect(new Headers(calls[2]!.init.headers).get('authorization')).toBe('Token k');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels the prediction when a poll fails', async () => {
    predictions({ status: 'processing' }, new Response('{}', { status: 500 }));
    const result = failure();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).not.toBe('done');
    expect(names()).toEqual([created, polled, cancelled]);
  });

  it('cancels the prediction when it takes too long', async () => {
    predictions({ status: 'processing' });
    const result = failure();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await result).toContain('timed out');
    expect(names()).toHaveLength(62);
    expect(names().at(-1)).toBe(cancelled);
  });

  it('takes the answer of the last poll', async () => {
    predictions(...Array.from({ length: 60 }, () => ({ status: 'processing' })), {
      status: 'succeeded',
      output: 'Hi',
    });
    const result = failure();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await result).toBe('done');
    expect(names()).toHaveLength(61);
  });

  it('waits as long as `maxWaitMs` says', async () => {
    predictions(...Array.from({ length: 90 }, () => ({ status: 'starting' })), {
      status: 'succeeded',
      output: 'Hi',
    });
    const result = failure(undefined, { maxWaitMs: 120_000 });
    await vi.advanceTimersByTimeAsync(91_000);
    expect(await result).toBe('done');
  });

  it('polls a last time at the deadline', async () => {
    predictions({ status: 'processing' });
    const result = failure(undefined, { maxWaitMs: 1500 });
    await vi.advanceTimersByTimeAsync(1499);
    expect(names()).toEqual([created, polled]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toContain('timed out (');
    expect(names()).toEqual([created, polled, polled, cancelled]);
  });

  it('counts the time of slow polls', async () => {
    predictions({ status: 'processing' });
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (init!.method === 'GET') await new Promise((resolve) => setTimeout(resolve, 2000));
      return answer(url, init);
    });
    const result = failure(undefined, { maxWaitMs: 5000 });
    await vi.advanceTimersByTimeAsync(6000);
    expect(await result).toContain('timed out');
    expect(names()).toEqual([created, polled, polled, cancelled]);
  });
});

describe('Replicate, a model that is still starting at the deadline', () => {
  const config = { apiKey: 'k', maxWaitMs: 1000 };

  it('fails execute as MODEL_LOADING, and another failure not', async () => {
    predictions({ status: 'starting' });
    const starting = expect(new ReplicateBackendAdapter(config).execute(request)).rejects;
    const loading = starting.toMatchObject({ code: 'MODEL_LOADING', isRetryable: true });
    await vi.advanceTimersByTimeAsync(1000);
    await loading;

    predictions({ status: 'processing' });
    const running = expect(new ReplicateBackendAdapter(config).execute(request)).rejects;
    const failed = running.toMatchObject({ code: 'PROVIDER_ERROR', isRetryable: true });
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
  });

  it('ends a stream with that code', async () => {
    predictions({ status: 'starting' });
    const result = run(undefined, undefined, config);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await result).at(-1)).toMatchObject({
      type: 'error',
      error: { code: 'MODEL_LOADING', details: { errorCode: 'MODEL_LOADING', retryable: true } },
    });
  });

  it.each(['execute', 'executeStream'] as const)(
    'does not open the breaker of a router in %s',
    async (method) => {
      const router = new Router({ enableCircuitBreaker: true, circuitBreakerThreshold: 1 });
      router.register('replicate', new ReplicateBackendAdapter(config));
      const once = async (): Promise<void> => {
        if (method === 'execute') await router.execute(request).catch(() => {});
        else for await (const _ of router.executeStream(request));
      };
      predictions({ status: 'starting' });
      let result = once();
      await vi.advanceTimersByTimeAsync(1000);
      await result;
      expect(router.isCircuitBreakerOpen('replicate')).toBe(false);

      predictions({ status: 'processing' });
      result = once();
      await vi.advanceTimersByTimeAsync(1000);
      await result;
      expect(router.isCircuitBreakerOpen('replicate')).toBe(true);
    }
  );
});

it.each([0, -1, NaN, '90000' as unknown as number])('refuses a `maxWaitMs` of %j', (maxWaitMs) => {
  expect(() => new ReplicateBackendAdapter({ apiKey: 'k', maxWaitMs })).toThrow(RangeError);
});
