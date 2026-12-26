/**
 * What the HTTP adapters answer to pages of other origins, over real HTTP.
 */

import { once } from 'node:events';
import http from 'node:http';
import { createRequire } from 'node:module';
import net, { type AddressInfo } from 'node:net';
import express from 'express';
import Fastify from 'fastify';
import { Hono } from 'hono';
import { cors as honoCors } from 'hono/cors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '@johnhenry/aimatey-core';
import { ValidationError } from '@johnhenry/aimatey-errors';
import { ErrorCode } from '@johnhenry/aimatey-types';
import {
  createLoggingListener,
  createSecureListener,
  createSimpleListener,
  DenoHandler,
  ExpressMiddleware,
  FastifyHandler,
  HonoMiddleware,
  KoaMiddleware,
  NodeHTTPListener,
} from '@johnhenry/aimatey-http';
import { attachWebSocketServer } from '@johnhenry/aimatey-http/websocket';
import {
  CoreHTTPHandler,
  createReportingErrorHandler,
  type HTTPListenerOptions,
} from '@johnhenry/aimatey-http-core';

// `ws` has no types of its own.
const { WebSocketServer } = createRequire(import.meta.url)('ws') as {
  WebSocketServer: new (options: { server: http.Server }) => NodeJS.EventEmitter;
};

const APP = 'https://app.example.com';
const OTHER = 'https://other.example';

const chat = vi.fn(async () => ({ answer: 1 }));
const bridge = {
  chat,
  async *chatStream() {
    await chat();
    yield { answer: 1 };
  },
  getStats: () => ({}),
} as unknown as Bridge;

type Listener = http.RequestListener;
type Make = (options?: HTTPListenerOptions, ownCors?: string) => Promise<Listener> | Listener;

const web =
  (answer: (request: Request) => Response | Promise<Response>): Listener =>
  async (req, res) => {
    const chunks = await Array.fromAsync(req as AsyncIterable<Buffer>);
    const response = await answer(
      new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      })
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  };

/** The parts of a Koa context that the adapter uses. Koa itself is not installed here. */
const koa =
  (options?: HTTPListenerOptions, ownCors?: string): Listener =>
  async (req, res) => {
    const chunks = await Array.fromAsync(req as AsyncIterable<Buffer>);
    const text = Buffer.concat(chunks).toString();
    const ctx = {
      req,
      res,
      request: { body: text ? (JSON.parse(text) as unknown) : undefined },
      response: { headerSent: false, get: (name: string) => res.getHeader(name) ?? '' },
      writable: true,
      method: req.method,
      url: req.url,
      path: req.url,
      headers: req.headers,
      query: {},
      params: {},
      status: 404,
      body: undefined as unknown,
      respond: true,
      set: (name: string, value: string) => res.setHeader(name, value),
    };
    if (ownCors) {
      ctx.set('Access-Control-Allow-Origin', ownCors);
    }
    await KoaMiddleware(bridge, options)(ctx as never, async () => {});
    if (ctx.respond && !res.headersSent) {
      res.statusCode = ctx.status;
      res.end(typeof ctx.body === 'string' ? ctx.body : JSON.stringify(ctx.body));
    }
  };

const adapters: Record<string, Make> = {
  node: (options, ownCors) => {
    const listener = NodeHTTPListener(bridge, options);
    return (req, res) => {
      if (ownCors) {
        res.setHeader('Access-Control-Allow-Origin', ownCors);
      }
      void listener(req, res);
    };
  },
  express: (options, ownCors) => {
    const app = express();
    app.use((_req, res, next) => {
      if (ownCors) {
        res.setHeader('Access-Control-Allow-Origin', ownCors);
      }
      next();
    });
    app.use(express.json({ type: () => true }), ExpressMiddleware(bridge, options) as never);
    return app;
  },
  koa,
  fastify: async (options, ownCors) => {
    const app = Fastify();
    app.addContentTypeParser('text/plain', { parseAs: 'string' }, (_req, body, done) =>
      done(null, JSON.parse(body as string))
    );
    app.addHook('onRequest', async (_req, reply) => {
      reply.header('x-app', '1');
      if (ownCors) {
        reply.header('access-control-allow-origin', ownCors);
      }
    });
    app.all('/*', FastifyHandler(bridge, options) as never);
    await app.ready();
    return app.routing.bind(app) as Listener;
  },
  hono: (options, ownCors) => {
    const app = new Hono();
    if (ownCors) {
      app.use('*', honoCors({ origin: ownCors }));
    }
    app.all('*', HonoMiddleware(bridge, options));
    return web((request) => app.fetch(request));
  },
  deno: (options) => web(DenoHandler(bridge, options)),
};

