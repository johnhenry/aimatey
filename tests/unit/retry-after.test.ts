/** Retries wait as long as the provider asks for with `retry-after` (#660). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { createErrorFromHttpResponse, ErrorCode } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  createDecisionRetryMiddleware,
  createRetryMiddleware,
  type RetryConfig,
} from '@johnhenry/aimatey-middleware';
import type {
  BackendAdapter,
  BridgeConfig,
  IRChatRequest,
  IRDecisionRequest,
  IRDecisionResponse,
  RequestOptions,
} from '@johnhenry/aimatey-types';

const http = (status: number, retryAfter?: number) =>
  createErrorFromHttpResponse(
    status,
    '',
    undefined,
    {},
    {
      ...(retryAfter !== undefined && { 'retry-after': String(retryAfter) }),
    }
  );

/** Fails with each of `errors` in turn, then answers. */
function backend(name: string, ...errors: unknown[]) {
  return {
    metadata: { name, version: '1', provider: name, capabilities: { streaming: false } },
    fromIR: (request: unknown) => request,
    toIR: (response: unknown) => response,
    execute: vi.fn((request: IRChatRequest) =>
      errors.length > 0
        ? Promise.reject(errors.shift() as Error)
        : Promise.resolve({
            message: { role: 'assistant', content: name },
            finishReason: 'stop',
            metadata: request.metadata,
          })
    ),
  } as unknown as BackendAdapter;
}

/** What `call` ends with, and after how many milliseconds. */
async function timed(call: () => Promise<unknown>) {
  const start = Date.now();
  const outcome = call().then(
    () => ({ ms: Date.now() - start }),
    (error: unknown) => ({ ms: Date.now() - start, error })
  );
  await vi.runAllTimersAsync();
  return outcome;
}

function chat(
  target: BackendAdapter,
  config: Partial<BridgeConfig>,
  retry?: RetryConfig,
  options?: RequestOptions
) {
  const bridge = new Bridge(new OpenAIFrontendAdapter(), target, config);
  if (retry) {
    bridge.use(createRetryMiddleware({ useJitter: false, ...retry }));
  }
  const request = { model: 'm', messages: [{ role: 'user' as const, content: 'Hi' }] };
  return timed(() => bridge.chat(request, options));
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const broken = Object.assign(http(429), { details: { retryAfter: NaN } });

describe('retries of the bridge', () => {
  it.each([
    ['a 429', http(429, 20), 20_000],
    ['another error', http(500, 20), 20_000],
    ['less than the usual wait', http(429, 0.5), 1000],
    ['the longest wait', http(429, 60), 60_000],
    ['more than that', http(429, 61), 1000],
    ['no retry-after', http(429), 1000],
    ['a broken number', broken, 1000],
  ])('waits after %s', async (_, error, ms) => {
    expect(await chat(backend('a', error), { retries: 1 })).toEqual({ ms });
  });

  it('counts each retry on its own', async () => {
    const target = backend('a', http(429, 20), http(429), http(429, 3));
    expect(await chat(target, { retries: 3 })).toEqual({ ms: 20_000 + 2000 + 4000 });
  });

  it('waits for the first backend of a router that can be ready', async () => {
    const run = (...errors: Error[]) => {
      const router = new Router();
      errors.forEach((error, i) => router.register(`b${i}`, backend(`b${i}`, error)));
      return chat(router, { retries: 1 });
    };
    expect(await run(http(429, 20), http(429, 7))).toEqual({ ms: 7000 });
    expect(await run(http(429, 7), http(429, 20))).toEqual({ ms: 7000 });
    expect(await run(http(429, 20), http(500))).toEqual({ ms: 1000 });
    expect(await run(http(429, 20), http(400))).toEqual({ ms: 20_000 });
  });

  it('ends when the time is over', async () => {
    expect(await chat(backend('a', http(429, 20)), { retries: 1, timeout: 5000 })).toMatchObject({
      ms: 5000,
      error: { code: ErrorCode.PROVIDER_TIMEOUT },
    });
  });
});

describe('the retry middleware', () => {
  it.each([
    ['up to 30 seconds', {}, 30, 30_000],
    ['not longer', {}, 31, 1000],
    ['up to maxDelay', { maxDelay: 90_000 }, 90, 90_000],
    ['not above maxDelay', { maxDelay: 10_000 }, 20, 1000],
  ])('waits %s', async (_, config, seconds, ms) => {
    expect(await chat(backend('a', http(429, seconds)), {}, config)).toEqual({ ms });
    const onRetry = vi.fn();
    await chat(backend('a', http(429, seconds)), {}, { ...config, onRetry });
    expect(onRetry).toHaveBeenCalledWith(expect.anything(), 1, ms);
  });

  it('ends to wait when the caller aborts', async () => {
    const target = backend('a', http(429, 20));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5000);
    const outcome = await chat(target, {}, {}, { signal: controller.signal });
    expect(outcome).toMatchObject({ ms: 5000, error: expect.any(Error) });
    expect(target.execute).toHaveBeenCalledTimes(1);
  });

  it('is the same for decisions', async () => {
    const next = vi
      .fn<() => Promise<IRDecisionResponse>>()
      .mockRejectedValueOnce(http(429, 20))
      .mockResolvedValue({ metadata: {} } as IRDecisionResponse);
    const middleware = createDecisionRetryMiddleware({ useJitter: false });
    const request = { metadata: {} } as IRDecisionRequest;
    expect(await timed(() => middleware(request, next))).toEqual({ ms: 20_000 });
  });
});
