/**
 * LayaBackendAdapter tests
 *
 * `@receptron/laya` is an optional peer dependency (not installed in this
 * workspace, by design -- ~1.7GB of ONNX weights). Vite's own
 * optional-peer-dep handling stubs the specifier to throw before `vi.mock`
 * can intercept it, so the lazy-load-and-invoke path isn't exercised here
 * -- the same reason `native-apple`/`native-node-llamacpp` have no tests
 * for their own optional native bindings either. What's covered instead
 * is the genuinely novel logic: `toIRAnswer`'s three answer-shape
 * corrections (self-reporting `type`, index-keyed `score.probabilities`,
 * real `noul.confidence` -- the mirror image of what
 * `LayaFrontendAdapter`'s tests in decisions.test.ts already verify going
 * the other direction) and the adapter's capability declaration.
 */

import { describe, it, expect, vi } from 'vitest';
import { LayaBackendAdapter, stateToProse, toIRAnswer } from '@johnhenry/aimatey-native-laya';
import { ErrorCode, ProviderError, ValidationError } from '@johnhenry/aimatey-errors';
import type { IRDecisionRequest } from '@johnhenry/aimatey-types';

function makeRequest(): IRDecisionRequest {
  return {
    state: { headline: 'Local sea levels rising faster than predicted' },
    questions: {
      urgency: {
        type: 'score',
        instructions: 'How urgent is this?',
        criteria: ['low', 'medium', 'high'],
      },
    },
    metadata: {
      requestId: 'req-1',
      timestamp: Date.now(),
      provenance: { frontend: 'test' },
    },
  };
}

describe('LayaBackendAdapter', () => {
  it('declares decision capability, not chat', () => {
    const backend = new LayaBackendAdapter();
    expect(backend.metadata.capabilities.decisions).toBe(true);
    expect(backend.metadata.capabilities.streaming).toBe(false);
    expect(typeof (backend as unknown as { execute?: unknown }).execute).toBe('undefined');
    expect(typeof (backend as unknown as { fromIR?: unknown }).fromIR).toBe('undefined');
  });

  it('advertises the three checkpoints as decision models', () => {
    expect(new LayaBackendAdapter().metadata.capabilities.decisionModels).toEqual([
      'english',
      'multilingual',
      'typed-decisions',
    ]);
  });

  it('estimateDecisionCost is always 0 -- local inference has no per-call billing, unlike a hosted API', async () => {
    const backend = new LayaBackendAdapter();
    await expect(backend.estimateDecisionCost(makeRequest())).resolves.toBe(0);
  });

  it('maps a choice answer', () => {
    expect(
      toIRAnswer({
        type: 'choice',
        choice: 'high',
        probabilities: { low: 0.1, medium: 0.2, high: 0.7 },
        confidence: 0.7,
      })
    ).toEqual({
      type: 'choice',
      value: 'high',
      probabilities: { low: 0.1, medium: 0.2, high: 0.7 },
      confidence: 0.7,
    });
  });

  it('maps a score answer, converting index-keyed probabilities to a numeric-order array', () => {
    expect(
      toIRAnswer({
        type: 'score',
        score: 2,
        probabilities: { '2': 0.7, '0': 0.1, '1': 0.2 },
        confidence: 0.7,
      })
    ).toEqual({
      type: 'score',
      value: 2,
      probabilities: [0.1, 0.2, 0.7],
      confidence: 0.7,
    });
  });

  it('maps a noul answer, passing through its real confidence when the wire reports one', () => {
    expect(toIRAnswer({ type: 'noul', noul: 0.83, confidence: 0.66 })).toEqual({
      type: 'noul',
      value: 0.83,
      confidence: 0.66,
    });
  });

  it('derives a noul answer\'s confidence when the wire response omits it -- the real, common case', () => {
    // A live @receptron/laya response's `noul` answer carries no
    // `confidence` field at all (confirmed by actually running it, not
    // assumed) -- this is the shape `toIRAnswer` sees in practice.
    expect(toIRAnswer({ type: 'noul', noul: 0.1923 })).toEqual({
      type: 'noul',
      value: 0.1923,
      confidence: 0.8077,
    });
  });
});

// ============================================================================
// decide() -- driven through a fake Laya session, since @receptron/laya itself
// is not installed in this workspace (see the header comment).
// ============================================================================

const wireResponse = (answers: Record<string, unknown>) => ({
  model: 'laya-rl-agent',
  answers,
  usage: { input_tokens: 12, output_tokens: 0 },
});

