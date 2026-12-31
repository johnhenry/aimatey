/**
 * Record/replay backend (aimatey-testing, #271).
 */

import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import {
  REDACTED,
  ReplayMissError,
  ReplayedError,
  canonicalJson,
  createFileReplayStore,
  createMemoryReplayStore,
  createMockDecisionBackend,
  createReplayBackend,
  parseCassette,
  sha256Hex,
} from '@johnhenry/aimatey-testing';
import { PINNED_CHAT_HASH } from './replay-hash.pin.js';
import type {
  BackendAdapter,
  IRChatRequest,
  IRDecisionRequest,
  IRStreamChunk,
} from '@johnhenry/aimatey-types';

const questions: IRDecisionRequest['questions'] = {
  hostile: { type: 'noul', instructions: 'Is the speaker hostile?' },
  action: {
    type: 'choice',
    instructions: 'What does the guard do?',
    criteria: { attack: 'draws a weapon', talk: 'keeps talking' },
  },
  threat: { type: 'score', instructions: 'Threat level', criteria: ['calm', 'tense', 'dangerous'] },
};

const decisionAnswers = {
  hostile: { type: 'noul', value: 0.83, confidence: 0.7 },
  action: { type: 'choice', value: 'talk', probabilities: { attack: 0.25, talk: 0.75 } },
  threat: { type: 'score', value: 1, probabilities: [0.2, 0.6, 0.2] },
} as const;

function chatRequest(text = 'Open the gate.', id = 'req-1', timestamp = 1): IRChatRequest {
  return {
    messages: [
      { role: 'system', content: 'You are a gate guard.' },
      { role: 'user', content: [{ type: 'text', text }] },
    ],
    parameters: { model: 'mock-model', temperature: 0 },
    metadata: { requestId: id, timestamp, provenance: { frontend: 'test' } },
  };
}

function decisionRequest(state: unknown = 'Let me in or else', id = 'd-1'): IRDecisionRequest {
  return { state, questions, metadata: { requestId: id, timestamp: 5 } };
}

/** A mock whose answer depends on how often it was asked, plus spies on every entry point. */
function countingMock() {
  let n = 0;
  const mock = new MockBackendAdapter({
    simulateStreaming: true,
    streamChunkDelay: 0,
    decisionAnswers,
    responseGenerator: (request) => {
      n += 1;
      const last = request.messages[request.messages.length - 1]!;
      const text = typeof last.content === 'string' ? last.content : JSON.stringify(last.content);
      return `answer ${n} to ${text}`;
    },
  });
  const spies = {
    execute: vi.spyOn(mock, 'execute'),
    executeStream: vi.spyOn(mock, 'executeStream'),
    decide: vi.spyOn(mock, 'decide'),
  };
  return { mock, spies };
}

async function collect(stream: AsyncIterable<IRStreamChunk>): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

/** A scripted run: chat, a repeated chat, a stream and a decision. */
async function run(backend: BackendAdapter): Promise<string> {
  const out: unknown[] = [];
  out.push(await backend.execute!(chatRequest('Open the gate.', crypto.randomUUID(), Date.now())));
  out.push(await backend.execute!(chatRequest('Open the gate.', crypto.randomUUID(), Date.now())));
  out.push(
    await collect(backend.executeStream!(chatRequest('Tell me a story.', crypto.randomUUID())))
  );
  out.push(await backend.decide!(decisionRequest('Let me in or else', crypto.randomUUID())));
  return JSON.stringify(out);
}

