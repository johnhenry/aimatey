/**
 * When a client disconnects, the request to the provider is stopped at once,
 * also while the provider is silent (#358). Both sides are real connections:
 * the provider is an HTTP server that never answers, or stops after one text.
 */

import { createServer, request as httpRequest, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import fastify from 'fastify';
import { Hono } from 'hono';
import type { Context } from 'koa';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  DenoHandler,
  ExpressMiddleware,
  FastifyHandler,
  HonoMiddleware,
  KoaMiddleware,
  NodeHTTPListener,
} from '@johnhenry/aimatey-http';
import { handleStreamingRequest } from '@johnhenry/aimatey-http-core';

const servers: Server[] = [];
const cleanups: Array<() => unknown> = [];

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** What the provider sends before it goes silent. */
let sent = '';
/** Resolves when the provider has the request, and when its connection is closed. */
let asked: PromiseWithResolvers<void>;
let closed: PromiseWithResolvers<void>;
let bridge: Bridge;
let onError: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  // Local to this attempt: a late event of an earlier test must not count here.
  const received = (asked = Promise.withResolvers<void>());
  const ended = (closed = Promise.withResolvers<void>());
  const provider = await listen((req, res) => {
    req.resume();
    res.on('close', () => ended.resolve());
    if (sent) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(sent);
    }
    received.resolve();
  });
  bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new OpenAIBackendAdapter({ apiKey: 'k', baseURL: provider })
  );
  onError = vi.fn();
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

const within = (promise: Promise<unknown>, ms: number) =>
  Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ]);

const text = 'data: {"choices":[{"index":0,"delta":{"content":"Hello"}}]}\n\n';
const cases = [
  { name: 'before the first chunk', stream: true, before: '' },
  { name: 'after the first text', stream: true, before: text },
  { name: 'during a request without streaming', stream: false, before: '' },
];
const body = (stream: boolean) =>
  JSON.stringify({ model: 'gpt-4o', stream, messages: [{ role: 'user', content: 'hi' }] });
const path = '/v1/chat/completions';

const nodeServers: Array<[string, () => Promise<string>]> = [
  ['Node', () => listen(NodeHTTPListener(bridge, { onError }))],
  [
    'Express',
    () => {
      const app = express();
      app.use(express.json());
      app.use(ExpressMiddleware(bridge, { onError }) as express.RequestHandler);
      return listen(app);
    },
  ],
  [
    'Fastify',
    async () => {
      const app = fastify();
      cleanups.push(() => app.close());
      app.post(path, FastifyHandler(bridge, { onError }) as never);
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
        await KoaMiddleware(bridge, { onError })(ctx as unknown as Context, async () => {});
      }),
  ],
];

describe.each(nodeServers)('%s: the client disconnects', (_, start) => {
  it.each(cases)('$name', async ({ stream, before }) => {
    sent = before;
    const url = await start();
    const client = httpRequest(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    client.on('error', () => {});
    const answered = new Promise<void>((resolve) => {
      client.on('response', (res) => {
        res.on('error', () => {});
        res.once('data', () => resolve());
      });
    });
    client.end(body(stream));
    await (before ? answered : asked.promise);

    client.destroy();
    expect(await within(closed.promise, 1000)).toBe(true);
    // Nobody is there to answer, and the abort is not an error of the application.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onError).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });
});

const fetchHandlers: Array<[string, () => (request: Request) => Promise<Response>]> = [
  [
    'Hono',
    () => {
      const app = new Hono();
      app.post(path, HonoMiddleware(bridge, { onError }) as never);
      return async (request) => app.fetch(request);
    },
  ],
  ['Deno', () => DenoHandler(bridge, { onError })],
];

describe.each(fetchHandlers)('%s: the client disconnects', (_, create) => {
  const send = (stream: boolean) => {
    const controller = new AbortController();
    const response = create()(
      new Request(`http://localhost${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body(stream),
        signal: controller.signal,
      })
    );
    response.catch(() => {});
    return { controller, response };
  };

  it.each(cases)('$name (the signal of the request)', async ({ stream, before }) => {
    sent = before;
    const { controller, response } = send(stream);
    await (before ? (await response).body!.getReader().read() : asked.promise);
    controller.abort();
    expect(await within(closed.promise, 1000)).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('after the first text (the server cancels the body)', async () => {
    sent = text;
    const reader = (await send(true).response).body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(await within(closed.promise, 1000)).toBe(true);
    expect(console.error).not.toHaveBeenCalled();
  });
});

it('handleStreamingRequest: the client disconnects', async () => {
  sent = text;
  const url = await listen(
    (_req, res) => void handleStreamingRequest(bridge, JSON.parse(body(true)), res)
  );
  const client = httpRequest(url);
  client.on('error', () => {});
  const answered = new Promise<void>((resolve) => {
    client.on('response', (res) => {
      res.on('error', () => {});
      res.once('data', () => resolve());
    });
  });
  client.end();
  await answered;
  client.destroy();
  expect(await within(closed.promise, 1000)).toBe(true);
});

describe('a client that stays', () => {
  it('gets the whole answer, and the signal stays quiet', async () => {
    const answer = `${text}data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`;
    const provider = await listen((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(answer);
    });
    const signals: AbortSignal[] = [];
    const backend = new OpenAIBackendAdapter({ apiKey: 'k', baseURL: provider });
    const { executeStream } = backend;
    backend.executeStream = function (request, signal) {
      if (signal) signals.push(signal);
      return executeStream.call(this, request, signal);
    };
    const url = await listen(NodeHTTPListener(new Bridge(new OpenAIFrontendAdapter(), backend)));
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body(true),
    });
    const received = await response.text();
    expect(received).toContain('Hello');
    expect(received).toContain('[DONE]');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);
  });
});
