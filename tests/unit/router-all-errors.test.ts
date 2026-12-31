/**
 * When every backend of a router failed, the error has all failures (#440).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AdapterError,
  decisiveFailure,
  ErrorCode,
  NetworkError,
  ProviderError,
  RateLimitError,
  RouterError,
  toUserMessage,
  ValidationError,
} from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { getHTTPStatusCode, sanitizeErrorMessage } from '@johnhenry/aimatey-http-core';
import {
  createRetryMiddleware,
  createRetryPredicate,
  isNetworkError,
  isRateLimitError,
  isServerError,
} from '@johnhenry/aimatey-middleware';
import { createEmulatedDecisionBackend } from '@johnhenry/aimatey-patterns';
import { createChatAction, createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type {
  BackendAdapter,
  IRChatRequest,
  IRStreamChunk,
  RouterConfig,
} from '@johnhenry/aimatey-types';

const network = () =>
  new NetworkError({ code: ErrorCode.NETWORK_ERROR, message: 'reset by 10.0.0.1', provenance: {} });
const invalid = () =>
  new ValidationError({
    code: ErrorCode.INVALID_REQUEST,
    message: 'temperature too high',
    validationDetails: [],
    provenance: {},
  });
const limited = () =>
  new RateLimitError({
    code: ErrorCode.RATE_LIMIT_EXCEEDED,
    message: 'slow down',
    rateLimitDetails: { retryAfter: 5 },
    provenance: {},
  });

/** Fails with each of `errors` in turn, then answers. */
function backend(name: string, ...errors: unknown[]) {
  const execute = vi.fn(async (request: IRChatRequest) => {
    if (errors.length > 0) throw errors.shift();
    return {
      message: { role: 'assistant', content: name },
      finishReason: 'stop',
      metadata: request.metadata,
    };
  });
  const adapter = {
    metadata: {
      name,
      version: '1',
      provider: 'Mock',
      capabilities: {
        streaming: true,
        chat: true,
        embeddings: true,
        decisions: true,
        systemMessageStrategy: 'in-messages',
      },
    },
    execute,
    embed: execute,
    decide: execute,
    async *executeStream(request: IRChatRequest): AsyncGenerator<IRStreamChunk> {
      await execute(request);
      yield { type: 'content', sequence: 0, delta: name };
      yield { type: 'done', sequence: 1, finishReason: 'stop' };
    },
  } as unknown as BackendAdapter;
  return { adapter, execute };
}
const router = (config: Partial<RouterConfig>, ...backends: ReturnType<typeof backend>[]) => {
  const made = new Router(config);
  for (const { adapter } of backends) made.register(adapter.metadata.name, adapter);
  return made;
};
const request = (): IRChatRequest => ({
  messages: [{ role: 'user', content: 'Hi' }],
  metadata: { requestId: 'r', timestamp: 0 },
});
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => Promise.reject(new Error('it should fail')),
    (error: unknown) => error as RouterError
  );

afterEach(() => vi.useRealTimers());

describe('a plain TimeoutError of a backend is a retryable PROVIDER_TIMEOUT (#626)', () => {
  const late = () => new DOMException('too late', 'TimeoutError');
  const expected = { code: ErrorCode.PROVIDER_TIMEOUT, isRetryable: true };

  it.each(['sequential', 'parallel'] as const)('%s', async (fallbackStrategy) => {
    const made = router({ fallbackStrategy }, backend('a', invalid()), backend('b', late()));
    const error = await failure(made.execute(request()));
    expect(error.isRetryable).toBe(true);
    expect(error.backendErrors?.[1]).toMatchObject(expected);
    expect(getHTTPStatusCode(error)).toBe(504);
  });

  it('with one backend, and for decide() and embed()', async () => {
    const made = router({ fallbackStrategy: 'none' }, backend('a', late(), late(), late()));
    expect(await failure(made.execute(request()))).toMatchObject({
      ...expected,
      cause: { name: 'TimeoutError' },
    });
    const questions = { q: { type: 'noul', instructions: 'yes?' } };
    const decision = { ...request(), state: 's', questions } as never;
    expect(await failure(made.decide(decision))).toMatchObject(expected);
    const embedding = { ...request(), input: 'x' } as never;
    expect(await failure(made.embed(embedding))).toMatchObject(expected);
  });

  it('in a stream', async () => {
    const made = router({ fallbackStrategy: 'none' }, backend('a', late()));
    const chunks = [];
    for await (const chunk of made.executeStream(request())) chunks.push(chunk);
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      error: { code: ErrorCode.PROVIDER_TIMEOUT, details: { retryable: true } },
    });
  });

  it('countAsFailure still gets the error of the backend', async () => {
    const countAsFailure = vi.fn(() => false);
    const { adapter } = backend('a', late());
    const made = new Router({ fallbackStrategy: 'none' });
    made.register('a', adapter, { circuitBreaker: { countAsFailure } });
    await failure(made.execute(request()));
    expect(countAsFailure.mock.calls[0]).toMatchObject([{ name: 'TimeoutError' }]);
  });
});