describe('createReplayBackend', () => {
  it('replays a recorded chat + stream + decide run byte-identically without calling the backend', async () => {
    const store = createMemoryReplayStore();
    const { mock, spies } = countingMock();

    const recorder = createReplayBackend({ mode: 'record', backend: mock, store });
    const recorded = await run(recorder);
    expect(spies.execute).toHaveBeenCalledTimes(2);
    expect(spies.executeStream).toHaveBeenCalledTimes(1);
    expect(spies.decide).toHaveBeenCalledTimes(1);
    expect(recorder.stats).toEqual({ replayed: 0, recorded: 4, misses: 0 });
    // the two identical chats got different answers, in order
    expect(recorded).toContain('answer 1 to');
    expect(recorded).toContain('answer 2 to');
    for (const spy of Object.values(spies)) {
      spy.mockClear();
    }

    // replay with the wrapped backend present...
    const replayer = createReplayBackend({ mode: 'replay', backend: mock, store });
    expect(await run(replayer)).toBe(recorded);
    expect(replayer.stats).toEqual({ replayed: 4, recorded: 0, misses: 0 });

    // ...and with none at all, from the serialized cassette
    const offline = createReplayBackend({ store: createMemoryReplayStore(store.serialize()) });
    expect(await run(offline)).toBe(recorded);

    expect(spies.execute).not.toHaveBeenCalled();
    expect(spies.executeStream).not.toHaveBeenCalled();
    expect(spies.decide).not.toHaveBeenCalled();
  });

  it('replays choice, score and noul answers exactly', async () => {
    const store = createMemoryReplayStore();
    const mock = createMockDecisionBackend({ answers: decisionAnswers });
    const live = await createReplayBackend({ mode: 'record', backend: mock, store }).decide!(
      decisionRequest()
    );
    const replayed = await createReplayBackend({ store }).decide!(
      decisionRequest('Let me in or else', 'x')
    );
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(live));
    expect(replayed.answers).toEqual(decisionAnswers);
    expect(mock.calls).toHaveLength(1);
  });

  it('works under a Bridge: chat, chatStream and decide replay with a backend that would throw', async () => {
    const store = createMemoryReplayStore();
    const { mock } = countingMock();
    const openaiRequest = {
      model: 'mock-model',
      messages: [{ role: 'user' as const, content: 'Who goes there?' }],
    };

    const script = async (backend: BackendAdapter) => {
      const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
      const chat = (await bridge.chat(openaiRequest)) as { choices: unknown };
      const chunks: unknown[] = [];
      for await (const chunk of bridge.chatStream({ ...openaiRequest, stream: true })) {
        chunks.push((chunk as { choices: unknown }).choices);
      }
      const decision = await bridge.decide('Let me in or else', questions);
      return JSON.stringify({ chat: chat.choices, chunks, answers: decision.answers });
    };

    const recorded = await script(createReplayBackend({ mode: 'record', backend: mock, store }));
    const dead: BackendAdapter = {
      metadata: mock.metadata,
      execute: () => Promise.reject(new Error('backend was called')),
      // eslint-disable-next-line require-yield
      executeStream: async function* () {
        throw new Error('backend was called');
      },
      decide: () => Promise.reject(new Error('backend was called')),
    };
    expect(await script(createReplayBackend({ mode: 'replay', backend: dead, store }))).toBe(
      recorded
    );
  });

  it('fails loudly on a miss, naming the hash and summarizing the request', async () => {
    const backend = createReplayBackend({ mode: 'replay' });
    const request = chatRequest('Never recorded');
    const hash = await backend.hashRequest('chat', request);

    const error = await backend.execute!(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReplayMissError);
    const miss = error as ReplayMissError;
    expect(miss.code).toBe('REPLAY_MISS');
    expect(miss.hash).toBe(hash);
    expect(miss.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(miss.message).toContain(hash);
    expect(miss.message).toContain('chat model=mock-model messages=2 last=user:"Never recorded"');
    expect(miss.recorded).toBe(0);
    expect(backend.stats.misses).toBe(1);

    await expect(collect(backend.executeStream!(request))).rejects.toBeInstanceOf(ReplayMissError);
    const decideMiss = (await backend.decide!(decisionRequest()).catch(
      (e: unknown) => e
    )) as ReplayMissError;
    expect(decideMiss).toBeInstanceOf(ReplayMissError);
    expect(decideMiss.message).toContain('questions=[action:choice, hostile:noul, threat:score]');
    expect(decideMiss.message).toContain('state="Let me in or else"');
  });

  it('misses when a sequence runs out, unless onExhausted is "last"', async () => {
    const store = createMemoryReplayStore();
    const { mock } = countingMock();
    const recorder = createReplayBackend({ mode: 'record', backend: mock, store });
    await recorder.execute!(chatRequest());
    await recorder.execute!(chatRequest());

    const strict = createReplayBackend({ store });
    await strict.execute!(chatRequest());
    await strict.execute!(chatRequest());
    const miss = (await strict.execute!(chatRequest()).catch((e: unknown) => e)) as ReplayMissError;
    expect(miss).toBeInstanceOf(ReplayMissError);
    expect(miss.index).toBe(2);
    expect(miss.recorded).toBe(2);
    expect(miss.message).toContain('call #3');

    strict.reset();
    expect(JSON.stringify(await strict.execute!(chatRequest()))).toContain('answer 1 to');

    const lenient = createReplayBackend({ store, onExhausted: 'last' });
    const texts: string[] = [];
    for (let i = 0; i < 4; i++) {
      texts.push(JSON.stringify((await lenient.execute!(chatRequest())).message.content));
    }
    expect(texts.map((t) => /answer (\d)/.exec(t)![1])).toEqual(['1', '2', '2', '2']);
  });

  it('keeps identical concurrent calls in call order', async () => {
    const store = createMemoryReplayStore();
    const { mock } = countingMock();
    const recorder = createReplayBackend({ mode: 'record', backend: mock, store });
    for (let i = 0; i < 5; i++) {
      await recorder.execute!(chatRequest());
    }
    const replayer = createReplayBackend({ store });
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => replayer.execute!(chatRequest()))
    );
    expect(responses.map((r) => /answer (\d)/.exec(JSON.stringify(r.message.content))![1])).toEqual(
      ['1', '2', '3', '4', '5']
    );
  });

  it('re-recording replaces a sequence; auto appends only what is missing', async () => {
    const store = createMemoryReplayStore();
    const { mock, spies } = countingMock();
    const first = createReplayBackend({ mode: 'record', backend: mock, store });
    await first.execute!(chatRequest());
    await first.execute!(chatRequest());
    const hash = await first.hashRequest('chat', chatRequest());
    expect(await store.get(hash)).toHaveLength(2);

    const again = createReplayBackend({ mode: 'record', backend: mock, store });
    await again.execute!(chatRequest());
    expect(await store.get(hash)).toHaveLength(1);
    expect(JSON.stringify(await store.get(hash))).toContain('answer 3 to');

    spies.execute.mockClear();
    const auto = createReplayBackend({ mode: 'auto', backend: mock, store });
    expect(JSON.stringify(await auto.execute!(chatRequest()))).toContain('answer 3 to'); // hit
    expect(spies.execute).not.toHaveBeenCalled();
    expect(JSON.stringify(await auto.execute!(chatRequest()))).toContain('answer 4 to'); // miss -> record
    expect(spies.execute).toHaveBeenCalledTimes(1);
    expect(await store.get(hash)).toHaveLength(2);
    expect(auto.stats).toEqual({ replayed: 1, recorded: 1, misses: 0 });
  });

  it('record and auto need a backend', () => {
    expect(() => createReplayBackend({ mode: 'record' })).toThrow(/needs a backend/);
    expect(() => createReplayBackend({ mode: 'auto' })).toThrow(/needs a backend/);
  });

  it('mirrors the wrapped backend: a decision-only backend stays decision-only', () => {
    const backend = createReplayBackend({
      mode: 'record',
      backend: createMockDecisionBackend({ answers: decisionAnswers }),
    });
    expect(backend.execute).toBeUndefined();
    expect(backend.executeStream).toBeUndefined();
    expect(backend.decide).toBeTypeOf('function');
    expect(backend.metadata.name).toBe('mock-decision');

    const bare = createReplayBackend();
    expect(bare.metadata.capabilities.decisions).toBe(true);
    expect(bare.execute && bare.executeStream && bare.decide && bare.embed).toBeTruthy();
  });

  it('passes embedSource() of the wrapped backend on (#649)', async () => {
    const inner: BackendAdapter = Object.assign(new MockBackendAdapter(), {
      embedSource: () => 'mine',
    });
    const backend = createReplayBackend({ mode: 'record', backend: inner });
    const metadata = { requestId: 'r', timestamp: 0, provenance: {} };
    expect(await backend.embedSource?.({ input: 'a', metadata })).toBe('mine');
  });

  describe('errors', () => {
    const failing = (): BackendAdapter => ({
      metadata: new MockBackendAdapter().metadata,
      execute: () =>
        Promise.reject(
          Object.assign(new TypeError('rate limited'), {
            code: 'RATE_LIMIT',
            status: 429,
            isRetryable: true,
          })
        ),
      executeStream: async function* () {
        yield {
          type: 'start',
          sequence: 0,
          metadata: { requestId: 'r', timestamp: 0 },
        } as IRStreamChunk;
        yield { type: 'content', sequence: 1, delta: 'par' } as IRStreamChunk;
        throw new Error('connection reset');
      },
    });

    it('passes errors through unrecorded by default', async () => {
      const store = createMemoryReplayStore();
      const backend = createReplayBackend({ mode: 'record', backend: failing(), store });
      await expect(backend.execute!(chatRequest())).rejects.toThrow('rate limited');
      expect(store.size).toBe(0);
    });

    it('records and replays thrown errors when asked, including mid-stream', async () => {
      const store = createMemoryReplayStore();
      const recorder = createReplayBackend({
        mode: 'record',
        backend: failing(),
        store,
        recordErrors: true,
      });
      await expect(recorder.execute!(chatRequest())).rejects.toThrow('rate limited');
      await expect(collect(recorder.executeStream!(chatRequest()))).rejects.toThrow(
        'connection reset'
      );

      const replayer = createReplayBackend({ store });
      const error = (await replayer.execute!(chatRequest()).catch(
        (e: unknown) => e
      )) as ReplayedError;
      expect(error).toBeInstanceOf(ReplayedError);
      expect(error.name).toBe('TypeError');
      expect(error.message).toBe('rate limited');
      expect(error.code).toBe('RATE_LIMIT');
      expect(error).toMatchObject({ status: 429, isRetryable: true });

      const seen: IRStreamChunk[] = [];
      const streamError = await (async () => {
        for await (const chunk of replayer.executeStream!(chatRequest())) {
          seen.push(chunk);
        }
      })().catch((e: unknown) => e);
      expect(seen.map((c) => c.type)).toEqual(['start', 'content']);
      expect((streamError as Error).message).toBe('connection reset');

      const custom = createReplayBackend({
        store,
        reviveError: (recorded) => new RangeError(`revived: ${recorded.message}`),
      });
      await expect(custom.execute!(chatRequest())).rejects.toBeInstanceOf(RangeError);
    });

    it('never records an abort, and honours the signal on replay', async () => {
      const store = createMemoryReplayStore();
      const controller = new AbortController();
      const aborting: BackendAdapter = {
        metadata: new MockBackendAdapter().metadata,
        execute: () => {
          controller.abort();
          return Promise.reject(controller.signal.reason);
        },
      };
      const recorder = createReplayBackend({
        mode: 'record',
        backend: aborting,
        store,
        recordErrors: true,
      });
      await expect(recorder.execute!(chatRequest(), controller.signal)).rejects.toThrow();
      expect(store.size).toBe(0);

      const replayer = createReplayBackend({ store });
      await expect(replayer.execute!(chatRequest(), controller.signal)).rejects.toThrow();
      expect(replayer.stats.misses).toBe(0);
    });
  });

  it('keeps the chunks a consumer saw when it stops reading early', async () => {
    const store = createMemoryReplayStore();
    const { mock } = countingMock();
    const recorder = createReplayBackend({ mode: 'record', backend: mock, store });
    const seen: IRStreamChunk[] = [];
    for await (const chunk of recorder.executeStream!(chatRequest('one two three four'))) {
      seen.push(chunk);
      if (seen.length === 2) {
        break;
      }
    }
    const replayed = await collect(
      createReplayBackend({ store }).executeStream!(chatRequest('one two three four'))
    );
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(seen));
  });
});

