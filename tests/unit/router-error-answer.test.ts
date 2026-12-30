/**
 * An answer with the finish reason `error` is a failure for the router (#383).
 */

import { describe, expect, it, vi } from 'vitest';
import { Router } from '@johnhenry/aimatey-core';
import { ErrorCode, NetworkError, RouterError } from '@johnhenry/aimatey-errors';
import type {
  BackendAdapter,
  FinishReason,
  IRChatRequest,
  RouterConfig,
} from '@johnhenry/aimatey-types';

const down = new NetworkError({ code: ErrorCode.NETWORK_ERROR, message: 'down', provenance: {} });

/** Answers with its name and the finish reason, or fails. */
function backend(name: string, outcome: FinishReason | Error) {
  const execute = vi.fn(async (request: IRChatRequest) => {
    if (outcome instanceof Error) throw outcome;
    return {
      message: { role: 'assistant' as const, content: name },
      finishReason: outcome,
      metadata: request.metadata,
    };
  });
  const adapter = {
    metadata: {
      name,
      version: '1',
      provider: 'Mock',
      capabilities: { streaming: true, chat: true, systemMessageStrategy: 'in-messages' },
    },
    execute,
  } as unknown as BackendAdapter;
  return { adapter, execute };
}
const router = (config: Partial<RouterConfig>, ...backends: ReturnType<typeof backend>[]) => {
  const made = new Router({ defaultBackend: 'a', ...config });
  for (const { adapter } of backends) made.register(adapter.metadata.name, adapter);
  return made;
};
const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'Hi' }],
  metadata: { requestId: 'r', timestamp: 0 },
};

describe.each(['sequential', 'parallel', 'custom'] as const)('%s', (fallbackStrategy) => {
  const config: Partial<RouterConfig> = {
    fallbackStrategy,
    customFallback: async (_request, _failed, _error, _attempted, available) =>
      available[0] ?? null,
  };

  it('goes to the next backend, and says why', async () => {
    const events: unknown[] = [];
    const onBackendEvent = (event: unknown) => void events.push(event);
    const made = router(config, backend('a', 'error'), backend('b', 'stop'));
    const answer = await made.execute(request, undefined, { onBackendEvent });
    expect(answer).toMatchObject({
      message: { content: 'b' },
      finishReason: 'stop',
    });
    expect(made.getStats()).toMatchObject({ successfulRequests: 1, failedRequests: 0 });
    expect(JSON.stringify(events)).toContain(ErrorCode.PROVIDER_ERROR);
  });

  it.each([
    ['both answers failed', 'error', 'error', 'b'],
    ['the first threw', down, 'error', 'b'],
    ['the last threw', 'error', down, 'a'],
  ] as const)('gives the last answer when none is complete: %s', async (_, a, b, text) => {
    const made = router(config, backend('a', a), backend('b', b));
    expect(await made.execute(request)).toMatchObject({
      message: { content: text },
      finishReason: 'error',
    });
    expect(made.getStats()).toMatchObject({ successfulRequests: 0, failedRequests: 1 });
  });

  it('leaves a cancelled answer', async () => {
    const b = backend('b', 'stop');
    const made = router(config, backend('a', 'cancelled'), b);
    expect((await made.execute(request)).finishReason).toBe('cancelled');
    expect(b.execute).not.toHaveBeenCalled();
    expect(made.getBackendInfo('a')!.stats).toMatchObject({ failedRequests: 0 });
  });
});

it("'none' gives the answer and counts a failure", async () => {
  const b = backend('b', 'stop');
  const made = router({ fallbackStrategy: 'none' }, backend('a', 'error'), b);
  expect(await made.execute(request)).toMatchObject({
    message: { content: 'a' },
    finishReason: 'error',
  });
  expect(b.execute).not.toHaveBeenCalled();
  expect(made.getStats()).toMatchObject({ successfulRequests: 0, failedRequests: 1 });
});

it.each([
  ['error', 'open'],
  ['cancelled', 'closed'],
] as const)('%s: the circuit breaker is %s', async (finishReason, state) => {
  const made = router(
    { enableCircuitBreaker: true, circuitBreakerThreshold: 2 },
    backend('a', finishReason),
    backend('b', 'stop')
  );
  await made.execute(request);
  await made.execute(request);
  expect(made.getBackendInfo('a')!.circuitBreakerState).toBe(state);
});

describe('dispatchParallel()', () => {
  it.each(['first', 'all'] as const)('%s: takes the complete answer', async (strategy) => {
    const made = router({}, backend('a', 'error'), backend('b', 'stop'));
    const { response, failedBackends } = await made.dispatchParallel(request, { strategy });
    expect(response.message.content).toBe('b');
    if (strategy === 'all') {
      expect(failedBackends).toMatchObject([
        { backend: 'a', error: { irState: { response: { message: { content: 'a' } } } } },
      ]);
    }
  });

  it('has every answer in the error when all failed', async () => {
    const made = router({}, backend('a', 'error'), backend('b', 'error'));
    const error: RouterError = await made.dispatchParallel(request, { strategy: 'all' }).then(
      () => Promise.reject(new Error('it should fail')),
      (reason: RouterError) => reason
    );
    expect(error).toMatchObject({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      backendErrors: ['a', 'b'].map((content) => ({
        irState: { response: { message: { content } } },
      })),
    });
  });
});
