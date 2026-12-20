/**
 * Regression tests for the record/replay backend review (#277).
 */

import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonicalJson,
  createFileReplayStore,
  createMemoryReplayStore,
  createReplayBackend,
  ReplayMissError,
} from '@johnhenry/aimatey-testing';
import type {
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRDecisionRequest,
  IRStreamChunk,
} from '@johnhenry/aimatey-types';

const META = { requestId: 'r', timestamp: 0 };
const adapterMeta = createReplayBackend().metadata;

function chat(text = 'hi'): IRChatRequest {
  return {
    messages: [{ role: 'user', content: text }],
    parameters: { model: 'm' },
    metadata: META,
  };
}

function reply(text: string): IRChatResponse {
  return {
    message: { role: 'assistant', content: text },
    finishReason: 'stop',
    metadata: META,
  } as IRChatResponse;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (r: IRChatResponse) => String(r.message.content);

describe('canonical form', () => {
  it('keeps array order and does not treat it as key order', async () => {
    const backend = createReplayBackend();
    const h = (messages: string[]) =>
      backend.hashRequest('chat', {
        ...chat(),
        messages: messages.map((c) => ({ role: 'user', content: c })),
      });
    expect(await h(['a', 'b'])).not.toBe(await h(['b', 'a']));
    const score = (criteria: string[]): IRDecisionRequest => ({
      state: 's',
      questions: { q: { type: 'score', instructions: 'i', criteria } },
      metadata: META,
    });
    expect(await backend.hashRequest('decide', score(['low', 'high']))).not.toBe(
      await backend.hashRequest('decide', score(['high', 'low']))
    );
  });

  it('does not lose or merge a "__proto__" key', async () => {
    const backend = createReplayBackend();
    const withProto = (value: unknown) => ({
      ...chat(),
      parameters: { model: 'm', custom: JSON.parse(`{"__proto__": ${JSON.stringify(value)}}`) },
    });
    expect(await backend.hashRequest('chat', withProto({ a: 1 }))).not.toBe(
      await backend.hashRequest('chat', withProto({ a: 2 }))
    );
  });
});

describe('redaction vs. identity', () => {
  it('does not collide decision questions whose names look like secrets', async () => {
    const store = createMemoryReplayStore();
    const ask = (instructions: string): IRDecisionRequest => ({
      state: 'x',
      questions: { password: { type: 'noul', instructions } },
      metadata: META,
    });
    const real: BackendAdapter = {
      metadata: adapterMeta,
      decide: () =>
        Promise.resolve({
          answers: { password: { type: 'noul', value: 0.9, confidence: 1 } },
          model: 'm',
          metadata: META,
        } as never),
    };
    const recorder = createReplayBackend({ mode: 'record', backend: real, store });
    const response = await recorder.decide!(ask('Is it strong?'));
    // the answer is data keyed by the question's name, not a secret
    expect(JSON.stringify(response.answers)).toContain('0.9');
    expect(await recorder.hashRequest('decide', ask('Is it strong?'))).not.toBe(
      await recorder.hashRequest('decide', ask('Is it long?'))
    );
    const replayed = await createReplayBackend({ store }).decide!(ask('Is it strong?'));
    expect(JSON.stringify(replayed.answers)).toContain('0.9');
  });
});

describe('sequences and concurrency', () => {
  it('files concurrent identical calls in call order, not completion order', async () => {
    const store = createMemoryReplayStore();
    let n = 0;
    const slowFirst: BackendAdapter = {
      metadata: adapterMeta,
      execute: async () => {
        const mine = ++n;
        await sleep(mine === 1 ? 40 : 1);
        return reply(`answer ${mine}`);
      },
    };
    const recorder = createReplayBackend({ mode: 'record', backend: slowFirst, store });
    const live = await Promise.all([recorder.execute!(chat()), recorder.execute!(chat())]);
    const replayer = createReplayBackend({ store });
    const replayed = await Promise.all([replayer.execute!(chat()), replayer.execute!(chat())]);
    // each caller gets, on replay, the answer it got while recording
    expect(replayed.map(textOf)).toEqual(live.map(textOf));
  });

  it('auto mode: a failed, unrecorded call does not shift later pairing', async () => {
    const store = createMemoryReplayStore();
    let calls = 0;
    const flaky: BackendAdapter = {
      metadata: adapterMeta,
      execute: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('boom'))
          : Promise.resolve(reply(`ok ${calls}`));
      },
    };
    const auto = createReplayBackend({ mode: 'auto', backend: flaky, store });
    await expect(auto.execute!(chat())).rejects.toThrow('boom');
    expect(textOf(await auto.execute!(chat()))).toBe('ok 2'); // the retry
    expect(textOf(await auto.execute!(chat()))).toBe('ok 3');

    // a second run replays both recorded successes, in order
    const second = createReplayBackend({ mode: 'auto', backend: flaky, store });
    expect(textOf(await second.execute!(chat()))).toBe('ok 2');
    expect(textOf(await second.execute!(chat()))).toBe('ok 3');
    expect(calls).toBe(3);
  });
});

describe('streaming', () => {
  async function recordedStore() {
    const store = createMemoryReplayStore();
    const chunks = ['a', 'b', 'c', 'd'].map(
      (text) => ({ type: 'content', delta: text, sequence: 0 }) as unknown as IRStreamChunk
    );
    const real: BackendAdapter = {
      metadata: adapterMeta,
      // eslint-disable-next-line @typescript-eslint/require-await
      executeStream: async function* () {
        for (const chunk of chunks) {
          yield chunk;
        }
      },
    };
    const recorder = createReplayBackend({ mode: 'record', backend: real, store });
    for await (const chunk of recorder.executeStream!(chat())) void chunk;
    return store;
  }

  it('honours an abort that arrives while waiting between replayed chunks', async () => {
    const store = await recordedStore();
    const replayer = createReplayBackend({ store, streamChunkDelayMs: 5_000 });
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 20);
    const run = async () => {
      for await (const chunk of replayer.executeStream!(chat(), controller.signal)) void chunk;
    };
    await expect(run()).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('file store', () => {
  it("two stores on one path in one process do not lose each other's recordings", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aimatey-replay-review-'));
    try {
      const path = join(dir, 'c.json');
      const a = createFileReplayStore(path);
      const b = createFileReplayStore(path);
      const rec = (n: string) => ({ kind: 'chat' as const, request: n, response: n });
      await Promise.all([a.set('hash-a', [rec('a')]), b.set('hash-b', [rec('b')])]);
      const final = JSON.parse(await readFile(path, 'utf-8')) as { recordings: object };
      expect(Object.keys(final.recordings).sort()).toEqual(['hash-a', 'hash-b']);
      expect(await readdir(dir)).toEqual(['c.json']); // no temp file left behind
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('leaves no temp file behind when a write fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aimatey-replay-review-'));
    try {
      const store = createFileReplayStore(join(dir, 'c.json'));
      // a bigint cannot reach here through canonicalize, but a circular value makes serialization throw
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      await expect(
        store.set('h', [{ kind: 'chat', request: circular as never, response: 1 }])
      ).rejects.toThrow();
      expect(await readdir(dir)).toEqual([]);
      // and the store still works afterwards
      await store.set('h', [{ kind: 'chat', request: 'r', response: 1 }]);
      expect(canonicalJson(JSON.parse(await readFile(join(dir, 'c.json'), 'utf-8')))).toContain(
        '"h"'
      );
      await expect(createReplayBackend({ store }).execute!(chat())).rejects.toBeInstanceOf(
        ReplayMissError
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
