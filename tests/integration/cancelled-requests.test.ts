/** What a request that the caller ends counts as, plain and streamed (#565). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';

const THRESHOLD = 2;

/** A server that never answers, or that stops after its first text. */
function serve(text: boolean) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const signal = init!.signal!;
    signal.throwIfAborted();
    if (text) {
      const event = { id: 'c', model: 'm', choices: [{ index: 0, delta: { content: 'Hi' } }] };
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
            signal.addEventListener('abort', () => controller.error(signal.reason));
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      );
    }
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason as Error))
    );
  });
}
afterEach(() => vi.restoreAllMocks());

const stopped = () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 10);
  return controller.signal;
};

const request = { model: 'm', messages: [{ role: 'user' as const, content: 'Hi' }] };
async function run(bridge: Bridge<OpenAIFrontendAdapter>, how: string, signal: AbortSignal) {
  if (how === 'chat()') {
    await expect(bridge.chat(request, { signal })).rejects.toThrow();
    return;
  }
  for await (const _ of bridge.chatStream({ ...request, stream: true }, { signal })) {
    // Read to its end
  }
}

describe.each([
  ['chat()', false],
  ['a stream before its first text', false],
  ['a stream after its first text', true],
])('%s', (how, text) => {
  function setup() {
    serve(text);
    const router = new Router({
      enableCircuitBreaker: true,
      circuitBreakerThreshold: THRESHOLD,
      fallbackStrategy: 'none',
    });
    router.register('one', new OpenAIBackendAdapter({ apiKey: 'k' }));
    return { router, bridge: new Bridge(new OpenAIFrontendAdapter(), router) };
  }

  it('that the caller cancels is no failure, and does not open the circuit', async () => {
    const { router, bridge } = setup();
    for (let i = 0; i <= THRESHOLD; i++) {
      await run(bridge, how, stopped());
    }
    const counts = { successfulRequests: THRESHOLD + 1, failedRequests: 0, successRate: 100 };
    expect(bridge.getStats()).toMatchObject({ ...counts, errorBreakdown: {} });
    expect(router.getStats()).toMatchObject({ successfulRequests: 3, failedRequests: 0 });
    expect(router.getBackendStats('one')).toMatchObject(counts);
    expect(router.getBackendInfo('one')!.circuitBreakerState).toBe('closed');
  });

  it('that runs into the deadline of the caller is one', async () => {
    const { router, bridge } = setup();
    for (let i = 0; i < THRESHOLD; i++) {
      await run(bridge, how, AbortSignal.timeout(10));
    }
    const counts = { successfulRequests: 0, failedRequests: THRESHOLD };
    expect(bridge.getStats()).toMatchObject({
      ...counts,
      errorBreakdown: { PROVIDER_TIMEOUT: THRESHOLD },
    });
    expect(router.getStats()).toMatchObject(counts);
    expect(router.getBackendInfo('one')!.circuitBreakerState).toBe('open');
  });
});
