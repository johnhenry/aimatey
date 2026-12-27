/**
 * The codes of a stream that fails, in every backend (#528), and what a bridge and its
 * middleware get to know of it.
 */

import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AdapterError, NetworkError, ProviderError, StreamError } from '@johnhenry/aimatey-errors';
import {
  AnthropicFrontendAdapter,
  ChromeAIFrontendAdapter,
  MistralFrontendAdapter,
  OllamaFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import { createCachingMiddleware } from '@johnhenry/aimatey-middleware';
import {
  ErrorCode,
  type BackendAdapter,
  type FrontendAdapter,
  type IRChatRequest,
  type IRStreamChunk,
  type StreamErrorChunk,
} from '@johnhenry/aimatey-types';
import { errorToStreamChunk } from '@johnhenry/aimatey-utils';

/** The path says what the server does: `/500` answers with that status. */
const answer: RequestListener = (req, res) => {
  const [, what] = req.url!.split('/');
  if (what === 'hang') return;
  if (what === 'cut') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(': hello\n\n');
    setTimeout(() => res.destroy(), 20);
    return;
  }
  res.writeHead(Number(what), { 'content-type': 'application/json', 'retry-after': '2' });
  res.end(JSON.stringify({ error: { message: 'Not now' } }));
};

let server: Server;
let url: string;
beforeAll(async () => {
  server = createServer(answer);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'Hi' }],
  parameters: { model: 'm', maxTokens: 9 },
  metadata: { requestId: 'r', timestamp: 0 },
};

const create = (Adapter: unknown, baseURL: string): BackendAdapter =>
  new (Adapter as new (config: object) => BackendAdapter)({
    apiKey: 'k',
    accessKeyId: 'k',
    secretAccessKey: 's',
    awsAccessKeyId: 'k',
    awsSecretAccessKey: 's',
    region: 'us-east-1',
    accountId: 'a',
    resourceName: 'r',
    deploymentId: 'd',
    baseURL,
  });
const adapters = Object.entries(backends).filter(
  ([name, Adapter]) =>
    name.endsWith('BackendAdapter') &&
    'executeStream' in (Adapter as unknown as { prototype: object }).prototype &&
    // Those for decisions only do not chat
    'fromIR' in (Adapter as unknown as { prototype: object }).prototype
);

async function errorOf(backend: BackendAdapter, signal?: AbortSignal) {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream!(request, signal)) chunks.push(chunk);
  return (chunks.at(-1) as StreamErrorChunk).error;
}

it('knows all backends', () => {
  expect(adapters.length).toBeGreaterThan(25);
});

describe.each(adapters)('%s', (_, Adapter) => {
  it.each([400, 401, 403, 404, 429, 500, 503])(
    '%i: the code of chat(), and Retry-After',
    async (status) => {
      const backend = create(Adapter, `${url}/${status}`);
      const thrown = await backend.execute(request).then(
        () => undefined,
        (error: AdapterError) => error
      );
      expect(await errorOf(backend)).toMatchObject({
        code: thrown!.code,
        details: {
          errorCode: thrown!.code,
          retryable: thrown!.isRetryable,
          statusCode: status,
          retryAfter: 2000,
        },
      });
    }
  );

  it.each([
    ['a refused connection', 'http://127.0.0.1:1', 'NETWORK_ERROR', true],
    ['a connection that breaks', '/cut', 'STREAM_INTERRUPTED', true],
    ['a deadline', '/hang', 'PROVIDER_TIMEOUT', true],
    ['a cancelled request', '/hang', 'STREAM_CANCELLED', false],
  ])('%s', async (what, path, code, retryable) => {
    const backend = create(Adapter, path.startsWith('/') ? url + path : path);
    const controller = new AbortController();
    if (code === 'STREAM_CANCELLED') setTimeout(() => controller.abort(new Error('Bye')), 30);
    const signal = code === 'PROVIDER_TIMEOUT' ? AbortSignal.timeout(30) : controller.signal;
    expect(await errorOf(backend, signal)).toMatchObject({
      code,
      details: { errorCode: code, retryable },
    });
  });

  it.each([
    ['a refused connection', 'http://127.0.0.1:1', 'NETWORK_ERROR', NetworkError, true],
    ['a connection that breaks', '/cut', 'NETWORK_ERROR', NetworkError, true],
    ['a deadline', '/hang', 'PROVIDER_TIMEOUT', ProviderError, true],
    ['a cancelled request', '/hang', 'STREAM_CANCELLED', StreamError, false],
    ['an address that is no URL', 'no url', 'NETWORK_ERROR', AdapterError, false],
  ])('chat(), %s', async (_what, path, code, Class, isRetryable) => {
    const backend = create(Adapter, path.startsWith('/') ? url + path : path);
    const controller = new AbortController();
    if (code === 'STREAM_CANCELLED') setTimeout(() => controller.abort(new Error('Bye')), 30);
    const signal = code === 'PROVIDER_TIMEOUT' ? AbortSignal.timeout(30) : controller.signal;
    const error = await backend.execute(request, signal).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Class);
    expect(error).toMatchObject({ code, isRetryable });
  });
});