describe('replay request hashing', () => {
  it('is pinned: the canonical form and SHA-256 of a known request never change', async () => {
    const backend = createReplayBackend();
    const request = chatRequest('Open the gate.', 'ignored', 123);
    const canonical =
      '{"kind":"chat","request":{"messages":[{"content":"You are a gate guard.","role":"system"},' +
      '{"content":[{"text":"Open the gate.","type":"text"}],"role":"user"}],' +
      '"parameters":{"model":"mock-model","temperature":0}}}';
    const expected = createHash('sha256').update(canonical, 'utf8').digest('hex');
    expect(await backend.hashRequest('chat', request)).toBe(expected);
    expect(expected).toBe(PINNED_CHAT_HASH);
  });

  it('ignores key order, undefined fields and volatile metadata', async () => {
    const backend = createReplayBackend();
    const a = await backend.hashRequest('chat', chatRequest('hi', 'a', 1));
    const shuffled = {
      stream: true,
      metadata: {
        timestamp: 999,
        warnings: [],
        principal: 'user-7',
        requestId: 'zzz',
        providerResponseId: 'p',
      },
      tools: undefined,
      parameters: { temperature: 0, topP: undefined, model: 'mock-model' },
      messages: [
        { content: 'You are a gate guard.', role: 'system' },
        { content: [{ text: 'hi', type: 'text' }], role: 'user' },
      ],
    };
    expect(await backend.hashRequest('chat', shuffled)).toBe(a);
  });

  it('separates kinds and any real change to the request', async () => {
    const backend = createReplayBackend();
    const base = await backend.hashRequest('chat', chatRequest('hi'));
    expect(await backend.hashRequest('stream', chatRequest('hi'))).not.toBe(base);
    expect(await backend.hashRequest('chat', chatRequest('hi!'))).not.toBe(base);
    expect(
      await backend.hashRequest('chat', {
        ...chatRequest('hi'),
        parameters: { model: 'mock-model', temperature: 1 },
      })
    ).not.toBe(base);
    expect(
      await backend.hashRequest('chat', {
        ...chatRequest('hi'),
        metadata: { requestId: 'r', timestamp: 0, custom: { scenario: 'night' } },
      })
    ).not.toBe(base);
    const d = await backend.hashRequest('decide', decisionRequest({ a: 1, b: [1, 2] }));
    expect(await backend.hashRequest('decide', decisionRequest({ b: [1, 2], a: 1 }, 'other'))).toBe(
      d
    );
    expect(await backend.hashRequest('decide', decisionRequest({ b: [2, 1], a: 1 }))).not.toBe(d);
  });

  it('lets a normalize hook decide what identifies a request', async () => {
    const backend = createReplayBackend({
      normalize: (request, { defaultNormalize }) => {
        const { parameters: _parameters, ...rest } = defaultNormalize(request) as Record<
          string,
          unknown
        >;
        return rest;
      },
    });
    const cold = await backend.hashRequest('chat', chatRequest('hi'));
    const hot = await backend.hashRequest('chat', {
      ...chatRequest('hi'),
      parameters: { model: 'other', temperature: 2 },
    });
    expect(hot).toBe(cold);
  });

  it('canonicalizes non-JSON values deterministically', async () => {
    expect(
      canonicalJson({
        b: -0,
        a: NaN,
        d: new Date(0),
        c: 10n,
        e: new Uint8Array([1, 2, 3]),
        f: undefined,
      })
    ).toBe(
      '{"a":null,"b":0,"c":{"$bigint":"10"},"d":"1970-01-01T00:00:00.000Z","e":{"$base64":"AQID"}}'
    );
    expect(canonicalJson({ signal: new AbortController().signal, fn: () => 1, ok: 1 })).toBe(
      '{"ok":1}'
    );
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => canonicalJson(loop)).toThrow(/circular/);
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(await sha256Hex('héllo ✓')).toBe(
      createHash('sha256').update('héllo ✓', 'utf8').digest('hex')
    );
  });

  it('the browser-safe entry imports no Node built-in and no Vitest', () => {
    const dir = join(__dirname, '..', '..', 'packages', 'aimatey-testing', 'src', 'replay');
    for (const file of ['index.ts', 'canonical.ts', 'store.ts', 'backend.ts']) {
      const source = readFileSync(join(dir, file), 'utf-8');
      const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!);
      for (const specifier of imports) {
        expect(
          specifier.startsWith('./') || specifier === '@johnhenry/aimatey-types',
          `${file} imports ${specifier}`
        ).toBe(true);
        expect(specifier).not.toBe('./file-store.js');
      }
    }
  });
});

