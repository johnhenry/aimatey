/**
 * A stream that fails after its first chunk must not look complete to the client: the
 * connection breaks off, and the text up to there arrives. Real servers and clients.
 */

import { createServer, type RequestListener, type Server } from 'node:http';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import express from 'express';
import fastify from 'fastify';
import { Hono } from 'hono';
import type { Context } from 'koa';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { ChromeAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  DenoHandler,
  ExpressMiddleware,
  FastifyHandler,
  HonoMiddleware,
  KoaMiddleware,
  NodeHTTPListener,
} from '@johnhenry/aimatey-http';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, FrontendAdapter, IRStreamChunk } from '@johnhenry/aimatey-types';

const servers: Server[] = [];
const cleanups: Array<() => unknown> = [];

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A fetch handler behind a server, as a runtime does it. */
const serve = (handler: (request: Request) => Promise<Response>): Promise<string> =>
  listen((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const response = await handler(
        new Request(`http://localhost${req.url}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: Buffer.concat(chunks),
        })
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      try {
        for await (const chunk of response.body!) res.write(chunk);
        res.end();
      } catch {
        res.destroy();
      }
    })();
  });

type End = 'error' | 'throw' | 'done';
let end: End;

/** One text, and then what `end` says. */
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
  execute: () => Promise.reject(new Error('not used')),
  async *executeStream(request) {
    yield { type: 'start', sequence: 0, metadata: request.metadata };
    yield { type: 'content', sequence: 1, delta: 'Hello', role: 'assistant' };
    // The client has the text by then, whatever the adapter does.
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (end === 'throw') throw new Error('broken');
    if (end === 'error') {
      yield { type: 'error', sequence: 2, error: { code: 'ProviderError', message: 'broken' } };
    } else {
      yield { type: 'done', sequence: 2, finishReason: 'stop' };
    }
  },
} as unknown as BackendAdapter;

/** Milliseconds between the text and the end. */
let wait: number;

/** A frontend whose stream throws, as one of your own can. */
const own = {
  metadata: backend.metadata,
  toIR: (request: { messages: [] }) =>
    Promise.resolve({
      messages: request.messages,
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    }),
  fromIR: () => Promise.reject(new Error('not used')),
  async *fromIRStream(stream: AsyncIterable<IRStreamChunk>) {
    for await (const chunk of stream) {
      if (chunk.type === 'error') throw new Error(chunk.error.message);
      if (chunk.type === 'content') yield { content: chunk.delta };
    }
  },
} as unknown as FrontendAdapter;

let bridge: Bridge;
const path = '/v1/chat/completions';
const chatBody = JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hi' }] });

beforeEach(() => {
  wait = 0;
  bridge = new Bridge(own, backend);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  vi.restoreAllMocks();
});

/** What a client reads, and whether the body broke off. */
async function read(url: string): Promise<{ text: string; broken: boolean }> {
  const response = await fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: chatBody,
  });
  expect(response.status).toBe(200);
  const decoder = new TextDecoder();
  let text = '';
  try {
    for await (const chunk of response.body!) text += decoder.decode(chunk, { stream: true });
    return { text, broken: false };
  } catch {
    return { text, broken: true };
  }
}

const nodeServers: Array<[string, () => Promise<string>]> = [
  ['Node', () => listen(NodeHTTPListener(bridge))],
  [
    'Express',
    () => {
      const app = express();
      app.use(express.json());
      app.use(ExpressMiddleware(bridge) as express.RequestHandler);
      return listen(app);
    },
  ],
  [
    'Fastify',
    async () => {
      const app = fastify();
      cleanups.push(() => app.close());
      app.post(path, FastifyHandler(bridge) as never);
      return app.listen({ port: 0, host: '127.0.0.1' });
    },
  ],
  [
    'Koa',
    // Koa is not installed here, so this is the part of its context that the adapter uses.
    () =>
      listen(async (req, res) => {
        let data = '';
        for await (const chunk of req) data += chunk;
        const ctx = {
          req,
          res,
          method: req.method,
          url: req.url,
          headers: req.headers,
          query: {},
          request: { body: JSON.parse(data) },
          response: {
            get headerSent() {
              return res.headersSent;
            },
          },
          get writable() {
            return res.writable && !res.destroyed;
          },
          set: (name: string, value: string) => void res.setHeader(name, value),
        };
        await KoaMiddleware(bridge)(ctx as unknown as Context, async () => {});
      }),
  ],
];

const all: Array<[string, () => Promise<string>]> = [
  ...nodeServers,
  [
    'Hono',
    () => {
      const app = new Hono();
      app.post(path, HonoMiddleware(bridge) as never);
      return serve(async (request) => app.fetch(request));
    },
  ],
  ['Deno', () => serve(DenoHandler(bridge))],
  ['Next.js', () => serve(createChatHandler({ bridge }))],
];

describe.each(all)('%s', (name, start) => {
  it.each(['error', 'throw'] as const)('breaks off a stream that fails (%s)', async (how) => {
    end = how;
    wait = 20;
    const { text, broken } = await read(await start());
    expect(broken).toBe(true);
    expect(text).toContain('Hello');
    expect(text).not.toContain('[DONE]');
  });

  it('ends a complete stream', async () => {
    end = 'done';
    const { text, broken } = await read(await start());
    expect(broken).toBe(false);
    expect(text).toContain('Hello');
    expect(text).toContain('[DONE]');
  });

  // The others give a web stream to the runtime, which drops what nobody has read yet.
  it.runIf(nodeServers.some(([node]) => node === name))(
    'sends the text of the same turn before it breaks off, and logs the error',
    async () => {
      end = 'throw';
      expect(await read(await start())).toEqual({
        text: 'data: {"content":"Hello"}\n\n',
        broken: true,
      });
      expect(console.error).toHaveBeenCalledWith('Streaming error:', expect.any(Error));
    }
  );
});

it('resets the stream of an HTTP/2 connection, and only that', async () => {
  const server = http2.createServer(NodeHTTPListener(bridge) as never);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = http2.connect(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  cleanups.push(() => (client.destroy(), server.close()));
  const ask = async () => {
    const request = client.request({
      ':method': 'POST',
      ':path': path,
      'content-type': 'application/json',
    });
    request.end(chatBody);
    let text = '';
    const failed = await (async () => {
      for await (const chunk of request) text += String(chunk);
    })().then(
      () => false,
      () => true
    );
    return { text, failed };
  };
  end = 'error';
  expect(await ask()).toEqual({ text: 'data: {"content":"Hello"}\n\n', failed: true });
  end = 'done';
  expect(await ask()).toEqual({
    text: 'data: {"content":"Hello"}\n\ndata: [DONE]\n\n',
    failed: false,
  });
});

describe('the Chrome AI frontend', () => {
  const request = { prompt: 'hi' };

  it.each(['error', 'throw'] as const)('throws when the stream fails (%s)', async (how) => {
    end = how;
    const chrome = new Bridge(new ChromeAIFrontendAdapter(), backend);
    const errors: unknown[] = [];
    chrome.on('stream:error', (event) => void errors.push(event));
    const texts: string[] = [];
    await expect(async () => {
      for await (const text of chrome.chatStream(request)) texts.push(text);
    }).rejects.toThrow('broken');
    expect(texts).toEqual(['Hello']);
    expect(errors).toHaveLength(1);
  });

  it('gives the code of the failure', async () => {
    const chunks = async function* () {
      yield {
        type: 'error',
        sequence: 0,
        error: {
          code: 'RateLimitError',
          message: 'slow down',
          details: { errorCode: 'RATE_LIMIT_EXCEEDED', retryable: true },
        },
      } as IRStreamChunk;
    };
    await expect(new ChromeAIFrontendAdapter().fromIRStream(chunks()).next()).rejects.toMatchObject(
      {
        code: 'RATE_LIMIT_EXCEEDED',
        isRetryable: true,
      }
    );
  });

  it('a handler sends no [DONE] then', async () => {
    end = 'error';
    wait = 20;
    bridge = new Bridge(new ChromeAIFrontendAdapter(), backend);
    const url = await listen(NodeHTTPListener(bridge));
    const response = await fetch(url + '/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'hi', stream: true }),
    });
    await expect(response.text()).rejects.toThrow();
  });
});