it.each([
  ['invalid_request_error', 'INVALID_REQUEST', false],
  ['authentication_error', 'INVALID_API_KEY', false],
  ['rate_limit_error', 'RATE_LIMIT_EXCEEDED', true],
  ['overloaded_error', 'PROVIDER_ERROR', true],
  ['new_error', 'PROVIDER_ERROR', false],
])('an error event of Anthropic: %s', async (type, code, retryable) => {
  const event = `data: ${JSON.stringify({ type: 'error', error: { type, message: 'No' } })}\n\n`;
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(event));
  const error = await errorOf(create(backends.AnthropicBackendAdapter, url));
  fetch.mockRestore();
  expect(error).toMatchObject({
    code,
    message: 'No',
    details: { errorCode: code, type, retryable },
  });
});

it('an error of our own code is no connection error', () => {
  const chunk = errorToStreamChunk(new TypeError('x is not a function'), 3);
  expect(chunk).toMatchObject({ sequence: 3, error: { code: ErrorCode.PROVIDER_ERROR } });
  expect(errorToStreamChunk('text', 0).error.message).toBe('text');
});

it('no retry for an address that is no URL', async () => {
  const error = await errorOf(create(backends.OpenAIBackendAdapter, 'no url'));
  expect(error).toMatchObject({ details: { retryable: false } });
});