describe('replay secrets', () => {
  const secretRequest = (key: string): IRChatRequest => ({
    ...chatRequest('hi'),
    parameters: {
      model: 'mock-model',
      custom: { apiKey: key, headers: { Authorization: `Bearer ${key}`, 'X-Api-Key': key } },
    },
    metadata: {
      requestId: 'r',
      timestamp: 0,
      principal: 'someone@example.com',
      custom: { api_key: key, trace: 'keep-me', internalRef: key },
    },
  });

  it('never writes auth headers, api keys or the principal, and does not key on them', async () => {
    const store = createMemoryReplayStore();
    const leaky: BackendAdapter = {
      metadata: new MockBackendAdapter().metadata,
      execute: (request) =>
        Promise.resolve({
          message: { role: 'assistant', content: 'ok' },
          finishReason: 'stop',
          metadata: {
            ...request.metadata,
            custom: { ...request.metadata.custom, 'set-cookie': 'session=SECRET-1' },
          },
        }),
    };
    const recorder = createReplayBackend({
      mode: 'record',
      backend: leaky,
      store,
      secretKeys: ['internalRef'],
    });
    const response = await recorder.execute!(secretRequest('SECRET-1'));
    expect(JSON.stringify(response)).not.toContain('SECRET-1');

    const text = store.serialize();
    expect(text).not.toContain('SECRET-1');
    expect(text).toContain(REDACTED);
    expect(text).toContain('keep-me');
    // the request snapshot drops the principal entirely (the response is the backend's own business)
    const [recording] = Object.values(parseCassette(text).recordings)[0]!;
    expect(JSON.stringify(recording!.request)).not.toContain('someone@example.com');

    // a different key is the same request
    expect(await recorder.hashRequest('chat', secretRequest('SECRET-2'))).toBe(
      await recorder.hashRequest('chat', secretRequest('SECRET-1'))
    );
    const replayed = await createReplayBackend({ store, secretKeys: ['internalRef'] }).execute!(
      secretRequest('SECRET-2')
    );
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(response));
  });

  it('a redact hook has the last word on every stored part', async () => {
    const store = createMemoryReplayStore();
    const { mock } = countingMock();
    const parts: string[] = [];
    const recorder = createReplayBackend({
      mode: 'record',
      backend: mock,
      store,
      redact: (value, { part }) => {
        parts.push(part);
        return JSON.parse(
          JSON.stringify(value).replaceAll('Open the gate', '<scrubbed>')
        ) as typeof value;
      },
    });
    await recorder.execute!(chatRequest());
    await collect(recorder.executeStream!(chatRequest()));
    expect(new Set(parts)).toEqual(new Set(['request', 'response', 'chunk']));
    expect(store.serialize()).not.toContain('Open the gate');
    expect(store.serialize()).toContain('<scrubbed>');
  });
});