const servers: http.Server[] = [];

interface Sent {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

async function serve(listener: Listener) {
  const server = http.createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  // `fetch` does not send all of these headers.
  return (
    headers: http.OutgoingHttpHeaders,
    { method = 'POST', path = '/v1/chat/completions', stream = false } = {}
  ): Promise<Sent> =>
    new Promise((resolve, reject) => {
      const request = http.request(
        { host: '127.0.0.1', port, method, path, headers },
        async (response) => {
          const chunks = await Array.fromAsync(response as AsyncIterable<Buffer>);
          resolve({
            status: response.statusCode!,
            headers: response.headers,
            body: Buffer.concat(chunks).toString(),
          });
        }
      );
      request.on('error', reject);
      request.end(
        method === 'POST'
          ? JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'Hi' }] })
          : undefined
      );
    });
}

const json = { 'content-type': 'application/json' };
const from = (origin: string) => ({ ...json, origin, 'sec-fetch-site': 'cross-site' });
const preflight = (origin: string) => ({
  origin,
  'access-control-request-method': 'POST',
  'access-control-request-headers': 'content-type,x-own',
});

const corsNames = (headers: http.IncomingHttpHeaders) =>
  Object.keys(headers).filter((name) => name.startsWith('access-control-'));

beforeEach(() => {
  chat.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

describe.each(Object.keys(adapters))('%s', (name) => {
  const make = adapters[name]!;
  const type = name === 'hono' || name === 'deno' ? 'application/json' : 'text/plain';

  describe.each([
    ['without the cors option', undefined],
    ['with cors: false', { cors: false }],
  ])('%s', (_what, options) => {
    it.each([
      ['JSON', from(OTHER), {}],
      ['a stream', from(OTHER), { stream: true }],
      ['a simple request', { ...from(OTHER), 'content-type': type }, {}],
      ['a browser without Sec-Fetch-Site', { ...json, origin: OTHER }, {}],
      ['another port', { ...from('http://127.0.0.1:1'), 'sec-fetch-site': 'same-site' }, {}],
      ['a file', from('null'), {}],
    ])('refuses a page of another origin: %s', async (_case, headers, init) => {
      const send = await serve(await make(options));
      const answer = await send(headers, init);
      expect(answer.status).toBe(403);
      expect(corsNames(answer.headers)).toEqual([]);
      expect(chat).not.toHaveBeenCalled();
    });

    it('says what to set', async () => {
      const send = await serve(await make(options));
      const { body } = await send(from(OTHER));
      const { error } = JSON.parse(body) as { error: { message: string } };
      expect(error.message).toContain(`cors: { origin: ['${OTHER}'] }`);
    });

    it('refuses a preflight request', async () => {
      const send = await serve(await make(options));
      const answer = await send(preflight(OTHER), { method: 'OPTIONS' });
      expect(answer.status).toBe(403);
      expect(corsNames(answer.headers)).toEqual([]);
    });

    it.each([
      ['an SDK', json],
      ['its own page', { ...json, origin: 'https://example.com', 'sec-fetch-site': 'same-origin' }],
      ['its own page, by Host', { ...json, host: 'example.com', origin: 'http://example.com' }],
    ])('answers %s, without CORS headers', async (_case, headers) => {
      for (const stream of [false, true]) {
        const send = await serve(await make(options));
        const answer = await send(headers, { stream });
        expect(answer.status).toBe(200);
        expect(answer.body).toContain('"answer":1');
        expect(corsNames(answer.headers)).toEqual([]);
      }
    });
  });

  it.each([
    ['a list', [APP]],
    ['a list, with a slash at the end', [`${APP}/`]],
    ['a function', (origin: string) => origin === APP],
  ])('allows the origins of %s, with credentials', async (_what, origin) => {
    const send = await serve(await make({ cors: { origin } }));
    for (const stream of [false, true]) {
      const { status, headers } = await send(from(APP), { stream });
      expect(status).toBe(200);
      expect(headers['access-control-allow-origin']).toBe(APP);
      expect(headers['access-control-allow-credentials']).toBe('true');
      expect(headers.vary?.toLowerCase()).toContain('origin');
    }
    const asked = await send(preflight(APP), { method: 'OPTIONS' });
    expect(asked.status).toBe(204);
    expect(asked.headers['access-control-allow-headers']).toBe('content-type,x-own');

    chat.mockClear();
    expect((await send(from(OTHER))).status).toBe(403);
    expect(chat).not.toHaveBeenCalled();
    expect((await send(json)).status).toBe(200);
  });

  it.each([
    ['true', true],
    ["'*'", { origin: '*' }],
    ["['*']", { origin: ['*'] }],
    ['no origin', { credentials: true }],
  ])('allows every website with %s, without credentials', async (_what, cors) => {
    const send = await serve(await make({ cors }));
    for (const stream of [false, true]) {
      const { status, headers } = await send(from(OTHER), { stream });
      expect(status).toBe(200);
      expect(headers['access-control-allow-origin']).toBe('*');
      expect(headers['access-control-allow-credentials']).toBeUndefined();
    }
    const { status, headers } = await send(preflight(OTHER), { method: 'OPTIONS' });
    expect(status).toBe(204);
    expect(headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('checks the name of the server with allowedHosts', async () => {
    const send = await serve(await make({ allowedHosts: ['api.example.com'] }));
    const page = (host: string) => ({
      ...json,
      host,
      origin: `http://${host}`,
      'sec-fetch-site': 'same-origin',
    });
    expect((await send(page('localhost:3000'))).status).toBe(200);
    expect((await send(page('API.example.com'))).status).toBe(200);
    chat.mockClear();
    const refused = await send(page('rebound.example:3000'));
    expect(refused.status).toBe(403);
    expect(refused.body).toContain("allowedHosts: ['rebound.example']");
    expect(chat).not.toHaveBeenCalled();
  });

  it('turns credentials off', async () => {
    const send = await serve(await make({ cors: { origin: [APP], credentials: false } }));
    expect((await send(from(APP))).headers['access-control-allow-credentials']).toBeUndefined();
  });

  it.runIf(name !== 'deno')('keeps the header of the application, and follows it', async () => {
    for (const cors of [undefined, false]) {
      chat.mockClear();
      const send = await serve(await make({ cors }, APP));
      for (const stream of [false, true]) {
        const answer = await send(from(APP), { stream });
        expect(answer.status).toBe(200);
        expect(answer.headers['access-control-allow-origin']).toBe(APP);
        expect(answer.headers['access-control-allow-credentials']).toBeUndefined();
      }
      chat.mockClear();
      const refused = await send(from(OTHER));
      expect(refused.status).toBe(403);
      expect(chat).not.toHaveBeenCalled();
    }
  });
});

it('Fastify streams have the headers of the reply', async () => {
  const send = await serve(await adapters.fastify!());
  const { headers } = await send(json, { stream: true });
  expect(headers['x-app']).toBe('1');
  expect(headers['content-type']).toBe('text/event-stream');
});

it.each([
  ['createSimpleListener', () => createSimpleListener(bridge)],
  ['createLoggingListener', () => createLoggingListener(bridge, () => {})],
  ['createSecureListener', () => createSecureListener(bridge, { validateAuth: async () => true })],
])('%s refuses pages of other origins', async (_name, make) => {
  const send = await serve(make());
  expect((await send(from(OTHER))).status).toBe(403);
});

it.each([
  ['createSimpleListener', () => createSimpleListener(bridge, { cors: { origin: APP } })],
  [
    'createLoggingListener',
    () => createLoggingListener(bridge, () => {}, { cors: { origin: APP } }),
  ],
  [
    'createSecureListener',
    () => createSecureListener(bridge, { validateAuth: async () => true, cors: { origin: APP } }),
  ],
])('%s has the cors option', async (_name, make) => {
  const send = await serve(make());
  expect((await send(from(APP))).headers['access-control-allow-origin']).toBe(APP);
});

it.each(['node', 'hono', 'deno'])('%s survives an onError that throws', async (name) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  chat.mockRejectedValueOnce(new Error('backend'));
  const onError = vi.fn(async () => {
    throw new Error('app');
  });
  const send = await serve(await adapters[name]!({ onError }));
  expect((await send(json)).status).toBe(500);
  expect(onError).toHaveBeenCalledOnce();
  expect((await send(json)).status).toBe(200);
});

it.each(['node', 'hono', 'deno'])('%s hides the error when onError throws', async (name) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const refused = new ValidationError({
    code: ErrorCode.INVALID_REQUEST,
    message: 'backend secret',
    validationDetails: [],
    provenance: {},
  });
  const app = new Error('app');
  const onError = () => {
    throw app;
  };
  chat.mockRejectedValueOnce(refused);
  const failed = await (await serve(await adapters[name]!({ onError })))(json);
  expect(failed.status).toBe(400);
  expect(failed.body).toContain('Bad Request');
  expect(failed.body).not.toMatch(/secret|app/);
  expect(log.mock.calls.flat()).toEqual(expect.arrayContaining([app, refused]));

  // Without `onError`, the text of a 4xx error is sent.
  chat.mockRejectedValueOnce(refused);
  const plain = await (await serve(await adapters[name]!()))(json);
  expect(plain).toMatchObject({ status: 400, body: expect.stringContaining('secret') as string });
});

describe('an onError that throws reaches the error handling of the framework', () => {
  const onError = () => {
    throw new Error('app');
  };
  const page = (error: Error) => `own page: ${error.message}`;

  it.each<[string, () => Promise<Listener> | Listener]>([
    [
      'express',
      () => {
        const app = express();
        app.use(express.json(), ExpressMiddleware(bridge, { onError }) as never);
        app.use(((error, _req, res, _next) => {
          res.status(418).send(page(error as Error));
        }) as express.ErrorRequestHandler);
        return app;
      },
    ],
    [
      'fastify',
      async () => {
        const app = Fastify();
        app.setErrorHandler((error, _req, reply) => reply.code(418).send(page(error as Error)));
        app.post('/*', FastifyHandler(bridge, { onError }) as never);
        await app.ready();
        return app.routing.bind(app) as Listener;
      },
    ],
    [
      'koa',
      () => async (req, res) => {
        try {
          await (koa({ onError })(req, res) as unknown as Promise<void>);
        } catch (error) {
          res.statusCode = 418;
          res.end(page(error as Error));
        }
      },
    ],
  ])('%s', async (_name, make) => {
    chat.mockRejectedValueOnce(new Error('backend'));
    const send = await serve(await make());
    expect(await send(json)).toMatchObject({ status: 418, body: 'own page: app' });
  });
});

it.each(['node', 'express'])(
  '%s ends the response of an onError that throws after the headers',
  async (name) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    chat.mockRejectedValueOnce(new Error('backend'));
    const onError = (_error: Error, _req: unknown, res: unknown) => {
      const { raw } = res as { raw: http.ServerResponse };
      raw.writeHead(502);
      raw.write('part');
      throw new Error('app');
    };
    const server = http.createServer(await adapters[name]!({ onError } as HTTPListenerOptions));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: json,
      body: '{"model":"m","messages":[{"role":"user","content":"Hi"}]}',
      signal: AbortSignal.timeout(2000),
    });
    expect(response.status).toBe(502);
    // Node ends the response, Express closes the connection. Before, it stayed open.
    const end = await response.text().catch((error: Error) => error.name);
    expect(end).toBe(name === 'node' ? 'part' : 'TypeError');
  }
);

