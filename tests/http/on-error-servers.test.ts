/** What the client gets when `onError` answers in some way, or not at all, on real servers (#594). */

import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import fastify from 'fastify';
import Koa from 'koa';
// @ts-expect-error -- an alias has no types
import Koa3 from 'koa-3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { ValidationError } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  ExpressMiddleware,
  FastifyHandler,
  KoaMiddleware,
  NodeHTTPListener,
} from '@johnhenry/aimatey-http';
import type { BackendAdapter } from '@johnhenry/aimatey-types';

const path = '/v1/chat/completions';
const backend = {
  metadata: { name: 'b', version: '1.0.0', provider: 'b', capabilities: { streaming: true } },
  execute: () =>
    Promise.reject(
      new ValidationError({
        code: 'INVALID_REQUEST',
        message: 'the text of the provider',
        provenance: { backend: 'b' },
        validationDetails: [],
      })
    ),
} as unknown as BackendAdapter;
const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);

const servers: Server[] = [];
const cleanups: Array<() => unknown> = [];
const listen = async (server: Server): Promise<string> => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => void (logged = vi.spyOn(console, 'error').mockImplementation(() => {})));
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  vi.restoreAllMocks();
});

/** `res` is the object of the handler, `own` the response of the server from outside of it. */
type OnError = (res: any, own: any) => unknown;
/** The handler is made for each request, so that `onError` can also reach the server's response. */
const starts: Record<string, (onError: OnError) => Promise<string>> = {
  Node: (onError) =>
    listen(
      createServer((req, own) => {
        const options = { onError: (_e: Error, _r: unknown, res: unknown) => onError(res, own) };
        void NodeHTTPListener(bridge, options as never)(req, own);
      })
    ),
  Express: (onError) => {
    const app = express();
    app.use(express.json());
    app.use((req, own, next) => {
      const options = { onError: (_e: Error, _r: unknown, res: unknown) => onError(res, own) };
      void ExpressMiddleware(bridge, options as never)(req, own, next);
    });
    return listen(createServer(app));
  },
  Fastify: fastifyWith(false),
  'Fastify with an async hook': fastifyWith(true),
  Koa: koaWith(Koa),
  'Koa 3': koaWith(Koa3),
};
function koaWith(Server: typeof Koa) {
  return (onError: OnError): Promise<string> => {
    const app = new Server();
    app.use(async (own, next) => {
      let data = '';
      for await (const chunk of own.req) data += chunk;
      (own.request as any).body = JSON.parse(data);
      const options = { onError: (_e: Error, _r: unknown, res: unknown) => onError(res, own) };
      await KoaMiddleware(bridge, options as never)(own as never, next);
    });
    return listen(createServer(app.callback()));
  };
}
function fastifyWith(hook: boolean) {
  return async (onError: OnError): Promise<string> => {
    const app = fastify();
    cleanups.push(() => app.close());
    if (hook) {
      app.addHook('onSend', async (_request, _reply, payload) => {
        await pause(5);
        return payload;
      });
    }
    app.post(path, (request, own) => {
      const options = { onError: (_e: Error, _r: unknown, res: unknown) => onError(res, own) };
      return FastifyHandler(bridge, options as never)(request, own);
    });
    return app.listen({ port: 0, host: '127.0.0.1' });
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function ask(server: string, onError: OnError) {
  const url = await starts[server]!(onError);
  const response = await fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'x' }] }),
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  // An answer beside another one fails a little later, and vitest reports that
  await pause(20);
  return { status: response.status, text, headers: response.headers };
}
const names = Object.keys(starts);

