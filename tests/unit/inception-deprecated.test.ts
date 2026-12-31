import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { InceptionBackendAdapter } from '@johnhenry/aimatey-backend';
import type { IRChatRequest, IRDecisionRequest } from '@johnhenry/aimatey-types';

const metadata = { requestId: 'r', timestamp: 0 };
const chat: IRChatRequest = { messages: [{ role: 'user', content: 'hi' }], metadata };
const decision: IRDecisionRequest = {
  state: 'hi',
  questions: { ok: { type: 'noul', instructions: 'Is it a greeting?' } },
  metadata,
};

const calls: Array<[string, (adapter: InceptionBackendAdapter) => Promise<unknown>]> = [
  ['execute()', (adapter) => adapter.execute(chat)],
  [
    'executeStream()',
    async (adapter) => {
      for await (const _ of adapter.executeStream(chat));
    },
  ],
  ['decide()', (adapter) => adapter.decide(decision)],
];

// A fresh module each time: the warning comes once in a process.
beforeEach(() => vi.resetModules());
afterEach(() => vi.restoreAllMocks());

it.each(calls)('%s of InceptionBackendAdapter warns once (#637)', async (_name, call) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response('', { status: 404 }));
  const { InceptionBackendAdapter } = await import('@johnhenry/aimatey-backend');
  const adapter = new InceptionBackendAdapter({ apiKey: 'test' });
  adapter.fromIR(chat);
  expect(warn).not.toHaveBeenCalled();

  await call(adapter).catch(() => undefined);
  // The request is still sent
  expect(fetchMock).toHaveBeenCalled();
  for (const [, other] of calls) await other(adapter).catch(() => undefined);
  expect(warn).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(
    expect.stringMatching(/InceptionBackendAdapter is deprecated.*2026-12-28/)
  );
});
