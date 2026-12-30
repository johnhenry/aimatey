/**
 * Every way by which the packages for servers send the error of a provider to a client. Each
 * gives the client the masked text and the operator the full error. An export that is on none of
 * the lists here fails the first test: decide on which one it belongs, and test it if it sends
 * errors.
 */

import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import fastify from 'fastify';
import { Hono } from 'hono';
import type { Context } from 'koa';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { ProviderError, ValidationError } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import * as http from '@johnhenry/aimatey-http';
import * as core from '@johnhenry/aimatey-http-core';
import * as websocket from '@johnhenry/aimatey-http/websocket';
import * as next from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import * as proxy from '../../packages/cli/src/proxy.js';

const FULL = 'No access for arn:aws:iam::123456789012:user/jane at 10.1.2.3';
const MASKED = 'No access for arn:aws:iam::[account]:user/[name] at [address]';
const path = '/v1/chat/completions';
const body = JSON.stringify({
  model: 'm',
  stream: true,
  messages: [{ role: 'user', content: 'x' }],
});
const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body };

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
    // Some adapters have returned by then
    await new Promise((resolve) => setTimeout(resolve, 30));
    yield { type: 'error', sequence: 2, error: { code: 'PROVIDER_ERROR', message: FULL } };
  },
} as unknown as BackendAdapter;
const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);

const log = vi.fn();
const servers: Server[] = [];
const cleanups: Array<() => unknown> = [];
beforeEach(() => {
  log.mockReset();
  vi.spyOn(console, 'error').mockImplementation(log);
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  vi.restoreAllMocks();
});

const isFull = (error: unknown) => error instanceof Error && error.message === FULL;
const count = (calls: unknown[][]) => calls.filter((args) => args.some(isFull)).length;

async function ask(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return (await fetch(`http://127.0.0.1:${port}${path}`, post)).text();
}
const request = () => new Request(`http://localhost${path}`, post);

async function overSocket(
  attach: (socket: never) => void,
  request: unknown = JSON.parse(body)
): Promise<string> {
  const sent: string[] = [];
  let receive!: (data: string) => void;
  attach({
    send: (text: string) => void sent.push(text),
    close: () => {},
    on: (type: string, listener: (data: string) => void) => {
      if (type === 'message') receive = listener;
    },
  } as never);
  receive(JSON.stringify({ type: 'chat', id: '1', request }));
  await vi.waitFor(() => expect(sent.join()).toMatch(/"type":"done"/));
  return sent.join();
}

type OnError = (...args: any[]) => any;
interface Way {
  /** What the client reads of a stream that fails midway */
  stream: (onError?: OnError) => Promise<string>;
  /** It has no `onError`, so the error goes only to the console */
  onlyLogs?: true;
}

/** The exports that answer a client with a bridge or a backend. */
const STREAMS: Record<string, Way> = {
  NodeHTTPListener: {
    stream: (onError) => ask(http.NodeHTTPListener(bridge, { onError })),
  },
  createSimpleListener: { stream: () => ask(http.createSimpleListener(bridge)), onlyLogs: true },
  createSecureListener: {
    stream: () => ask(http.createSecureListener(bridge, { validateAuth: () => true })),
    onlyLogs: true,
  },
  ExpressMiddleware: {
    stream: (onError) => {
      const app = express();
      app.use(express.json());
      app.use(http.ExpressMiddleware(bridge, { onError }) as express.RequestHandler);
      return ask(app);
    },
  },
  FastifyHandler: {
    stream: async (onError) => {
      const app = fastify();
      cleanups.push(() => app.close());
      app.post(path, http.FastifyHandler(bridge, { onError }) as never);
      const url = await app.listen({ port: 0, host: '127.0.0.1' });
      return (await fetch(url + path, post)).text();
    },
  },
  KoaMiddleware: {
    // Koa is not installed here, so this is the part of its context that the adapter uses.
    stream: (onError) =>
      ask(async (req, res) => {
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
          status: 404,
          body: undefined as unknown,
        };
        await http.KoaMiddleware(bridge, { onError })(ctx as unknown as Context, async () => {});
        // Koa sends the body when the middleware has returned
        if (ctx.body !== undefined) {
          res.writeHead(ctx.status).end(JSON.stringify(ctx.body));
        }
      }),
  },
  HonoMiddleware: {
    stream: async (onError) => {
      const app = new Hono();
      app.post(path, http.HonoMiddleware(bridge, { onError }) as never);
      return (await app.fetch(request())).text();
    },
  },
  DenoHandler: {
    stream: async (onError) => (await http.DenoHandler(bridge, { onError })(request())).text(),
  },
  handleStreamingRequest: {
    stream: () =>
      ask((_req, res) => void core.handleStreamingRequest(bridge, JSON.parse(body), res, 'openai')),
    onlyLogs: true,
  },
  createWebSocketHandler: {
    stream: (onError) =>
      overSocket(websocket.createWebSocketHandler(bridge, { onError, heartbeatMs: 0 })),
  },
  attachWebSocketServer: {
    stream: (onError) =>
      overSocket((socket) => {
        const server = { on: (_type: string, listener: OnError) => listener(socket) };
        websocket.attachWebSocketServer(server as never, bridge, { onError, heartbeatMs: 0 });
      }),
  },
  createChatHandler: {
    stream: async (onError) =>
      (await next.createChatHandler({ bridge, onError })(request())).text(),
  },
  createHandler: {
    stream: () => ask(proxy.createHandler(backend, 'openai', false)),
    onlyLogs: true,
  },
};

