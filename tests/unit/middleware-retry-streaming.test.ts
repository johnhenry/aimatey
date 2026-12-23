/**
 * Retry middleware on streaming requests, and the error a retry middleware
 * rethrows (#192).
 */

import { describe, it, expect, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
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

describe('the error retry middleware rethrows (#192)', () => {
  it('keeps its class, message and code', async () => {
    const original = new ProviderError({
      code: ErrorCode.PROVIDER_UNAVAILABLE,
      message: '503 down',
      isRetryable: true,
      provenance: {},
    });
    const middleware = createRetryMiddleware({ maxAttempts: 2, initialDelay: 1 });
    const error = (await middleware({ request: {} } as never, () =>
      Promise.reject(original)
    ).catch((e: unknown) => e)) as ProviderError;

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.message).toBe('503 down');
    expect(error.name).toBe('ProviderError');
    expect(error.code).toBe(ErrorCode.PROVIDER_UNAVAILABLE);
    expect(error.stack).toBe(original.stack);
    expect(error.details).toMatchObject({ retryAttempts: 2, retrySuccess: false });
    expect(original.details).not.toHaveProperty('retryAttempts');
  });
});