describe.each(['sequential', 'parallel', 'custom'] as const)('%s', (fallbackStrategy) => {
  const config: Partial<RouterConfig> = {
    fallbackStrategy,
    customFallback: async (_request, _failed, _error, _attempted, available) =>
      available[0] ?? null,
  };

  it.each([
    ['first', network(), invalid(), true],
    ['last', invalid(), network(), true],
    ['none', invalid(), invalid(), false],
  ])('a retry can help: %s', async (_, first, last, isRetryable) => {
    const error = await failure(
      router(config, backend('a', first), backend('b', last)).execute(request())
    );
    expect(error).toBeInstanceOf(RouterError);
    expect(error).toMatchObject({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      isRetryable,
      attemptedBackends: ['a', 'b'],
      cause: first,
    });
    expect(error.backendErrors).toEqual([first, last]);
    expect(error.message).toContain(last.message);
  });

  it('an aborted request still fails with its own error', async () => {
    const controller = new AbortController();
    const stopped = new Error('stopped');
    const b = backend('b');
    b.execute.mockImplementation(async () => {
      controller.abort(stopped);
      throw stopped;
    });
    const made = router(config, backend('a', network()), b);
    expect(await failure(made.execute(request(), controller.signal))).toBe(stopped);
  });
});

it('all of three, in order', async () => {
  const errors = [invalid(), limited(), invalid()];
  const backends = errors.map((error, index) => backend(String(index), error));
  const error = await failure(router({}, ...backends).execute(request()));
  expect(error.backendErrors).toEqual(errors);
  expect(error.isRetryable).toBe(true);
});

it("'none' still fails with the error of the backend", async () => {
  const error = network();
  const made = router({ fallbackStrategy: 'none' }, backend('a', error), backend('b'));
  expect(await failure(made.execute(request()))).toBe(error);
});

it('the retry middleware tries again when only the first backend can answer', async () => {
  vi.useFakeTimers();
  const a = backend('a', network());
  const made = router({ defaultBackend: 'a' }, a, backend('b', invalid(), invalid()));
  const bridge = new Bridge(new OpenAIFrontendAdapter(), made);
  bridge.use(createRetryMiddleware({ maxAttempts: 2, initialDelay: 1 }));
  const answer = bridge.chat({ model: 'm', messages: [{ role: 'user', content: 'Hi' }] });
  await vi.runAllTimersAsync();
  expect((await answer).choices[0]!.message.content).toBe('a');
});

describe.each(['embed', 'decide'] as const)('%s()', (method) => {
  const call = (made: Router) =>
    failure(
      made[method]({
        ...request(),
        input: ['x'],
        state: 'x',
        questions: { q: { type: 'noul', instructions: 'q?' } },
      } as never)
    );

  it('has all failures too', async () => {
    const errors = [network(), invalid()];
    const error = await call(router({}, backend('a', errors[0]), backend('b', errors[1])));
    expect(error).toMatchObject({ code: ErrorCode.ALL_BACKENDS_FAILED, isRetryable: true });
    expect(error.backendErrors).toEqual(errors);
    expect(error.attemptedBackends).toEqual(['a', 'b']);
  });

  it('fails with the error itself when there is one backend', async () => {
    const error = invalid();
    expect(await call(router({}, backend('a', error)))).toBe(error);
  });
});

describe('a stream', () => {
  const last = async (...errors: unknown[]) => {
    const made = router({}, ...errors.map((error, index) => backend(String(index), error)));
    const chunks: IRStreamChunk[] = [];
    for await (const chunk of made.executeStream(request())) chunks.push(chunk);
    expect(chunks).toHaveLength(1);
    return chunks[0];
  };

  it('ends with the chunk of the last backend, which says if a retry can help with any', async () => {
    expect(await last(network(), invalid())).toMatchObject({
      type: 'error',
      error: { code: ErrorCode.INVALID_REQUEST, details: { retryable: true } },
    });
    const { error } = (await last(invalid(), invalid())) as { error: { details?: object } };
    expect(error.details ?? {}).not.toHaveProperty('retryable', true);
  });
});