/** Exports that write an error which they get, or that call one of these. */
const ERRORS: Record<string, (error: Error) => string | Promise<string>> = {
  sanitizeErrorMessage: (error) => core.sanitizeErrorMessage(error, 400),
  sendError: (error) => ask((_req, res) => core.sendError(res, error, 400)),
  sendSSEError: (error) => ask((_req, res) => core.sendSSEError(res, error)),
  defaultErrorHandler: (error) => ask((req, res) => void core.defaultErrorHandler(error, req, res)),
  createLoggingErrorHandler: (error) =>
    ask((req, res) => void core.createLoggingErrorHandler(() => {})(error, req, res)),
  createReportingErrorHandler: (error) =>
    ask(
      (req, res) => void core.createReportingErrorHandler(() => Promise.resolve())(error, req, res)
    ),
  HealthCheck: (error) => health((config) => new core.HealthCheck(bridge, config), error),
  createHealthCheck: (error) => health((config) => core.createHealthCheck(bridge, config), error),
};
async function health(create: (config: object) => any, error: Error): Promise<string> {
  const check = create({ customChecks: { db: () => Promise.reject(error) } });
  return JSON.stringify(await check.check());
}

/** Tested through one of the above, as they only pass on to it. */
const THROUGH: Record<string, string> = {
  CoreHTTPHandler: 'NodeHTTPListener',
  createLoggingListener: 'NodeHTTPListener',
  wrapErrorHandler: 'defaultErrorHandler',
  createHealthCheckMiddleware: 'HealthCheck',
  createReadinessCheck: 'HealthCheck',
};

/**
 * They send no error of a provider, or only what the caller gives them. `createChatAction()`
 * throws an error with a masked text, see below.
 */
const OTHERS = `
  GenericRateLimiter RateLimiter RouteMatcher SSEKeepAlive applyPathPrefix breakResponse
  collectBridgeMetrics collectRouterMetrics combineAuthValidators combineKeyGenerators
  createAPIKeyValidator createAbortController createBasicAuthValidator createBearerTokenValidator
  createDefaultRoutes createDisconnectSignal createLivenessCheck createMetricsHandler
  createStreamFramer defaultAuthValidator detectProviderFormat detectStreamFraming
  extractBearerToken formatPrometheus geminiModelFromURL getClientIP getHTTPStatusCode handleCORS
  handlePreflight isClientError isGeminiStreamURL isPreflight isRetryableError isServerError
  normalizeCORSOptions normalizePath onClientDisconnect parseRequest requestWantsStream
  requireAllAuth sendJSON sendNoContent sendSSEChunk sendSSEDone sendSSEEvent sendSSEHeaders
  sendText skipAuthForPaths streamHeaders supportsStreaming tokenKeyGenerator userIDKeyGenerator
  DenoRequestAdapter DenoResponseAdapter ExpressRequestAdapter ExpressResponseAdapter
  FastifyRequestAdapter FastifyResponseAdapter HonoRequestAdapter HonoResponseAdapter
  KoaRequestAdapter KoaResponseAdapter NodeRequestAdapter NodeResponseAdapter
  isWebSocketRequestAllowed createStreamingResponse createSSEResponse
  createChatAction main
`;

