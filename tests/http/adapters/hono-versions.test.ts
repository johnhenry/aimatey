/**
 * The Hono middleware in real applications, with the lowest supported version of Hono
 * and each later major version that is installed here. In Hono 5, `body` on the context cannot be assigned (#372).
 */

import { describe, expect, it } from 'vitest';
import { Hono as Hono4 } from 'hono';
import { Hono as Hono3 } from 'hono-3';
import { Hono as Hono5 } from 'hono-5';
import { HonoMiddleware, HonoRequestAdapter } from '@johnhenry/aimatey-http/hono';
import type { Bridge } from '@johnhenry/aimatey-core';

/** Answers with the text of the last message. */
const bridge = {
  chat: async (body: { messages: Array<{ content: string }> }) => ({
    echo: body.messages.at(-1)?.content,
  }),
  async *chatStream(body: { messages: Array<{ content: string }> }) {
    yield { echo: body.messages.at(-1)?.content };
  },
} as unknown as Bridge;

const post = (body: string, type = 'application/json') => ({
  method: 'POST',
  headers: { 'content-type': type },
  body,
});
const preflight = {
  method: 'OPTIONS',
  headers: { origin: 'http://example.com', 'access-control-request-method': 'POST' },
};
// Hono 3.0 does not take a path here.
const url = 'http://localhost/';
const json = (stream: boolean) =>
  JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'Hi' }] });

describe.each([
  ['3.0.0', Hono3 as unknown as typeof Hono4],
  ['4', Hono4],
  ['5', Hono5 as unknown as typeof Hono4],
])('Hono %s', (_, Hono) => {
  const app = new Hono().post('/', HonoMiddleware(bridge));

  it('answers a JSON request', async () => {
    const response = await app.request(url, post(json(false)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ echo: 'Hi' });
  });

  it('answers a streaming request', async () => {
    const response = await app.request(url, post(json(true)));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(await response.text()).toContain('data: {"echo":"Hi"}');
  });

  it.each([
    [true, 'text/event-stream'],
    [false, 'application/json'],
  ])(
    'has the headers of the middleware and of the response before it (stream: %s)',
    async (stream, contentType) => {
      const other = new Hono().post('/', async (c, next) => {
        c.res = new Response('', { headers: { 'x-before': '1', 'content-type': 'text/html' } });
        return HonoMiddleware(bridge, { cors: true })(c, next);
      });
      const { headers } = await other.request(url, post(json(stream)));
      expect(headers.get('x-before')).toBe('1');
      expect(headers.get('access-control-allow-origin')).toBeTruthy();
      expect(headers.get('content-type')).toBe(contentType);
    }
  );

  /** With a middleware that sets headers before and after the handler. */
  const withHeaders = () => {
    const other = new Hono();
    other.use('*', async (c, next) => {
      c.header('x-before', '1');
      c.header('set-cookie', 'a=1', { append: true });
      c.header('set-cookie', 'b=2', { append: true });
      c.header('cache-control', 'max-age=9');
      await next();
      c.header('x-after', '1');
    });
    other.all('/', HonoMiddleware(bridge, { cors: true }));
    return other;
  };

  it.each([
    ['a stream', post(json(true)), 200, 'text/event-stream', 'no-cache'],
    ['JSON', post(json(false)), 200, 'application/json', 'max-age=9'],
    ['an error', post('{"model"'), 400, 'application/json', 'max-age=9'],
    ['a preflight', preflight, 204, null, 'max-age=9'],
  ])(
    'answers %s with the headers that a middleware set before and after it',
    async (_what, init, code, contentType, cacheControl) => {
      const { status, headers } = await withHeaders().request(url, init);
      expect(status).toBe(code);
      expect(headers.get('x-before')).toBe('1');
      expect(headers.getSetCookie()).toEqual(['a=1', 'b=2']);
      expect(headers.get('x-after')).toBe('1');
      expect(headers.get('cache-control')).toBe(cacheControl);
      expect(headers.get('content-type')).toBe(contentType);
    }
  );

  it.each([
    ['a stream', post(json(true))],
    ['JSON', post(json(false))],
    ['an error', post('{"model"')],
  ])('answers %s without the content length of an earlier response', async (_what, init) => {
    const other = new Hono();
    other.use('*', async (c, next) => {
      c.header('content-length', '1');
      await next();
    });
    other.post('/', async (c, next) => {
      c.res = new Response('x', { headers: { 'content-length': '1' } });
      return HonoMiddleware(bridge)(c, next);
    });
    const { headers } = await other.request(url, init);
    expect(headers.get('content-length')).toBeNull();
  });

  it.each([
    ['is not JSON', '{"model"', undefined],
    ['has another content type', 'Hi', 'text/plain'],
  ])('answers 400 when the body %s', async (_when, body, type) => {
    expect((await app.request(url, post(body, type))).status).toBe(400);
  });

  it('leaves the body method of the context alone', async () => {
    const other = new Hono().post('/', async (c, next) => {
      await HonoMiddleware(bridge)(c, next);
      return c.body('from Hono');
    });
    expect(await (await other.request(url, post(json(false)))).text()).toBe('from Hono');
  });
});

it('HonoRequestAdapter still reads a body that the application assigned (Hono 3 and 4)', async () => {
  let body: unknown;
  const app = new Hono4().get('/', (c) => {
    Object.assign(c, { body: { own: true } });
    body = new HonoRequestAdapter(c).body;
    return c.text('');
  });
  await app.request('/');
  expect(body).toEqual({ own: true });
});