it('does not log control characters of a body that is not JSON', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const server = http.createServer(NodeHTTPListener(bridge));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    headers: json,
    body: '\u001b[2J\nforged line\u009b',
  });
  expect(response.status).toBe(400);
  const logged = String((error.mock.calls[0]![1] as Error).message);
  expect(logged).toContain('forged line');
  // eslint-disable-next-line no-control-regex
  expect(logged).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
});

it('refuses a regular expression as origin when the handler is created', () => {
  for (const origin of [/example/, [/example/]]) {
    expect(() => NodeHTTPListener(bridge, { cors: { origin: origin as never } })).toThrow(
      /has to be a string/
    );
  }
});

it('does not take the promise of an async function for a yes', async () => {
  const origin = (async () => true) as never;
  const send = await serve(await adapters.node!({ cors: { origin } }));
  const { status, headers } = await send(from(OTHER));
  expect(status).toBe(403);
  expect(corsNames(headers)).toEqual([]);
});

it('CoreHTTPHandler reads the headers in any case', async () => {
  const handler = new CoreHTTPHandler({ bridge });
  const response = { status: vi.fn(), header: vi.fn(), send: vi.fn(), isWritable: () => true };
  const request = {
    method: 'POST',
    url: '/v1/chat/completions',
    headers: { Host: 'localhost', Origin: OTHER },
    body: {},
  };
  await handler.handle(request as never, response as never);
  expect(response.status).toHaveBeenCalledWith(403);
  expect(chat).not.toHaveBeenCalled();
});