describe('createFileReplayStore', () => {
  it('writes one deterministic, sorted cassette and replays from it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aimatey-replay-'));
    try {
      const pathA = join(dir, 'nested', 'a.json');
      const pathB = join(dir, 'b.json');
      const { mock: mockA } = countingMock();
      const recorded = await run(
        createReplayBackend({ mode: 'record', backend: mockA, store: createFileReplayStore(pathA) })
      );

      // same calls, recorded in a different order, into another file
      const { mock: mockB } = countingMock();
      const other = createReplayBackend({
        mode: 'record',
        backend: mockB,
        store: createFileReplayStore(pathB),
      });
      await other.decide!(decisionRequest());
      await collect(other.executeStream!(chatRequest('Tell me a story.')));
      // (stream first changes the counting mock's numbering, so only compare structure below)
      await other.execute!(chatRequest());
      await other.execute!(chatRequest());

      const textA = await readFile(pathA, 'utf-8');
      const textB = await readFile(pathB, 'utf-8');
      expect(textA.endsWith('}\n')).toBe(true);
      expect(textA).toBe(`${canonicalJson(JSON.parse(textA), 2)}\n`);
      const cassetteA = parseCassette(textA);
      expect(cassetteA).toMatchObject({ format: 'aimatey-replay', version: 1 });
      const hashes = Object.keys(cassetteA.recordings);
      expect(hashes).toEqual([...hashes].sort());
      expect(hashes).toHaveLength(3);
      expect(Object.keys(parseCassette(textB).recordings)).toEqual(hashes);
      // every stored request hashes to its key
      for (const [hash, sequence] of Object.entries(cassetteA.recordings)) {
        for (const recording of sequence) {
          expect(
            await sha256Hex(canonicalJson({ kind: recording.kind, request: recording.request }))
          ).toBe(hash);
        }
      }

      // a fresh store on the same file replays the run; so does the file loaded into memory
      expect(await run(createReplayBackend({ store: createFileReplayStore(pathA) }))).toBe(
        recorded
      );
      expect(await run(createReplayBackend({ store: createMemoryReplayStore(textA) }))).toBe(
        recorded
      );
      // replaying wrote nothing
      expect(await readFile(pathA, 'utf-8')).toBe(textA);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('treats a missing file as empty and rejects a file that is not a cassette', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aimatey-replay-'));
    try {
      const empty = createReplayBackend({
        store: createFileReplayStore(join(dir, 'missing.json')),
      });
      await expect(empty.execute!(chatRequest())).rejects.toBeInstanceOf(ReplayMissError);
      expect(() =>
        parseCassette('{"format":"something-else","version":1,"recordings":{}}')
      ).toThrow(/not a replay cassette/);
      expect(() => parseCassette({ format: 'aimatey-replay', version: 2, recordings: {} })).toThrow(
        /unsupported cassette version/
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
