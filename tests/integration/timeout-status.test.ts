/** The HTTP status when a provider takes too long (#619, #621). */

import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  createErrorFromHttpResponse,
  ErrorCode,
  parseRetryAfter,
  ProviderError,
} from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { NodeHTTPListener } from '@johnhenry/aimatey-http/node';
import { getHTTPStatusCode } from '@johnhenry/aimatey-http-core';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, BridgeConfig, IRChatRequest } from '@johnhenry/aimatey-types';
import { errorToStreamChunk } from '@johnhenry/aimatey-utils';
import { decisionErrorStatus, decisionErrorToWire } from '../../packages/cli/src/decisions.js';
import { createHandler } from '../../packages/cli/src/proxy.js';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Never answers, or fails with `error`. */
function backendOf(error?: Error): BackendAdapter {
  const fail = () => (error ? Promise.reject(error) : new Promise<never>(() => {}));
  return {
    metadata: {
      name: 'b',
      version: '1',
      provider: 'b',
      capabilities: { streaming: true, chat: true, systemMessageStrategy: 'in-messages' },
    },
    execute: (_request: IRChatRequest) => fail(),
    async *executeStream() {
      try {
        yield await fail();
      } catch (thrown) {
        yield errorToStreamChunk(thrown, 0);
      }
    },
  } as unknown as BackendAdapter;
}

const slow = (isRetryable: boolean) =>
  new ProviderError({
    code: ErrorCode.PROVIDER_TIMEOUT,
    message: 'too slow',
    isRetryable,
    provenance: {},
  });
const timeout = () => slow(true);
/** What the provider itself answered. */
const answered = (statusCode: number) =>
  createErrorFromHttpResponse(statusCode, 'x', '{}', { backend: 'b' });
/** As the SDKs of providers have it: no `AdapterError`, the status in `status`. */
const sdk = (status: number) => Object.assign(new Error('x'), { status });
const other = () =>
  new ProviderError({ code: ErrorCode.PROVIDER_ERROR, message: 'broken', provenance: {} });
const bodyOf = (stream: boolean) =>
  JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'q' }] });

async function answerOf(listener: RequestListener, body: string) {
  const server = createServer(listener);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    await answer.text();
    return { status: answer.status, retryAfter: answer.headers.get('retry-after') };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const statusOf = async (listener: RequestListener, body: string) =>
  (await answerOf(listener, body)).status;
const overHTTP = (bridge: Bridge, stream: boolean) =>
  statusOf(NodeHTTPListener(bridge), bodyOf(stream));
const overProxy = (backend: BackendAdapter, stream: boolean) =>
  statusOf(createHandler(backend, 'openai', false), bodyOf(stream));
const overNext = (bridge: Bridge, stream: boolean) =>
  createChatHandler({ bridge })(
    new Request('http://localhost/', { method: 'POST', body: bodyOf(stream) })
  );

const cases: Array<[string, () => BackendAdapter, Partial<BridgeConfig>]> = [
  ['the timeout of the bridge', () => backendOf(), { timeout: 30 }],
  ['the timeout of a backend', () => backendOf(timeout()), {}],
  ['a provider that answers with 504', () => backendOf(answered(504)), {}],
  ['an error of an SDK with status 504', () => backendOf(sdk(504)), {}],
  [
    'a router whose backends all take too long',
    () =>
      new Router({ fallbackStrategy: 'sequential' })
        .register('a', backendOf(timeout()))
        .register('b', backendOf(timeout())) as unknown as BackendAdapter,
    {},
  ],
];

it.each(cases)('504 for %s', async (_name, backend, config) => {
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend(), config);
  expect(await overHTTP(bridge, false)).toBe(504);
  expect(await overHTTP(bridge, true)).toBe(504);
  expect((await overNext(bridge, false)).status).toBe(504);
  // The status is sent before the backend answers
  const stream = await overNext(bridge, true);
  expect(stream.status).toBe(200);
  expect(await stream.text()).toMatch(/"code":"PROVIDER_(TIMEOUT|ERROR)"/);
});

// The first case needs a bridge with a timeout; the proxy has none
it.each(cases.slice(1))('504 of the proxy for %s', async (_name, backend) => {
  expect(await overProxy(backend(), false)).toBe(504);
  expect(await overProxy(backend(), true)).toBe(504);
});