describe('health and metrics pages', () => {
  const options = { health: { enabled: true }, metrics: { enabled: true } };
  const link = {
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };

  it('can be opened with a link on another website', async () => {
    const send = await serve(await adapters.node!(options));
    expect((await send(link, { method: 'GET', path: '/health/live' })).status).toBe(200);
    expect((await send(link, { method: 'GET', path: '/metrics' })).status).toBe(200);
  });

  it('cannot be read by a page of another origin, or be put in a frame', async () => {
    const send = await serve(await adapters.node!(options));
    const init = { method: 'GET', path: '/metrics' };
    expect((await send(from(OTHER), init)).status).toBe(403);
    expect((await send({ ...link, 'sec-fetch-dest': 'iframe' }, init)).status).toBe(403);
    expect((await send(link, { method: 'GET' })).status).toBe(403);
  });
});

it('says once for each origin on the server what to set', async () => {
  const send = await serve(await adapters.node!());
  await send(from(OTHER));
  await send(from(OTHER));
  expect(console.warn).toHaveBeenCalledOnce();
  expect(vi.mocked(console.warn).mock.calls[0]![0]).toContain(OTHER);
  for (let i = 0; i < 20; i++) {
    await send(from(`https://${i}.example`));
  }
  expect(console.warn).toHaveBeenCalledTimes(10);

  const log = vi.fn();
  const logged = await serve(await adapters.node!({ logging: true, log }));
  await logged(from(OTHER));
  expect(log.mock.calls.flat().join(' ')).toContain(OTHER);
  expect(console.warn).toHaveBeenCalledTimes(10);
});