describe('a bridge whose stream fails', () => {
  const failure = {
    type: 'error',
    sequence: 2,
    error: { code: 'STREAM_INTERRUPTED', message: 'cut', details: { retryable: true } },
  } as const;
  type Rest = readonly unknown[] | ((signal: AbortSignal) => AsyncIterable<unknown>);
  function setup(frontend: unknown, rest: Rest = [failure]) {
    let calls = 0;
    const backend = {
      metadata: { name: 'fake', version: '1', provider: 'Fake', capabilities: { streaming: true } },
      async *executeStream(_: unknown, signal: AbortSignal) {
        calls++;
        yield { type: 'start', sequence: 0, metadata: request.metadata };
        yield { type: 'content', sequence: 1, delta: 'Half', role: 'assistant' };
        yield* typeof rest === 'function' ? rest(signal) : rest;
      },
    } as unknown as BackendAdapter;
    const bridge = new Bridge(frontend as FrontendAdapter, backend);
    const events: string[] = [];
    bridge.on('*', ({ type }) => void events.push(type));
    const errors: unknown[] = [];
    bridge.on('stream:error', (event) => void errors.push((event as { error?: Error }).error));
    return { bridge, events, errors, calls: () => calls };
  }
  const body = { model: 'm', max_tokens: 9, messages: [{ role: 'user', content: 'Hi' }] };

  it.each([
    ['to its end', false],
    ['to the error', true],
  ])('emits stream:error once and counts it, read %s', async (_, stops) => {
    for (const frontend of [new OpenAIFrontendAdapter(), new AnthropicFrontendAdapter()]) {
      const { bridge, events, errors } = setup(frontend);
      for await (const chunk of bridge.chatStream(body as never)) {
        if (stops && JSON.stringify(chunk).includes('cut')) break;
      }
      expect(events).toEqual(['stream:start', 'stream:error']);
      expect(errors[0]).toBeInstanceOf(AdapterError);
      expect(errors[0]).toMatchObject({ code: 'STREAM_INTERRUPTED', isRetryable: true });
      expect(bridge.getStats()).toMatchObject({
        successfulRequests: 0,
        failedRequests: 1,
        errorBreakdown: { STREAM_INTERRUPTED: 1 },
      });
    }
  });

  it.each([true, false])(
    'the same when the backend throws, read to the error: %s',
    async (stops) => {
      async function* thrown() {
        yield await Promise.reject(new Error('cut'));
      }
      for (const frontend of [
        new OpenAIFrontendAdapter(),
        new AnthropicFrontendAdapter(),
        new MistralFrontendAdapter(),
        new OllamaFrontendAdapter(),
      ]) {
        const { bridge, events, errors } = setup(frontend, thrown);
        for await (const chunk of bridge.chatStream(body as never)) {
          if (stops && JSON.stringify(chunk).includes('cut')) break;
        }
        expect(events).toEqual(['stream:start', 'stream:error']);
        expect(String(errors[0])).toContain('cut');
        expect(bridge.getStats()).toMatchObject({ successfulRequests: 0, failedRequests: 1 });
      }
    }
  );

  /** A backend that waits for the signal, and then does one of these. */
  const ends = ['chunk', 'throw', 'nothing', 'more text'] as const;
  const waiting = (end: (typeof ends)[number]) =>
    async function* (signal: AbortSignal) {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      if (end === 'throw') throw signal.reason;
      if (end === 'chunk') yield errorToStreamChunk(signal.reason, 2, { signal });
      if (end === 'more text') yield { type: 'content', sequence: 2, delta: 'late' };
    };

  it.each(ends)('a deadline is a failure, and the client gets it: %s', async (end) => {
    const { bridge, events, errors } = setup(new OpenAIFrontendAdapter(), waiting(end));
    const seen: unknown[] = [];
    const signal = AbortSignal.timeout(20);
    for await (const chunk of bridge.chatStream(body as never, { signal })) seen.push(chunk);
    expect(events).toEqual(['stream:start', 'stream:error']);
    expect(errors).toMatchObject([{ code: 'PROVIDER_TIMEOUT', isRetryable: true }]);
    expect(bridge.getStats()).toMatchObject({
      successfulRequests: 0,
      failedRequests: 1,
      errorBreakdown: { PROVIDER_TIMEOUT: 1 },
    });
    expect(seen.at(-1)).toHaveProperty('error');
    expect(JSON.stringify(seen)).not.toContain('late');
  });

  it('a deadline that passes while the client reads', async () => {
    const more = [2, 3, 4].map((sequence) => ({ type: 'content', sequence, delta: 'x' }));
    const { bridge, events } = setup(new AnthropicFrontendAdapter(), more);
    const seen: unknown[] = [];
    const signal = AbortSignal.timeout(20);
    for await (const chunk of bridge.chatStream(body as never, { signal })) {
      seen.push(chunk);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    expect(seen.at(-1)).toMatchObject({ type: 'error' });
    expect(events).toEqual(['stream:start', 'stream:error']);
  });

  it('a timeout of the backend itself', async () => {
    async function* slow() {
      yield await Promise.reject(new DOMException('Too slow', 'TimeoutError'));
    }
    const { bridge, errors } = setup(new OpenAIFrontendAdapter(), slow);
    for await (const _ of bridge.chatStream(body as never));
    expect(errors).toMatchObject([{ code: 'PROVIDER_TIMEOUT', message: 'Too slow' }]);
  });

  it.each(ends)('a cancel is none: %s', async (end) => {
    const { bridge, events } = setup(new OpenAIFrontendAdapter(), waiting(end));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const { signal } = controller;
    for await (const _ of bridge.chatStream(body as never, { signal }));
    expect(events).not.toContain('stream:error');
    expect(bridge.getStats().failedRequests).toBe(0);
  });

  it('a deadline that passes after the end is no failure', async () => {
    const done = { type: 'done', sequence: 2, finishReason: 'stop' };
    const { bridge, events } = setup(new OpenAIFrontendAdapter(), [done]);
    const signal = AbortSignal.timeout(20);
    for await (const chunk of bridge.chatStream(body as never, { signal })) {
      if (JSON.stringify(chunk).includes('"finish_reason":"stop"')) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    }
    expect(events).toEqual(['stream:start', 'stream:complete']);
  });

  it('counts it once when the frontend throws it', async () => {
    const { bridge, events } = setup(new ChromeAIFrontendAdapter());
    await expect(async () => {
      for await (const _ of bridge.chatStream({ prompt: 'Hi' } as never));
    }).rejects.toThrow('cut');
    expect(events).toEqual(['stream:start', 'stream:error']);
    expect(bridge.getStats().failedRequests).toBe(1);
  });

  it('middleware gets the error, and a cache keeps no half answer', async () => {
    const { bridge, calls } = setup(new OpenAIFrontendAdapter());
    const seen: unknown[] = [];
    bridge
      .use((_, next) =>
        next().catch((error: unknown) => {
          seen.push(error);
          throw error;
        })
      )
      .use(createCachingMiddleware({ ttl: 60_000 }));
    for (let i = 0; i < 2; i++) {
      const chunks = [];
      for await (const chunk of bridge.chatStream(body as never)) chunks.push(chunk);
      expect(chunks.at(-1)).toMatchObject({ error: { message: 'cut' } });
    }
    expect(calls()).toBe(2);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatchObject({ code: 'STREAM_INTERRUPTED' });
  });
});