it('504 on the decision routes of the proxy', () => {
  expect(decisionErrorStatus(timeout())).toBe(504);
  expect(decisionErrorStatus(answered(504))).toBe(504);
  expect(decisionErrorStatus(sdk(504))).toBe(504);
  expect(decisionErrorStatus(answered(503))).toBe(502);
  expect(decisionErrorToWire('vercel-evaluate', 504, 'x')).toEqual({
    error: { type: 'upstream_timeout', message: 'x' },
  });
});

it('504 for a stream whose backend throws an error of an SDK', async () => {
  const backend = backendOf(sdk(504));
  // eslint-disable-next-line require-yield
  backend.executeStream = async function* () {
    throw sdk(504);
  };
  expect(await overHTTP(new Bridge(new OpenAIFrontendAdapter(), backend), true)).toBe(504);
  expect(await overProxy(backend, true)).toBe(504);
});

it('getHTTPStatusCode() for an error of an SDK', () => {
  expect(getHTTPStatusCode(sdk(504))).toBe(504);
  expect(getHTTPStatusCode(sdk(503))).toBe(500);
});

it('the proxy passes on another status of an SDK, also for a stream', async () => {
  expect(await overProxy(backendOf(sdk(429)), false)).toBe(429);
  expect(await overProxy(backendOf(sdk(429)), true)).toBe(429);
});

it.each([false, true])('the proxy passes on the wait of an SDK, stream: %s', async (stream) => {
  const limited = Object.assign(sdk(429), { headers: { 'retry-after': '7' } });
  const listener = createHandler(backendOf(limited), 'openai', false);
  expect(await answerOf(listener, bodyOf(stream))).toEqual({ status: 429, retryAfter: '7' });
});

it('parseRetryAfter() ignores a number that is too large', () => {
  const digits = '9'.repeat(400);
  expect(parseRetryAfter({ 'retry-after': digits })).toBeUndefined();
  expect(parseRetryAfter({ 'retry-after-ms': digits })).toBeUndefined();
  expect(parseRetryAfter({ 'retry-after': '7' })).toBe(7000);
});

it.each([false, true])('a status that is text, stream: %s', async (stream) => {
  const text = (status: string) => backendOf(Object.assign(new Error('x'), { status }));
  expect(await overProxy(text('401'), stream)).toBe(401);
  expect(await overProxy(text('504'), stream)).toBe(504);
  expect(await overHTTP(new Bridge(new OpenAIFrontendAdapter(), text('504')), stream)).toBe(504);
});

it('504 for an INTERNAL_ERROR with this status and another cause', () => {
  const error = new ProviderError({
    code: ErrorCode.INTERNAL_ERROR,
    message: 'x',
    statusCode: 504,
    cause: new Error('socket'),
    provenance: {},
  });
  expect(error.statusCode).toBe(504);
  expect(getHTTPStatusCode(error)).toBe(504);
});

// The status is that of the last failure that a retry can help with (#440)
it.each([
  ['a timeout that a retry can help with', timeout, 504],
  ['a timeout that is not retryable', () => slow(false), 503],
])('a router whose backends answer 503 and %s', async (_name, second, expected) => {
  const router = new Router({ fallbackStrategy: 'sequential' })
    .register('a', backendOf(answered(503)))
    .register('b', backendOf(second())) as unknown as BackendAdapter;
  const bridge = new Bridge(new OpenAIFrontendAdapter(), router);
  expect(await overHTTP(bridge, false)).toBe(expected);
  // The chunk of a stream is that of the last backend
  expect(await overHTTP(bridge, true)).toBe(504);
});

it('other errors keep their status', async () => {
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backendOf(other()));
  expect(await overHTTP(bridge, false)).toBe(503);
  expect((await overNext(bridge, false)).status).toBe(500);
  expect(await overProxy(bridge.backend, false)).toBe(502);
  // Another status of the provider is not that of the handler
  const down = new Bridge(new OpenAIFrontendAdapter(), backendOf(answered(500)));
  expect(await overHTTP(down, false)).toBe(503);
});
