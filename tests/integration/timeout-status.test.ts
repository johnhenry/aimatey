/** The HTTP status when a provider takes too long (#619). */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { ErrorCode, ProviderError } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { NodeHTTPListener } from '@johnhenry/aimatey-http/node';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, BridgeConfig, IRChatRequest } from '@johnhenry/aimatey-types';
import { errorToStreamChunk } from '@johnhenry/aimatey-utils';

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
const other = () =>
  new ProviderError({ code: ErrorCode.PROVIDER_ERROR, message: 'broken', provenance: {} });
const bodyOf = (stream: boolean) =>
  JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'q' }] });

async function overHTTP(bridge: Bridge, stream: boolean): Promise<number> {
  const server = createServer(NodeHTTPListener(bridge));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: bodyOf(stream),
    });
    await answer.text();
    return answer.status;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const overNext = (bridge: Bridge, stream: boolean) =>
  createChatHandler({ bridge })(
    new Request('http://localhost/', { method: 'POST', body: bodyOf(stream) })
  );

const cases: Array<[string, () => BackendAdapter, Partial<BridgeConfig>]> = [
  ['the timeout of the bridge', () => backendOf(), { timeout: 30 }],
  ['the timeout of a backend', () => backendOf(timeout()), {}],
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
  expect(await stream.text()).toContain('"code":"PROVIDER_TIMEOUT"');
});

it('other errors keep their status', async () => {
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backendOf(other()));
  expect(await overHTTP(bridge, false)).toBe(503);
  expect((await overNext(bridge, false)).status).toBe(500);
});
