/**
 * The Hono middleware in real applications, with each major version of Hono that
 * is installed here. In Hono 5, `body` on the context cannot be assigned (#372).
 */

import { describe, expect, it } from 'vitest';
import { Hono as Hono4 } from 'hono';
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
const json = (stream: boolean) =>
  JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'Hi' }] });

describe.each([
  ['4', Hono4],
  ['5', Hono5 as unknown as typeof Hono4],
])('Hono %s', (_, Hono) => {
  const app = new Hono().post('/', HonoMiddleware(bridge));

  it('answers a JSON request', async () => {
    const response = await app.request('/', post(json(false)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ echo: 'Hi' });
  });

  it('answers a streaming request', async () => {
    const response = await app.request('/', post(json(true)));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('data: {"echo":"Hi"}');
  });

  it.each([
    ['is not JSON', '{"model"', undefined],
    ['has another content type', 'Hi', 'text/plain'],
  ])('answers 400 when the body %s', async (_when, body, type) => {
    expect((await app.request('/', post(body, type))).status).toBe(400);
  });

  it('leaves the body method of the context alone', async () => {
    const other = new Hono().post('/', async (c, next) => {
      await HonoMiddleware(bridge)(c, next);
      return c.body('from Hono');
    });
    expect(await (await other.request('/', post(json(false)))).text()).toBe('from Hono');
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
