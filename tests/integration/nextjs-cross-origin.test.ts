/**
 * `createChatHandler()` of aimatey-react-nextjs does not run for pages of other origins.
 */

import { beforeEach, expect, it, vi } from 'vitest';
import type { Bridge } from '@johnhenry/aimatey-core';
import { toUserMessage } from '@johnhenry/aimatey-errors';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';

const APP = 'https://app.example.com';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

/** The answer to a request with `headers`, and how often the model was called. */
async function answer(headers: Record<string, string>, options = {}) {
  const chatStream = vi.fn(async function* () {
    yield { answer: 1 };
  });
  const handler = createChatHandler({ bridge: { chatStream } as unknown as Bridge, ...options });
  const response = await handler(
    new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }] }),
    })
  );
  const body = await response.text();
  return { status: response.status, body, calls: chatStream.mock.calls.length };
}

it.each(['application/json', 'text/plain', 'application/x-www-form-urlencoded'])(
  'refuses a page of another origin (%s)',
  async (type) => {
    const headers = { 'content-type': type, origin: 'https://other.example' };
    expect(await answer(headers)).toMatchObject({ status: 403, calls: 0 });
    expect(await answer({ ...headers, 'sec-fetch-site': 'cross-site' })).toMatchObject({
      status: 403,
      calls: 0,
    });
  }
);

it.each([
  ['the app', { origin: 'http://localhost:3000' }],
  ['the app behind a proxy', { origin: APP, 'sec-fetch-site': 'same-origin' }],
  ['a program', {}],
])('answers %s', async (_what, headers) => {
  expect(await answer(headers as Record<string, string>)).toMatchObject({ status: 200, calls: 1 });
});

it('answers the pages of allowedOrigins, and says so for others', async () => {
  const headers = { origin: APP, 'sec-fetch-site': 'cross-site' };
  expect(await answer(headers, { allowedOrigins: [APP] })).toMatchObject({ status: 200 });
  expect(console.warn).not.toHaveBeenCalled();
  expect((await answer(headers)).body).toContain(`allowedOrigins: ['${APP}']`);
  expect(console.warn).toHaveBeenCalledOnce();
});

it.each([
  [
    'throws',
    () => {
      throw new Error('app');
    },
  ],
  ['rejects', () => Promise.reject(new Error('app'))],
])('answers when onError %s', async (_what, onError) => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bridge = { chat: () => Promise.reject(new Error('backend')) };
  const handler = createChatHandler({ bridge: bridge as unknown as Bridge, onError });
  const response = await handler(
    new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      body: '{"messages":[{"role":"user","content":"Hi"}],"stream":false}',
    })
  );
  expect(response.status).toBe(500);
  // Not the text of the backend, which `onError` can be there to hide
  expect(await response.json()).toEqual({ error: 'Internal server error' });
  expect(error).toHaveBeenCalledWith('The onError function failed:', new Error('app'));
  expect(error).toHaveBeenCalledWith('Chat handler error:', new Error('backend'));
  error.mockRestore();
});

it('answers with the text of the error without onError', async () => {
  vi.spyOn(console, 'error').mockImplementationOnce(() => {});
  const bridge = { chat: () => Promise.reject(new Error('backend')) };
  const response = await createChatHandler({ bridge: bridge as unknown as Bridge })(
    new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      body: '{"messages":[{"role":"user","content":"Hi"}],"stream":false}',
    })
  );
  expect(await response.json()).toEqual({
    error: 'backend',
    userMessage: toUserMessage(new Error('backend')),
  });
});

it('does not log control characters of a body that is not JSON', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const handler = createChatHandler({ bridge: {} as Bridge });
  await handler(
    new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      body: '\u001b[2J\nforged line',
    })
  );
  const logged = (error.mock.calls[0]![1] as Error).message;
  expect(logged).toContain('forged line');
  // eslint-disable-next-line no-control-regex
  expect(logged).not.toMatch(/[\u0000-\u001f]/);
  error.mockRestore();
});

it('checks the name of the app with allowedHosts', async () => {
  const headers = { host: 'rebound.example', origin: 'http://rebound.example' };
  expect(await answer(headers)).toMatchObject({ status: 200 });
  expect(await answer(headers, { allowedHosts: [] })).toMatchObject({ status: 403, calls: 0 });
  expect(await answer({ host: 'localhost:3000' }, { allowedHosts: [] })).toMatchObject({
    status: 200,
  });
});
