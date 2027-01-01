/** The first error of a user's hook is shown, and no request fails because of it (#657). */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRChatStream } from '@johnhenry/aimatey-types';

const warn = vi.spyOn(console, 'warn');
beforeEach(() => {
  warn.mockReset().mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockReset();
});

const request = { model: 'm', messages: [{ role: 'user' as const, content: 'Hi' }] };
const mock = () => new MockBackendAdapter({ defaultModel: 'm', defaultResponse: 'Hello' });
const create = (backend: ConstructorParameters<typeof Bridge>[1] = mock(), config = {}) =>
  new Bridge(new OpenAIFrontendAdapter(), backend, config);
/** What was shown, after the rejections of async hooks. */
async function shown() {
  await new Promise((resolve) => setTimeout(resolve));
  return warn.mock.calls.map(([text]) => text as string);
}

const hooks = [
  [
    'throws',
    () => {
      throw new Error('broken hook');
    },
  ],
  ['rejects', () => Promise.reject(new Error('broken hook'))],
] as const;

it.each(hooks)('once for each bridge, if a listener %s', async (_, hook) => {
  const bridge = create();
  const other = vi.fn();
  bridge.on('*', hook);
  bridge.on('*', other);
  await bridge.chat(request);
  await bridge.chat(request);
  expect(other.mock.calls.length).toBeGreaterThan(3);
  expect(await shown()).toEqual([
    expect.stringMatching(/^Bridge: a listener for 'request:start' failed.*broken hook/s),
  ]);

  const second = create();
  second.on('*', hook);
  await second.chat(request);
  expect(await shown()).toHaveLength(2);
});

it.each(hooks)('once for each router, if onWarning %s', async (_, onWarning) => {
  const router = new Router({ onWarning, defaultBackend: 'a' }).register('a', mock());
  router.unregister('a');
  router.register('b', mock());
  await create(router).chat(request);
  expect(await shown()).toEqual([expect.stringMatching(/^Router: onWarning failed.*broken hook/s)]);
});

it.each(hooks)('for onContractViolation that %s', async (_, onContractViolation) => {
  const backend = mock();
  backend.executeStream = async function* (): IRChatStream {
    yield { type: 'content', sequence: 0, delta: 'Hel' };
  };
  const bridge = create(backend, { onContractViolation });
  for await (const _chunk of bridge.chatStream({ ...request, stream: true }));
  expect(await shown()).toEqual([expect.stringMatching(/^Bridge: onContractViolation failed/)]);
});

it('without a key that is in the error', async () => {
  const bridge = create();
  const key = `sk-${'a1B2'.repeat(10)}`;
  const login = 'me:p@ss:w0rd';
  bridge.on('*', () => {
    throw new Error(`no answer for ${key} from https://${login}@logs.test/a?b=c@d`);
  });
  await bridge.chat(request);
  const [text] = await shown();
  expect(text).toContain('no answer for');
  expect(text).not.toContain(key);
  expect(text).toContain('from https://[REDACTED]@logs.test/a?b=c@d');
});