it('a page that is refused cannot end the process with a bad WebSocket frame', async () => {
  const server = http.createServer();
  servers.push(server);
  const sockets = new WebSocketServer({ server });
  attachWebSocketServer(sockets, bridge, { heartbeatMs: 0 });
  const errors: unknown[] = [];
  sockets.on('connection', (connection: NodeJS.EventEmitter) => {
    connection.on('error', (error: unknown) => errors.push(error));
    // Without the listener of the handler, `ws` would throw here.
    expect(connection.listenerCount('error')).toBe(2);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  const client = net.connect(port, '127.0.0.1');
  client.write(
    [
      'GET / HTTP/1.1',
      `Host: localhost:${port}`,
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      `Origin: ${OTHER}`,
      '',
      '',
    ].join('\r\n')
  );
  await once(client, 'data');
  client.write(Buffer.from([0xff, 0xff, 0xff, 0xff]));
  await vi.waitFor(() => expect(errors).toHaveLength(1));
  expect(String(errors[0])).toContain('Invalid WebSocket frame');
  client.destroy();
});

it('createReportingErrorHandler answers when the reporter throws at once', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const handle = createReportingErrorHandler(() => {
    throw new Error('reporter');
  });
  const send = await serve((req, res) => handle(new Error('backend'), req, res));
  expect((await send(json)).status).toBe(500);
});
