/**
 * `linkSignals` replaces `AbortSignal.any()`, which the Edge runtime of Next.js does
 * not have when it runs locally (#388). Everything here runs without it.
 */

import { getEventListeners } from 'node:events';
import { globSync, readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { DenoHandler, HonoMiddleware } from '@johnhenry/aimatey-http';
import { createDecisionEnsemble } from '@johnhenry/aimatey-patterns';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import { createMockDecisionBackend } from '@johnhenry/aimatey-testing';
import type { BackendAdapter, IRChatRequest, IRDecisionRequest } from '@johnhenry/aimatey-types';
import { linkSignals } from '@johnhenry/aimatey-utils';
import { Hono } from 'hono';

const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
beforeAll(() => {
  Reflect.deleteProperty(AbortSignal, 'any');
});
afterAll(() => {
  Object.defineProperty(AbortSignal, 'any', any);
});
afterEach(() => vi.restoreAllMocks());

const listeners = (signal: AbortSignal) => getEventListeners(signal, 'abort').length;

describe('linkSignals', () => {
  it('aborts with the reason of the source that aborts, and then stops listening', () => {
    const [a, b] = [new AbortController(), new AbortController()];
    const { signal } = linkSignals(a.signal, undefined, b.signal);
    expect(signal.aborted).toBe(false);

    const reason = new DOMException('too slow', 'TimeoutError');
    b.abort(reason);
    expect(signal.reason).toBe(reason);
    expect([listeners(a.signal), listeners(b.signal)]).toEqual([0, 0]);

    a.abort('later');
    expect(signal.reason).toBe(reason);
  });

  it('is aborted from the start by a source that is, and listens to none', () => {
    const a = new AbortController();
    const { signal } = linkSignals(a.signal, AbortSignal.abort('early'));
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('early');
    expect(listeners(a.signal)).toBe(0);
  });

  it('listens until it is released', () => {
    const a = new AbortController();
    const link = linkSignals(a.signal, a.signal);
    expect(listeners(a.signal)).toBe(1);

    link.release();
    expect(listeners(a.signal)).toBe(0);
    a.abort();
    expect(link.signal.aborted).toBe(false);
  });

  it('can be aborted without a source', () => {
    const a = new AbortController();
    const link = linkSignals(a.signal);
    link.abort('stop');
    expect(link.signal.reason).toBe('stop');
    expect(a.signal.aborted).toBe(false);
    expect(listeners(a.signal)).toBe(0);
    expect(linkSignals().signal.aborted).toBe(false);
  });
});

const sse = (choice: object) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`;
const answers = {
  stream: `${sse({ delta: { content: 'Hi' } })}${sse({ delta: {}, finish_reason: 'stop' })}data: [DONE]\n\n`,
  json: JSON.stringify({
    id: 'x',
    model: 'm',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
  }),
};

/** The provider answers each request, or refuses it. */
function provider(status = 200) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const streaming = JSON.parse(init!.body as string).stream;
    return new Response(status === 200 ? answers[streaming ? 'stream' : 'json'] : '{}', {
      status,
    });
  });
}

const backend = () => new OpenAIBackendAdapter({ apiKey: 'k' });
const bridge = () => new Bridge(new OpenAIFrontendAdapter(), backend());
const chat = { model: 'm', messages: [{ role: 'user' as const, content: 'hi' }] };
const ir = (): IRChatRequest => ({
  messages: chat.messages,
  parameters: { model: 'm' },
  metadata: { requestId: 'r', timestamp: 1 },
});
const decision: IRDecisionRequest = {
  state: 'x',
  questions: { yes: { type: 'noul', instructions: 'Yes?' } },
  metadata: { requestId: 'r', timestamp: 1 },
};
const decider = () =>
  createMockDecisionBackend({
    name: 'm',
    answers: { yes: { type: 'noul', value: 0.9 } },
  });

/** Everything that combines the caller's signal with one of its own. */
const users: Array<[string, (signal: AbortSignal) => Promise<unknown>]> = [
  [
    'a streaming backend',
    async (signal) => {
      const types: string[] = [];
      for await (const chunk of backend().executeStream(ir(), signal)) types.push(chunk.type);
      expect(types.at(-1)).toBe('done');
    },
  ],
  [
    'a streaming backend that the consumer leaves',
    async (signal) => {
      for await (const chunk of backend().executeStream(ir(), signal)) {
        if (chunk.type === 'content') break;
      }
    },
  ],
  ...(['first', 'all'] as const).map((strategy): (typeof users)[0] => [
    `Router.dispatchParallel, ${strategy}`,
    async (signal) => {
      const router = new Router().register('a', backend()).register('b', backend());
      const { response } = await router.dispatchParallel(ir(), { strategy, timeout: 5000 }, signal);
      expect(response.message.content).toBeTruthy();
    },
  ]),
  [
    'Bridge.decideBatch',
    async (signal) => {
      const deciding = new Bridge(new OpenAIFrontendAdapter(), decider());
      const results = await deciding.decideBatch(['x', 'y'], decision.questions, { signal });
      expect(results).toHaveLength(2);
    },
  ],
  [
    'createDecisionEnsemble',
    async (signal) => {
      const ensemble = createDecisionEnsemble([decider(), decider()], { timeout: 5000 });
      expect((await ensemble.decide!(decision, signal)).answers.yes).toBeDefined();
    },
  ],
];

describe('without AbortSignal.any', () => {
  it.each(users)('%s works, and leaves no listener on the signal', async (_, run) => {
    provider();
    const caller = new AbortController();
    for (let i = 0; i < 20; i++) await run(caller.signal);
    await vi.waitFor(() => expect(listeners(caller.signal)).toBe(0));
  });

  it('dispatchParallel still stops the slower backends of the first answer', async () => {
    const caller = new AbortController();
    let slow: AbortSignal | undefined;
    const waiting = {
      ...backend(),
      metadata: backend().metadata,
      execute: (_request: IRChatRequest, signal?: AbortSignal) =>
        new Promise((_, reject) => {
          slow = signal;
          signal!.addEventListener('abort', () => reject(signal!.reason));
        }),
    } as unknown as BackendAdapter;
    provider();
    const router = () => new Router().register('fast', backend()).register('slow', waiting);

    await router().dispatchParallel(ir(), { strategy: 'first' }, caller.signal);
    expect(slow!.aborted).toBe(true);

    // It may go on, but the caller can still stop it.
    const options = { strategy: 'first', cancelOnFirstSuccess: false } as const;
    await router().dispatchParallel(ir(), options, caller.signal);
    expect(slow!.aborted).toBe(false);
    caller.abort('enough');
    expect(slow!.reason).toBe('enough');
  });

  const app = (path: string) => {
    const hono = new Hono();
    hono.use(path, HonoMiddleware(bridge()) as never);
    return (request: Request) => Promise.resolve(hono.fetch(request));
  };
  const handlers: Array<[string, () => (request: Request) => Promise<Response>]> = [
    ['createChatHandler', () => createChatHandler({ bridge: bridge() })],
    ['HonoMiddleware', () => app('/v1/chat/completions')],
    ['DenoHandler', () => DenoHandler(bridge())],
  ];
  const post = (stream: boolean) =>
    new Request('http://localhost/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...chat, stream }),
    });

  describe.each(handlers)('%s', (_, create) => {
    it.each([true, false])('answers, and leaves no listener (stream: %s)', async (stream) => {
      provider();
      const request = post(stream);
      const response = await create()(request);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Hi');
      await vi.waitFor(() => expect(listeners(request.signal)).toBe(0));
    });

    it('reports an error of the provider, and leaves no listener', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      provider(400);
      const request = post(false);
      const response = await create()(request);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await response.text()).not.toContain('AbortSignal');
      expect(listeners(request.signal)).toBe(0);
    });
  });

  it('is not needed by any package', () => {
    const files = globSync('packages/*/src/**/*.{ts,tsx}');
    expect(files.length).toBeGreaterThan(100);
    const using = files.filter((file) =>
      /AbortSignal\.any\((?!\))/.test(readFileSync(file, 'utf8'))
    );
    expect(using).toEqual([]);
  });
});