it('knows every export of the packages for servers', () => {
  const known = [
    ...Object.keys({ ...STREAMS, ...ERRORS, ...THROUGH }),
    ...OTHERS.trim().split(/\s+/),
  ];
  const exported = Object.keys({ ...core, ...http, ...websocket, ...next, ...proxy });
  expect(exported.toSorted()).toEqual(known.toSorted());
  for (const through of Object.values(THROUGH)) {
    expect({ ...STREAMS, ...ERRORS }).toHaveProperty(through);
  }
});

describe.each(Object.entries(STREAMS))('%s', (_name, { stream, onlyLogs }) => {
  it('an error in a stream that has begun: masked for the client, once in full in the log', async () => {
    const text = await stream();
    expect(text).toContain('Hello');
    if (_name !== 'handleStreamingRequest') {
      expect(text).toContain(MASKED);
    }
    expect(text).not.toContain('123456789012');
    await vi.waitFor(() => expect(count(log.mock.calls)).toBe(1));
  });

  it.skipIf(onlyLogs)('and once in full to `onError`', async () => {
    const onError = vi.fn(() => new Response());
    expect(await stream(onError)).toContain(MASKED);
    await vi.waitFor(() => expect(count(onError.mock.calls)).toBe(1));
    expect(count(log.mock.calls)).toBe(0);
  });
});

it('createChatAction: a masked text is thrown, and the error is in the log', async () => {
  const fail = (error: unknown) => ({ chat: () => Promise.reject(error) }) as unknown as Bridge;
  const run = (bridge: Bridge | (() => Bridge)) =>
    next
      .createChatAction({ bridge })({ messages: [{ role: 'user', content: 'Hi' }] })
      .then(
        () => undefined,
        (error: Error) => error
      );
  const error = new Error(FULL);
  const thrown = await run(fail(error));
  expect(thrown).toBeInstanceOf(Error);
  expect(thrown!.message).toBe(MASKED);
  expect(thrown).not.toHaveProperty('cause');
  expect(log).toHaveBeenCalledWith('Chat action error:', error);
  const ofOption = () => {
    throw new Error('db.internal is down');
  };
  expect((await run(ofOption))!.message).toBe('Internal server error');
  // `redirect()` of Next.js throws one
  const redirect = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/' });
  expect(await run(fail(redirect))).toBe(redirect);
});

describe('`onError` for an error before the answer', () => {
  const plain = JSON.stringify({ ...JSON.parse(body), stream: false });
  const streaming = post.body;
  beforeEach(() => void (post.body = plain));
  afterEach(() => void (post.body = streaming));
  const ways = Object.entries(STREAMS).filter(
    ([name, { onlyLogs }]) => !onlyLogs && !/WebSocket/.test(name)
  );

  it.each(ways)('%s: the usual answer when it only logs', async (_name, { stream }) => {
    const usual = await stream();
    expect(JSON.parse(usual)).toHaveProperty('error');
    log.mockClear();
    const calls: unknown[] = [];
    expect(await stream((error) => calls.push(error))).toBe(usual);
    expect(calls).toEqual([expect.any(Error)]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each(ways)('%s: an error when it only sets a status of success', async (_name, { stream }) => {
    const text = await stream((_error, _req, res) => void res?.status(200));
    expect(JSON.parse(text)).toHaveProperty('error');
  });

  it.each(ways)('%s: the answer that it gives, also after a pause', async (_name, { stream }) => {
    const text = await stream(async (_error, _req, res) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      res?.status(418);
      res?.send({ mine: true });
      return Response.json({ mine: true }, { status: 418 });
    });
    expect(JSON.parse(text)).toEqual({ mine: true });
  });
});

it.each(Object.entries(ERRORS))('%s masks the error that it gets', async (_name, write) => {
  const provenance = { backend: 'b' };
  for (const error of [
    new ValidationError({
      code: 'INVALID_REQUEST',
      message: FULL,
      provenance,
      validationDetails: [],
    }),
    new ProviderError({ code: 'PROVIDER_ERROR', message: FULL, provenance, isRetryable: true }),
  ]) {
    const text = await write(error);
    expect(text).not.toBe('');
    expect(text).not.toMatch(/123456789012|jane|10\.1\.2\.3/);
  }
});