describe.each(names)('%s', (server) => {
  it.each([
    ['only logs', () => {}],
    ['returns a number', () => 7],
    ['only logs, after a pause', () => pause(5)],
  ])('the built-in answer when it %s', async (_name, onError) => {
    const { status, text } = await ask(server, onError);
    expect(status).toBe(400);
    expect(JSON.parse(text).error.message).toBe('the text of the provider');
    expect(logged).not.toHaveBeenCalled();
  });

  it('keeps the status and the headers that it sets, without the text of the error', async () => {
    const { status, text, headers } = await ask(server, (res) => {
      res.status(429);
      res.header('Retry-After', '9');
    });
    expect(status).toBe(429);
    expect(headers.get('retry-after')).toBe('9');
    expect(JSON.parse(text).error.message).toBe('Too Many Requests');
  });

  it.each([200, 204, 302])('the status of the error when it only sets %i', async (own) => {
    const { status, text } = await ask(server, (res) => res.status(own));
    expect(status).toBe(400);
    expect(JSON.parse(text).error.message).toBe('Bad Request');
  });

  it('a redirect that it sets without sending anything', async () => {
    const { status, text, headers } = await ask(server, (res) => {
      res.status(302);
      res.header('Location', '/sorry');
    });
    expect(status).toBe(302);
    expect(headers.get('location')).toBe('/sorry');
    expect(text).toBe('');
  });

  it.each([
    [
      'sends',
      (res: any) => {
        res.status(418);
        res.send({ mine: 1 });
      },
    ],
    [
      'sends after a pause',
      async (res: any) => {
        await pause(5);
        res.status(418);
        res.send({ mine: 1 });
      },
    ],
  ])('its own answer when it %s', async (_name, onError) => {
    expect(await ask(server, onError)).toMatchObject({ status: 418, text: '{"mine":1}' });
  });
});

/** Answers with the response of the server itself, some of which begin later. */
const direct: Array<[string, string, (own: any) => unknown]> = [
  ['Node', 'writes', (own) => own.writeHead(418).end('{"mine":1}')],
  ['Node', 'pipes', (own) => pipe(own)],
  ['Express', 'sends', (own) => own.status(418).json({ mine: 1 })],
  ['Express', 'pipes', (own) => pipe(own)],
  ['Express', 'sends a file', (own) => own.status(418).sendFile(fileURLToPath(import.meta.url))],
  [
    'Express',
    'sends a file with its status',
    (own) => own.sendFile(fileURLToPath(import.meta.url)),
  ],
  ...['Fastify', 'Fastify with an async hook'].flatMap((name): typeof direct => [
    [name, 'sends', (own) => void own.code(418).send({ mine: 1 })],
    [name, 'sends with its status', (own) => void own.send({ mine: 1 })],
    [name, 'sends a stream', (own) => void own.code(418).send(body())],
    [
      name,
      'takes over',
      (own) => {
        own.hijack();
        setTimeout(() => own.raw.writeHead(418).end('{"mine":1}'), 10);
      },
    ],
  ]),
  ...['Koa', 'Koa 3'].flatMap((name): typeof direct => [
    [name, 'sets a body', (own) => void Object.assign(own, { status: 418, body: { mine: 1 } })],
    [name, 'sets a stream', (own) => void Object.assign(own, { status: 418, body: body() })],
    [
      name,
      'takes over',
      (own) => {
        own.respond = false;
        setTimeout(() => own.res.writeHead(418).end('{"mine":1}'), 10);
      },
    ],
  ]),
];
function body(): Readable {
  return Readable.from(['{"mine"', ':1}'].map((text) => Buffer.from(text)));
}
function pipe(own: ServerResponse): void {
  own.statusCode = 418;
  body().pipe(own);
}

describe.each(['res.raw', 'the response of the server'])('an answer with %s', (from) => {
  it.each(direct)('%s: one that %s is the only one', async (server, how, answer) => {
    const { status, text } = await ask(server, (res, own) => {
      answer(from === 'res.raw' ? res.raw : own);
    });
    expect(status).toBe(how.endsWith('with its status') ? 200 : 418);
    if (how.includes('a file')) {
      expect(text).toContain('on real servers (#594)');
    } else if (server !== 'Fastify' || !how.includes('a stream')) {
      // Fastify itself sends an empty body there, as the handler returns before the stream begins
      expect(text).toBe('{"mine":1}');
    }
    expect(logged).not.toHaveBeenCalled();
  });
});
