/**
 * Every way into a server leaves out the tools that the provider runs, unless `providerTools` is
 * exactly `true` (#554). `CoreHTTPHandler` is tested in `anthropic-server-tools.test.ts`.
 */

import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { handleStreamingRequest } from '@johnhenry/aimatey-http-core';
import { createWebSocketHandler } from '@johnhenry/aimatey-http/websocket';
import { createChatAction, createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';
import { createHandler } from '../../packages/cli/src/proxy.js';

const memory = { type: 'memory_20250818', name: 'memory' };
const body = {
  model: 'claude-sonnet-4-6',
  max_tokens: 9,
  container: 'container_1',
  tools: [{ type: 'web_search_20250305', name: 'web_search' }, memory],
  messages: [{ role: 'user', content: 'Hi' }],
};

let seen: IRChatRequest[] = [];
const servers: Server[] = [];
afterEach(() => {
  seen = [];
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

const backend = {
  metadata: {
    name: 'b',
    version: '1.0.0',
    provider: 'b',
    capabilities: {
      streaming: true,
      multiModal: false,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: true,
    },
  },
  execute: (request: IRChatRequest) => {
    seen.push(request);
    return Promise.resolve({
      message: { role: 'assistant', content: 'Hello' },
      finishReason: 'stop',
      metadata: request.metadata,
    });
  },
  async *executeStream(request: IRChatRequest) {
    seen.push(request);
    yield { type: 'start', sequence: 0, metadata: request.metadata };
    yield { type: 'content', sequence: 1, delta: 'Hello', role: 'assistant' };
    yield { type: 'done', sequence: 2, finishReason: 'stop' };
  },
} as unknown as BackendAdapter;
const bridge = new Bridge(new AnthropicFrontendAdapter(), backend);

async function ask(listener: RequestListener, request: object): Promise<void> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  await response.text();
}

const proxy = (stream: boolean) => (options: object) =>
  ask(createHandler(backend, 'anthropic', false, options), { ...body, stream });
const chatHandler = (stream: boolean) => async (options: object) => {
  const handler = createChatHandler({ bridge, toRequest: () => ({ ...body, stream }), ...options });
  const response = await handler(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      body: JSON.stringify({ messages: body.messages }),
    })
  );
  await response.text();
};

const WAYS: Record<string, (options: object) => Promise<void>> = {
  'the WebSocket handler': async (options) => {
    let receive!: (data: string) => void;
    createWebSocketHandler(bridge, { heartbeatMs: 0, ...options })({
      send: () => {},
      close: () => {},
      on: (type: string, listener: (data: string) => void) => {
        if (type === 'message') receive = listener;
      },
    } as never);
    receive(JSON.stringify({ type: 'chat', id: '1', request: body }));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
  },
  'the proxy': proxy(false),
  'the proxy, streaming': proxy(true),
  'handleStreamingRequest()': (options) =>
    ask(
      (_req, res) => void handleStreamingRequest(bridge, body, res, 'anthropic', {}, options),
      body
    ),
  'createChatHandler()': chatHandler(false),
  'createChatHandler(), streaming': chatHandler(true),
};

describe.each(Object.entries(WAYS))('%s', (_name, send) => {
  it.each([undefined, false, null, '', 0, 1, 'true'])('leaves them out with %j', async (value) => {
    await send({ providerTools: value });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.parameters?.custom?.anthropic).toEqual({ tools: [{ index: 0, tool: memory }] });
  });

  it('sends them with `true`', async () => {
    await send({ providerTools: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.parameters?.custom?.anthropic).toMatchObject({
      container: 'container_1',
      tools: body.tools.map((tool, index) => ({ index, tool })),
    });
  });
});

it('createChatAction() sends neither the tools nor the container', async () => {
  await createChatAction({ bridge })(body as never);
  expect(seen).toHaveLength(1);
  expect(seen[0]!.parameters?.custom?.anthropic ?? {}).toEqual({});
});