describe('decisiveFailure()', () => {
  const all = (...backendErrors: Error[]) =>
    new RouterError({ code: ErrorCode.ALL_BACKENDS_FAILED, message: 'all', backendErrors });

  it('is the last one that a retry can help with, or else the last one', () => {
    const [first, second, permanent] = [network(), limited(), invalid()];
    expect(decisiveFailure(all(first, second, permanent))).toBe(second);
    expect(decisiveFailure(all(invalid(), permanent))).toBe(permanent);
    expect(decisiveFailure(all(all(second), permanent))).toBe(second);
  });

  it.each([undefined, null, 'text', new Error('x'), all(), invalid()])('leaves %s', (error) => {
    expect(decisiveFailure(error)).toBe(error);
  });

  it('gives the status and the texts for clients', () => {
    const both = all(network(), invalid());
    expect(getHTTPStatusCode(both)).toBe(502);
    expect(toUserMessage(both)).toBe(toUserMessage(network()));
    // Nothing of the other failures is in the text
    const refused = all(
      new AdapterError({ code: ErrorCode.UNKNOWN_ERROR, message: 'x' }),
      invalid()
    );
    expect(getHTTPStatusCode(refused)).toBe(400);
    expect(sanitizeErrorMessage(refused, 400)).toBe('temperature too high');
    expect(getHTTPStatusCode(all(invalid(), limited()))).toBe(429);
  });

  it('counts for the predicates of the retry middleware', () => {
    const server = new ProviderError({
      code: ErrorCode.PROVIDER_ERROR,
      message: 'down',
      isRetryable: true,
      provenance: {},
    });
    const predicates = [isRateLimitError, isNetworkError, isServerError];
    [limited(), network(), server].forEach((error, index) => {
      const both = all(error, invalid());
      expect(predicates.map((is) => is(both))).toEqual([0, 1, 2].map((other) => other === index));
      expect(createRetryPredicate(['rate_limit', 'network', 'server'])(both, 1)).toBe(true);
    });
    expect(createRetryPredicate(['network'])(all(limited(), invalid()), 1)).toBe(false);
    expect(predicates.some((is) => is(all(invalid(), invalid())))).toBe(false);
  });

  it('an emulated decision is asked again without a parameter that all refuse', async () => {
    const refusing = (name: string) => {
      const made = backend(name);
      made.execute.mockImplementation(async (chat: IRChatRequest) => {
        if (chat.parameters?.temperature !== undefined) {
          throw new ProviderError({
            code: ErrorCode.INVALID_REQUEST,
            message: "Unsupported parameter: 'temperature' is not supported with this model.",
            statusCode: 400,
            isRetryable: false,
            provenance: {},
          });
        }
        return {
          message: { role: 'assistant', content: '{"answers":{"ok":0.9}}' },
          finishReason: 'stop',
          metadata: chat.metadata,
        };
      });
      return made;
    };
    const [a, b] = [refusing('a'), refusing('b')];
    const made = router({ defaultBackend: 'a' }, a, b);
    const answer = await createEmulatedDecisionBackend(made, { model: 'm' }).decide!({
      state: 'x',
      questions: { ok: { type: 'noul', instructions: 'ok?' } },
      metadata: { requestId: 'r', timestamp: 0 },
    });
    expect(answer.answers.ok).toMatchObject({ value: 0.9 });
    expect([a.execute.mock.calls.length, b.execute.mock.calls.length]).toEqual([2, 1]);
  });

  it('is the text that createChatHandler() and createChatAction() give', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bridge = () =>
      new Bridge(
        new OpenAIFrontendAdapter(),
        router({ defaultBackend: 'a' }, backend('a', network()), backend('b', limited()))
      );
    const body = { messages: [{ role: 'user' as const, content: 'Hi' }], stream: false };
    const response = await createChatHandler({ bridge })(
      new Request('http://x.test/', { method: 'POST', body: JSON.stringify(body) })
    );
    expect(await response.json()).toMatchObject({ error: 'slow down' });
    await expect(createChatAction({ bridge })(body)).rejects.toThrow(/^slow down$/);
    vi.restoreAllMocks();
  });
});