function makeBackend(
  systemOne: (state: unknown, questions: unknown) => unknown,
  config: ConstructorParameters<typeof LayaBackendAdapter>[0] = {}
) {
  const backend = new LayaBackendAdapter(config);
  // initialize() is idempotent on a set instance, so this skips the real load.
  (backend as unknown as { instance: unknown }).instance = {
    systemOne: vi.fn(async (state: unknown, questions: unknown) => systemOne(state, questions)),
    close: vi.fn(async () => undefined),
  };
  return backend;
}

describe('LayaBackendAdapter.decide', () => {
  it('maps answers, usage and provenance', async () => {
    const backend = makeBackend(() =>
      wireResponse({
        urgency: {
          type: 'score',
          score: 1.5,
          legend: {},
          probabilities: { '0': 0.1, '1': 0.5, '2': 0.4 },
          confidence: 0.5,
          rl_agent: { act_probability: 0.4 },
        },
      })
    );
    const response = await backend.decide(makeRequest());

    expect(response.answers.urgency).toEqual({
      type: 'score',
      value: 1.5,
      probabilities: [0.1, 0.5, 0.4],
      confidence: 0.5,
    });
    expect(response.model).toBe('laya-rl-agent');
    expect(response.usage).toEqual({ inputTokens: 12 });
    expect(response.metadata.provenance?.backend).toBe('laya-backend');
  });

  it('builds answers from the request questions and throws, naming the question, on a missing one', async () => {
    const backend = makeBackend(() => wireResponse({}));
    const error = await backend.decide(makeRequest()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toMatch(/urgency/);
  });

  it('ignores answers for questions that were not asked', async () => {
    const backend = makeBackend(() =>
      wireResponse({
        urgency: { type: 'noul', noul: 0.2, rl_agent: { act_probability: 0.1 } },
        stray: { type: 'noul', noul: 0.9 },
      })
    );
    const response = await backend.decide({
      ...makeRequest(),
      questions: { urgency: { type: 'noul', instructions: 'Urgent?' } },
    });
    expect(Object.keys(response.answers)).toEqual(['urgency']);
  });

  it('keeps the rl_agent sub-object per question under raw.rl_agent', async () => {
    const backend = makeBackend(() =>
      wireResponse({ urgency: { type: 'noul', noul: 0.2, rl_agent: { act_probability: 0.1 } } })
    );
    const response = await backend.decide({
      ...makeRequest(),
      questions: { urgency: { type: 'noul', instructions: 'Urgent?' } },
    });
    expect(response.raw?.rl_agent).toEqual({ urgency: { act_probability: 0.1 } });
  });

  it('rejects with an AbortError, without loading or running, when already aborted', async () => {
    const backend = new LayaBackendAdapter(); // no instance: a load attempt would throw a different error
    const controller = new AbortController();
    controller.abort();
    await expect(backend.decide(makeRequest(), controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('does not call systemOne when aborted before the run', async () => {
    const backend = makeBackend(() => wireResponse({}));
    const controller = new AbortController();
    controller.abort();
    await backend.decide(makeRequest(), controller.signal).catch(() => undefined);
    const instance = (backend as unknown as { instance: { systemOne: ReturnType<typeof vi.fn> } }).instance;
    expect(instance.systemOne).not.toHaveBeenCalled();
  });

  it('rejects with an AbortError when aborted while the run was in flight', async () => {
    const controller = new AbortController();
    const backend = makeBackend(() => {
      controller.abort();
      return wireResponse({
        urgency: { type: 'score', score: 0, probabilities: { '0': 1 }, confidence: 1 },
      });
    });
    await expect(backend.decide(makeRequest(), controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('warns that task/lang cannot be applied, since systemOne() takes neither', async () => {
    const backend = makeBackend(() =>
      wireResponse({ q: { type: 'noul', noul: 0.5, rl_agent: { act_probability: 0.5 } } })
    );
    const request: IRDecisionRequest = {
      ...makeRequest(),
      questions: { q: { type: 'noul', instructions: 'x' } },
      parameters: { custom: { task: 'customer_service', lang: 'de' } },
    };
    const response = await backend.decide(request);
    const fields = (response.metadata.warnings ?? []).map((w) => w.field);
    expect(fields).toEqual(['parameters.custom.task', 'parameters.custom.lang']);
    expect(response.metadata.warnings?.every((w) => w.category === 'parameter-unsupported')).toBe(true);
  });

  it('warns when parameters.model differs from the checkpoint loaded at construction', async () => {
    const backend = makeBackend(
      () => wireResponse({ q: { type: 'noul', noul: 0.5, rl_agent: { act_probability: 0.5 } } }),
      { subfolder: 'english' }
    );
    const base: IRDecisionRequest = {
      ...makeRequest(),
      questions: { q: { type: 'noul', instructions: 'x' } },
    };

    const mismatched = await backend.decide({ ...base, parameters: { model: 'multilingual' } });
    expect(mismatched.metadata.warnings?.map((w) => w.field)).toEqual(['parameters.model']);

    const matching = await backend.decide({ ...base, parameters: { model: 'english' } });
    expect(matching.metadata.warnings ?? []).toEqual([]);
  });
});

// #284: what @receptron/laya does with a state without saying so
describe('LayaBackendAdapter.decide state warnings (#284)', () => {
  const noulAnswer = () => wireResponse({ urgency: { type: 'noul', noul: 0.5 } });
  const noulQuestions = { urgency: { type: 'noul', instructions: 'Urgent?' } } as const;

  it('warns that a nested-JSON state is read poorly', async () => {
    const backend = makeBackend(noulAnswer);
    const response = await backend.decide({
      ...makeRequest(),
      state: { npc: { role: 'guard', beliefs: [{ claim: 'the gate is shut' }] } },
      questions: noulQuestions,
    });
    expect(response.metadata.warnings).toEqual([
      expect.objectContaining({
        category: 'request-advisory',
        field: 'state',
        source: 'laya-backend',
        message: expect.stringMatching(/nested JSON/),
      }),
    ]);
  });

  it('does not warn for a string state or a flat object of short values', async () => {
    const backend = makeBackend(noulAnswer);
    const prose = await backend.decide({
      ...makeRequest(),
      state: 'The guard says the gate is shut.',
      questions: noulQuestions,
    });
    expect(prose.metadata.warnings).toBeUndefined();
    const flat = await backend.decide({ ...makeRequest(), questions: noulQuestions });
    expect(flat.metadata.warnings).toBeUndefined();
  });

  it('warns, naming the question, when state, instructions and options clearly exceed the shared 512-token budget', async () => {
    const backend = makeBackend(() =>
      wireResponse({
        urgency: { type: 'noul', noul: 0.5 },
        pick: { type: 'choice', choice: 'a', probabilities: { a: 1 }, confidence: 1 },
      })
    );
    const criteria = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`option_${i}`, 'x'.repeat(120)])
    );
    const response = await backend.decide({
      ...makeRequest(),
      state: 'A short state.',
      questions: {
        ...noulQuestions,
        pick: { type: 'choice', instructions: 'Pick one.', criteria },
      },
    });
    const warning = response.metadata.warnings?.find((w) => w.category === 'token-limit-exceeded');
    expect(warning).toMatchObject({ severity: 'warning', source: 'laya-backend' });
    expect(warning?.message).toMatch(/'pick'/);
    expect(warning?.message).not.toMatch(/'urgency'/);
    expect(warning?.message).toMatch(/512-token/);
  });

  it('uses the 1024-token budget of the multilingual checkpoint', async () => {
    const state = 'word '.repeat(600); // 3000 characters: over 512 tokens, under 1024
    const english = await makeBackend(noulAnswer).decide({
      ...makeRequest(),
      state,
      questions: noulQuestions,
    });
    expect(english.metadata.warnings?.map((w) => w.category)).toEqual(['token-limit-exceeded']);
    const multilingual = await makeBackend(noulAnswer, { subfolder: 'multilingual' }).decide({
      ...makeRequest(),
      state,
      questions: noulQuestions,
    });
    expect(multilingual.metadata.warnings).toBeUndefined();
  });
});

// #284: the two opt-in options, and the default they leave alone
describe('LayaBackendAdapter stateFormat / onOverBudget (#284)', () => {
  const answer = () => wireResponse({ urgency: { type: 'noul', noul: 0.5 } });
  const questions = { urgency: { type: 'noul', instructions: 'Urgent?' } } as const;
  const nested = { npc: { role: 'guard', beliefs: [{ claim: 'the gate is shut' }] } };
  const sentState = (backend: LayaBackendAdapter) =>
    (backend as unknown as { instance: { systemOne: ReturnType<typeof vi.fn> } }).instance.systemOne
      .mock.calls[0]?.[0];

  it('by default, and when the defaults are spelled out, sends the same state object and the same warnings', async () => {
    const long = { ...nested, log: 'word '.repeat(600) };
    const request = { ...makeRequest(), state: long, questions };
    const plain = makeBackend(answer);
    const spelled = makeBackend(answer, { stateFormat: 'json', onOverBudget: 'warn' });
    const a = await plain.decide(request);
    const b = await spelled.decide(request);
    expect(sentState(plain)).toBe(long);
    expect(sentState(spelled)).toBe(long);
    expect(b).toEqual(a);
    expect(a.metadata.warnings?.map((w) => [w.category, w.severity])).toEqual([
      ['request-advisory', 'warning'],
      ['token-limit-exceeded', 'warning'],
    ]);
  });

  it("'prose' sends sentences, says so, and drops the nested-JSON advice", async () => {
    const backend = makeBackend(answer, { stateFormat: 'prose' });
    const response = await backend.decide({ ...makeRequest(), state: nested, questions });
    expect(sentState(backend)).toBe('npc role: guard. npc beliefs 1 claim: the gate is shut.');
    expect(response.metadata.warnings).toEqual([
      expect.objectContaining({
        category: 'parameter-normalized',
        severity: 'info',
        field: 'state',
        source: 'laya-backend',
      }),
    ]);
  });

  it("'prose' leaves a string state alone", async () => {
    const backend = makeBackend(answer, { stateFormat: 'prose' });
    const response = await backend.decide({ ...makeRequest(), state: '  as is ', questions });
    expect(sentState(backend)).toBe('  as is ');
    expect(response.metadata.warnings).toBeUndefined();
  });

  it("'reject' refuses an over-budget request without running or loading the model", async () => {
    const backend = makeBackend(answer, { onOverBudget: 'reject' });
    const request = { ...makeRequest(), state: 'word '.repeat(600), questions };
    const error = await backend.decide(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({
      code: ErrorCode.CONTEXT_LENGTH_EXCEEDED,
      isRetryable: false,
      message: expect.stringMatching(/'urgency'.*512-token/),
    });
    expect(sentState(backend)).toBeUndefined();

    // No session at all: a load attempt would fail with a different error.
    await expect(
      new LayaBackendAdapter({ onOverBudget: 'reject' }).decide(request)
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("'reject' lets a request under the budget through, and uses the multilingual budget", async () => {
    const short = makeBackend(answer, { onOverBudget: 'reject' });
    await expect(short.decide({ ...makeRequest(), questions })).resolves.toBeDefined();
    const multilingual = makeBackend(answer, { onOverBudget: 'reject', subfolder: 'multilingual' });
    await expect(
      multilingual.decide({ ...makeRequest(), state: 'word '.repeat(600), questions })
    ).resolves.toBeDefined();
  });

  it("measures the state that is sent: prose, when 'prose' is set", async () => {
    // Over the budget as JSON (keys, quotes, brackets), under it as prose.
    const json = makeBackend(answer, { onOverBudget: 'reject', stateFormat: 'json' });
    const prose = makeBackend(answer, { onOverBudget: 'reject', stateFormat: 'prose' });
    const big = { rows: Array.from({ length: 600 }, () => 'a') };
    expect(JSON.stringify(big).length).toBeGreaterThan(2048);
    expect(stateToProse(big).length).toBeLessThan(2048);
    await expect(json.decide({ ...makeRequest(), state: big, questions })).rejects.toBeInstanceOf(
      ValidationError
    );
    await expect(
      prose.decide({ ...makeRequest(), state: big, questions })
    ).resolves.toBeDefined();
  });
});

describe('stateToProse', () => {
  it('writes one sentence per value, with the path in words', () => {
    expect(
      stateToProse({
        npc: { displayName: 'Mara', homeURL: 'none known', trust_level: 40, armed: false, rank: null },
        goals: ['keep the gate', 'stay awake'],
        beliefs: [{ claim: 'The gate is shut!', confidence: 0.9 }, 'it is late'],
      })
    ).toBe(
      'npc display name: Mara. npc home URL: none known. npc trust level: 40. npc armed: no. npc rank: none. ' +
        'goals: keep the gate; stay awake. ' +
        'beliefs 1 claim: The gate is shut! beliefs 1 confidence: 0.9. beliefs 2: it is late.'
    );
  });

  it('says so for empty values and leaves out what JSON leaves out', () => {
    expect(
      stateToProse({ a: '', b: [], c: {}, d: undefined, e: () => 1, f: [undefined, 1] })
    ).toBe('a: empty. b: none. c: none. f: none; 1.');
    expect(stateToProse({})).toBe('none.');
  });

  it('uses toJSON, as JSON does, and copies text without escaping it', () => {
    expect(
      stateToProse({ at: new Date('2026-12-23T00:00:00Z'), said: 'He said "no".\nThen left' })
    ).toBe('at: 2026-12-23T00:00:00.000Z. said: He said "no".\nThen left.');
  });

  it('writes a shared object twice and rejects one that contains itself', () => {
    const shared = { x: 1 };
    expect(stateToProse({ a: shared, b: shared })).toBe('a x: 1. b x: 1.');
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    expect(() => stateToProse(loop)).toThrow(ValidationError);
  });
});
