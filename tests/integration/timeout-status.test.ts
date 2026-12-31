/** The HTTP status when a provider takes too long (#619, #621). */

import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { createErrorFromHttpResponse, ErrorCode, ProviderError } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { NodeHTTPListener } from '@johnhenry/aimatey-http/node';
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

const timeout = () =>
  new ProviderError({
    code: ErrorCode.PROVIDER_TIMEOUT,
    message: 'too slow',
    isRetryable: true,
    provenance: {},
  });
/** What the provider itself answered. */
const answered = (statusCode: number) =>
  createErrorFromHttpResponse(statusCode, 'x', '{}', { backend: 'b' });
const other = () =>
  new ProviderError({ code: ErrorCode.PROVIDER_ERROR, message: 'broken', provenance: {} });
const bodyOf = (stream: boolean) =>
  JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'q' }] });

async function statusOf(listener: RequestListener, body: string): Promise<number> {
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
    return answer.status;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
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
  expect(decisionErrorStatus(answered(503))).toBe(502);
  expect(decisionErrorToWire('vercel-evaluate', 504, 'x')).toEqual({
    error: { type: 'upstream_timeout', message: 'x' },
  });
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
