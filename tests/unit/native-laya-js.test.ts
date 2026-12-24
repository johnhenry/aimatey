/**
 * LayaJsBackendAdapter tests (#268)
 *
 * `@johnhenry/laya` is an optional peer dependency and is not installed in
 * this workspace, so every test injects the runtime: a fake `predictor`
 * (what a laya-js `LayaAgent` or `Router` looks like to the adapter) or a
 * fake `load`. The fake's answers have laya-js's real shape
 * (`@johnhenry/laya-core` `formatResults`): one flat `Answer` with
 * `type`, `confidence`, `action.act_probability` and the fields its type
 * uses, `score.probabilities` keyed by stringified index, a `legend` on
 * score answers, and `usage.output_tokens: 0`.
 *
 * There is no shared decision-backend contract suite in this repo yet, so
 * the "decision backend contract" block below states the contract the
 * existing decision backends are held to in their own tests (answers keyed
 * and typed like the questions, provenance, warnings instead of silent
 * drops, typed errors, abort, JSON-serializable responses) and runs it
 * through `Bridge.decide`, `Bridge.decideBatch` and `Router.decide`.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  LayaJsBackendAdapter,
  layaJsAnswerToIR,
  toLayaJsQuestions,
  type LayaJsAnswer,
  type LayaJsPredictor,
  type LayaJsPredictResult,
  type LayaJsQuestion,
} from '@johnhenry/aimatey-native-laya/js';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { LayaFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { AdapterError, ErrorCode, ProviderError, ValidationError } from '@johnhenry/aimatey-errors';
import type { IRDecisionQuestion, IRDecisionRequest } from '@johnhenry/aimatey-types';

// ============================================================================
// A fake laya-js agent
// ============================================================================

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** laya-js's choice/score confidence: `1 - H(p)/ln(k)`. */
function entropyConfidence(p: number[]): number {
  if (p.length < 2) {
    return 1;
  }
  const h = -p.reduce((sum, v) => sum + (v > 0 ? v * Math.log(v) : 0), 0);
  return round4(1 - h / Math.log(p.length));
}

/**
 * Answers the way laya-js's `formatResults` does, from a fixed
 * distribution per question: the first option/level gets 0.7 and the rest
 * share 0.3; a noul answers 0.8123.
 */
function fakeAnswer(question: LayaJsQuestion): LayaJsAnswer {
  const action = { act_probability: 0.4321 };
  if (question.type === 'noul') {
    return { type: 'noul', confidence: 0.8123, action, noul: 0.8123 };
  }
  const labels =
    question.type === 'choice' ? Object.keys(question.criteria) : question.criteria.map(String);
  const k = labels.length;
  const p = labels.map((_, i) => (k === 1 ? 1 : i === 0 ? 0.7 : round4(0.3 / (k - 1))));
  if (question.type === 'choice') {
    return {
      type: 'choice',
      confidence: entropyConfidence(p),
      action,
      choice: labels[0]!,
      probabilities: Object.fromEntries(labels.map((label, i) => [label, p[i]!])),
    };
  }
  return {
    type: 'score',
    confidence: entropyConfidence(p),
    action,
    score: round4(p.reduce((sum, v, i) => sum + i * v, 0)),
    legend: Object.fromEntries(labels.map((label, i) => [String(i), label])),
    probabilities: Object.fromEntries(p.map((v, i) => [String(i), v])),
  };
}

function fakeAgent(
  answer: (question: LayaJsQuestion, name: string) => LayaJsAnswer | undefined = fakeAnswer
) {
  const predict = vi.fn(
    async (
      _state: unknown,
      questions: Record<string, LayaJsQuestion>,
      _options?: unknown
    ): Promise<LayaJsPredictResult> => {
      const answers: Record<string, LayaJsAnswer> = {};
      for (const [name, question] of Object.entries(questions)) {
        const a = answer(question, name);
        if (a) {
          answers[name] = a;
        }
      }
      return {
        model: 'laya-rl-agent',
        answers,
        usage: { input_tokens: 57, output_tokens: 0 },
      };
    }
  );
  const dispose = vi.fn();
  return { predict, dispose } satisfies LayaJsPredictor;
}

const questions: Record<string, IRDecisionQuestion> = {
  department: {
    type: 'choice',
    instructions: 'Who should handle this?',
    criteria: { billing: 'invoices, refunds', technical: 'bugs, outages', sales: 'new business' },
  },
  urgency: {
    type: 'score',
    instructions: 'How urgent is this?',
    criteria: ['low', 'medium', 'high'],
  },
  refund: {
    type: 'noul',
    instructions: 'Does the user ask for a refund?',
    criteria: { true: 'asks for money back', false: 'does not' },
  },
  angry: { type: 'noul', instructions: 'Is the user angry?' },
};

function makeRequest(overrides: Partial<IRDecisionRequest> = {}): IRDecisionRequest {
  return {
    state: { subject: 'Duplicate charge', body: 'I was billed twice. Please refund me.' },
    questions,
    metadata: { requestId: 'req-1', timestamp: 1, provenance: { frontend: 'test' } },
    ...overrides,
  };
}

// ============================================================================
// Construction and capabilities
// ============================================================================

describe('LayaJsBackendAdapter', () => {
  it('declares decision capability, not chat', () => {
    const backend = new LayaJsBackendAdapter({ predictor: fakeAgent() });
    const { capabilities } = backend.metadata;
    expect(backend.metadata.name).toBe('laya-js-backend');
    expect(capabilities.decisions).toBe(true);
    expect(capabilities.decisionTypes).toEqual(['choice', 'score', 'noul']);
    expect(capabilities.decisionImages).toBe(false);
    expect(capabilities.decisionLimits).toEqual({
      maxChoiceOptions: 20,
      maxScoreLevels: 10,
      maxStateTokens: 512,
      maxImages: 0,
      maxConcurrency: 1,
    });
    expect(capabilities.streaming).toBe(false);
    expect((backend as unknown as { execute?: unknown }).execute).toBeUndefined();
    expect((backend as unknown as { fromIR?: unknown }).fromIR).toBeUndefined();
  });

  it('advertises only the checkpoint it serves, or all three behind a Router', () => {
    const caps = (config: ConstructorParameters<typeof LayaJsBackendAdapter>[0]) =>
      new LayaJsBackendAdapter(config).metadata.capabilities.decisionModels;
    expect(caps({ model: 'aac6fef/laya-mlx' })).toEqual(['aac6fef/laya-mlx']);
    expect(caps({ model: 'aac6fef/laya-mlx', checkpoint: 'english' })).toEqual(['english']);
    expect(caps({ predictor: fakeAgent() })).toBeUndefined();
    expect(caps({ predictor: fakeAgent(), routed: true })).toEqual([
      'english',
      'multilingual',
      'typed-decisions',
    ]);
  });

  it('rejects a config with neither a model nor a predictor', () => {
    const construct = () => new LayaJsBackendAdapter({} as never);
    expect(construct).toThrow(AdapterError);
    expect(construct).toThrow(/model.*predictor/s);
  });

  it('estimateDecisionCost is 0: local inference has no per-call billing', async () => {
    const backend = new LayaJsBackendAdapter({ predictor: fakeAgent() });
    await expect(backend.estimateDecisionCost(makeRequest())).resolves.toBe(0);
  });
});

// ============================================================================
// Question mapping
// ============================================================================

describe('toLayaJsQuestions', () => {
  it('passes choice, score and noul through in laya-js shape', () => {
    expect(toLayaJsQuestions(questions)).toEqual({
      department: {
        type: 'choice',
        instructions: 'Who should handle this?',
        criteria: {
          billing: 'invoices, refunds',
          technical: 'bugs, outages',
          sales: 'new business',
        },
      },
      urgency: {
        type: 'score',
        instructions: 'How urgent is this?',
        criteria: ['low', 'medium', 'high'],
      },
      refund: {
        type: 'noul',
        instructions: 'Does the user ask for a refund?',
        criteria: { true: 'asks for money back', false: 'does not' },
      },
      angry: { type: 'noul', instructions: 'Is the user angry?' },
    });
  });

  it('omits the criteria key of a noul question that has none', () => {
    const out = toLayaJsQuestions({ q: { type: 'noul', instructions: 'x' } });
    expect(Object.hasOwn(out.q!, 'criteria')).toBe(false);
  });

  it('keeps choice options in the order the request gave them', () => {
    const out = toLayaJsQuestions({
      q: { type: 'choice', instructions: 'x', criteria: { zebra: 'z', apple: 'a', mango: 'm' } },
    });
    expect(Object.keys((out.q as { criteria: object }).criteria)).toEqual([
      'zebra',
      'apple',
      'mango',
    ]);
  });

  it('copies, so laya-js never holds the (readonly) request objects', () => {
    const out = toLayaJsQuestions(questions);
    expect((out.urgency as { criteria: unknown }).criteria).not.toBe(questions.urgency!.criteria);
    expect((out.department as { criteria: unknown }).criteria).not.toBe(
      questions.department!.criteria
    );
  });

  it('rejects a question type laya-js does not have', () => {
    const bad = { q: { type: 'rank', instructions: 'x', criteria: ['a'] } } as never;
    expect(() => toLayaJsQuestions(bad)).toThrow(ValidationError);
    expect(() => toLayaJsQuestions(bad)).toThrow(/rank/);
  });
});

// ============================================================================
// Answer mapping
// ============================================================================

describe('layaJsAnswerToIR', () => {
  const action = { act_probability: 0.5 };

  it('maps a choice answer', () => {
    expect(
      layaJsAnswerToIR(
        {
          type: 'choice',
          confidence: 0.4218,
          action,
          choice: 'billing',
          probabilities: { billing: 0.8112, technical: 0.1203, sales: 0.0685 },
        },
        questions.department!
      )
    ).toEqual({
      type: 'choice',
      value: 'billing',
      probabilities: { billing: 0.8112, technical: 0.1203, sales: 0.0685 },
      confidence: 0.4218,
    });
  });

  it('maps a score answer: fractional value, index-keyed probabilities to an array in level order', () => {
    expect(
      layaJsAnswerToIR(
        {
          type: 'score',
          confidence: 0.2712,
          action,
          score: 1.6,
          legend: { '0': 'low', '1': 'medium', '2': 'high' },
          probabilities: { '2': 0.7, '0': 0.1, '1': 0.2 },
        },
        questions.urgency!
      )
    ).toEqual({ type: 'score', value: 1.6, probabilities: [0.1, 0.2, 0.7], confidence: 0.2712 });
  });

  it('maps a noul answer, passing through the confidence laya-js reports', () => {
    expect(
      layaJsAnswerToIR({ type: 'noul', confidence: 0.8077, action, noul: 0.1923 }, questions.angry!)
    ).toEqual({ type: 'noul', value: 0.1923, confidence: 0.8077 });
  });

  it('does not round, clamp or harden what the model produced', () => {
    const noul = layaJsAnswerToIR(
      { type: 'noul', confidence: 0.5001, action, noul: 0.4999 },
      questions.angry!
    );
    expect(noul).toEqual({ type: 'noul', value: 0.4999, confidence: 0.5001 });

    const choice = layaJsAnswerToIR(
      {
        type: 'choice',
        confidence: 0.0003,
        action,
        choice: 'sales',
        probabilities: { billing: 0.3333, technical: 0.3333, sales: 0.3334 },
      },
      questions.department!
    );
    expect(choice).toMatchObject({ value: 'sales', confidence: 0.0003 });
  });

  it('reports no confidence or probabilities on choice/score when the predictor gave none', () => {
    const choice = layaJsAnswerToIR({ type: 'choice', choice: 'sales' }, questions.department!);
    expect(choice).toEqual({ type: 'choice', value: 'sales' });
    const score = layaJsAnswerToIR({ type: 'score', score: 2 }, questions.urgency!);
    expect(score).toEqual({ type: 'score', value: 2 });
  });

  it('derives noul confidence as max(p, 1 - p) only when the predictor left it out', () => {
    const answer = layaJsAnswerToIR({ type: 'noul', noul: 0.25 }, questions.angry!);
    expect(answer).toEqual({ type: 'noul', value: 0.25, confidence: 0.75 });
  });

  const malformed: Array<[string, LayaJsAnswer, IRDecisionQuestion, RegExp]> = [
    [
      'an answer of another type',
      { type: 'noul', noul: 0.5 },
      questions.urgency!,
      /score question/,
    ],
    [
      'a choice outside the options',
      { type: 'choice', choice: 'legal' },
      questions.department!,
      /not one of its options/,
    ],
    ['a choice with no value', { type: 'choice' }, questions.department!, /not one of its options/],
    [
      'a score above the top level',
      { type: 'score', score: 2.5 },
      questions.urgency!,
      /outside its 3 level/,
    ],
    ['a non-finite score', { type: 'score', score: Number.NaN }, questions.urgency!, /outside/],
    [
      'score probabilities for the wrong number of levels',
      { type: 'score', score: 1, probabilities: { '0': 0.5, '1': 0.5 } },
      questions.urgency!,
      /2 probabilities/,
    ],
    [
      'score probabilities with a missing index',
      { type: 'score', score: 1, probabilities: { '0': 0.5, '1': 0.3, '3': 0.2 } },
      questions.urgency!,
      /probabilities\.2/,
    ],
    ['a noul outside [0, 1]', { type: 'noul', noul: 1.2 }, questions.angry!, /\[0, 1\]/],
    ['a noul with no value', { type: 'noul' }, questions.angry!, /noul/],
    [
      'a confidence outside [0, 1]',
      { type: 'noul', noul: 0.5, confidence: -0.1 },
      questions.angry!,
      /confidence/,
    ],
    [
      'a non-numeric probability',
      { type: 'choice', choice: 'sales', probabilities: { sales: 'high' as unknown as number } },
      questions.department!,
      /probabilities\.sales/,
    ],
  ];

  it.each(malformed)('throws a ProviderError for %s', (_label, raw, question, message) => {
    const run = () => layaJsAnswerToIR(raw, question, 'q');
    expect(run).toThrow(ProviderError);
    expect(run).toThrow(message);
  });

  it('does not accept an inherited property name as a choice', () => {
    expect(() =>
      layaJsAnswerToIR({ type: 'choice', choice: 'toString' }, questions.department!)
    ).toThrow(ProviderError);
  });
});

// ============================================================================
// decide()
// ============================================================================

describe('LayaJsBackendAdapter.decide', () => {
  it('sends state untouched and questions in laya-js shape, and maps the result', async () => {
    const agent = fakeAgent();
    const backend = new LayaJsBackendAdapter({ predictor: agent });
    const request = makeRequest();
    const response = await backend.decide(request);

    expect(agent.predict).toHaveBeenCalledTimes(1);
    const [state, sent, options] = agent.predict.mock.calls[0]!;
    expect(state).toBe(request.state);
    expect(sent).toEqual(toLayaJsQuestions(questions));
    expect(options).toBeUndefined();
    expect(agent.predict.mock.calls[0]).toHaveLength(2);

    expect(response.answers).toEqual({
      department: {
        type: 'choice',
        value: 'billing',
        probabilities: { billing: 0.7, technical: 0.15, sales: 0.15 },
        confidence: entropyConfidence([0.7, 0.15, 0.15]),
      },
      urgency: {
        type: 'score',
        value: 0.45,
        probabilities: [0.7, 0.15, 0.15],
        confidence: entropyConfidence([0.7, 0.15, 0.15]),
      },
      refund: { type: 'noul', value: 0.8123, confidence: 0.8123 },
      angry: { type: 'noul', value: 0.8123, confidence: 0.8123 },
    });
    expect(response.model).toBe('laya-rl-agent');
    expect(response.provider).toBe('laya');
    expect(response.usage).toEqual({ inputTokens: 57, outputTokens: 0 });
    expect(response.metadata.requestId).toBe('req-1');
    expect(response.metadata.provenance).toEqual({
      frontend: 'test',
      backend: 'laya-js-backend',
      locality: 'in-process',
    });
    expect(response.metadata.warnings).toBeUndefined();
  });

  it("keeps laya-js's own result, act_probability included, on raw", async () => {
    const backend = new LayaJsBackendAdapter({ predictor: fakeAgent() });
    const response = await backend.decide(makeRequest());
    const raw = response.raw as unknown as LayaJsPredictResult;
    expect(raw.answers.angry?.action).toEqual({ act_probability: 0.4321 });
    expect(raw.answers.urgency?.legend).toEqual({ '0': 'low', '1': 'medium', '2': 'high' });
  });

  it('passes a string state through as a string', async () => {
    const agent = fakeAgent();
    await new LayaJsBackendAdapter({ predictor: agent }).decide(
      makeRequest({ state: 'plain text' })
    );
    expect(agent.predict.mock.calls[0]![0]).toBe('plain text');
  });

  it('throws, naming the question, when laya-js leaves one unanswered', async () => {
    const agent = fakeAgent((question, name) =>
      name === 'urgency' ? undefined : fakeAnswer(question)
    );
    const error = await new LayaJsBackendAdapter({ predictor: agent })
      .decide(makeRequest())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toMatch(/urgency/);
  });

  it('ignores answers for questions that were not asked', async () => {
    const predictor: LayaJsPredictor = {
      predict: async () => ({
        model: 'laya-rl-agent',
        answers: {
          q: { type: 'noul', noul: 0.2, confidence: 0.8 },
          stray: { type: 'noul', noul: 0.9 },
        },
        usage: { input_tokens: 3, output_tokens: 0 },
      }),
    };
    const response = await new LayaJsBackendAdapter({ predictor }).decide(
      makeRequest({ questions: { q: { type: 'noul', instructions: 'x' } } })
    );
    expect(Object.keys(response.answers)).toEqual(['q']);
  });

  it('omits usage when the predictor reports none', async () => {
    const predictor: LayaJsPredictor = {
      predict: async () => ({ model: 'm', answers: { q: { type: 'noul', noul: 0.2 } } }),
    };
    const response = await new LayaJsBackendAdapter({ predictor }).decide(
      makeRequest({ questions: { q: { type: 'noul', instructions: 'x' } } })
    );
    expect(response.usage).toBeUndefined();
  });

  describe('what laya-js cannot do', () => {
    const rejections: Array<[string, string, string]> = [
      [
        'too many options',
        "Question 'department' has too many options for the token budget",
        'questions',
      ],
      [
        'empty choice criteria',
        'Choice criteria must be a nonempty dictionary or list',
        'questions',
      ],
      ['empty score criteria', 'Score criteria must be a nonempty list', 'questions'],
      ['an unserializable state', 'Object of type function is not JSON serializable', 'state'],
      ['a cyclic state', 'Circular reference detected', 'state'],
    ];

    it.each(rejections)(
      'surfaces %s as a non-retryable ValidationError',
      async (_label, message, field) => {
        const predictor: LayaJsPredictor = {
          predict: async () => {
            throw new Error(message);
          },
        };
        const error = (await new LayaJsBackendAdapter({ predictor })
          .decide(makeRequest())
          .catch((e: unknown) => e)) as ValidationError;
        expect(error).toBeInstanceOf(ValidationError);
        expect(error.code).toBe(ErrorCode.INVALID_REQUEST);
        expect(error.isRetryable).toBe(false);
        expect(error.message).toContain(message);
        expect(error.validationDetails[0]?.field).toBe(field);
        expect(error.validationDetails[0]?.reason).toBe(message);
        expect(error.provenance.backend).toBe('laya-js-backend');
      }
    );

    it('surfaces any other runtime failure as a non-retryable ProviderError', async () => {
      const predictor: LayaJsPredictor = {
        predict: async () => {
          throw new Error("Non-finite model outputs; retry with dtype='float32'");
        },
      };
      const error = (await new LayaJsBackendAdapter({ predictor })
        .decide(makeRequest())
        .catch((e: unknown) => e)) as ProviderError;
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).not.toBeInstanceOf(ValidationError);
      expect(error.isRetryable).toBe(false);
      expect(error.message).toMatch(/Non-finite model outputs/);
    });

    it('warns, rather than silently dropping, images it cannot take', async () => {
      const agent = fakeAgent();
      const response = await new LayaJsBackendAdapter({ predictor: agent }).decide(
        makeRequest({
          images: [{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }],
        })
      );
      expect(response.metadata.warnings).toEqual([
        expect.objectContaining({ category: 'capability-unsupported', field: 'images' }),
      ]);
      expect(agent.predict.mock.calls[0]).toHaveLength(2);
    });

    it('warns that a single agent cannot apply a per-call model, task or lang', async () => {
      const backend = new LayaJsBackendAdapter({ predictor: fakeAgent(), checkpoint: 'english' });
      const response = await backend.decide(
        makeRequest({
          parameters: { model: 'multilingual', custom: { task: 'customer_service', lang: 'de' } },
        })
      );
      expect(response.metadata.warnings?.map((w) => [w.category, w.field])).toEqual([
        ['parameter-unsupported', 'parameters.model'],
        ['parameter-unsupported', 'parameters.custom.task'],
        ['parameter-unsupported', 'parameters.custom.lang'],
      ]);
    });

    it('does not warn when parameters.model names what is loaded', async () => {
      const backend = new LayaJsBackendAdapter({
        model: 'aac6fef/laya-mlx',
        checkpoint: 'english',
        load: async () => fakeAgent(),
      });
      for (const model of ['english', 'aac6fef/laya-mlx']) {
        const response = await backend.decide(makeRequest({ parameters: { model } }));
        expect(response.metadata.warnings).toBeUndefined();
      }
    });

    it('appends to warnings already on the request', async () => {
      const prior = {
        category: 'parameter-normalized' as const,
        severity: 'info' as const,
        message: 'earlier',
      };
      const response = await new LayaJsBackendAdapter({ predictor: fakeAgent() }).decide(
        makeRequest({
          metadata: { requestId: 'r', timestamp: 1, warnings: [prior] },
          parameters: { custom: { lang: 'de' } },
        })
      );
      expect(response.metadata.warnings?.map((w) => w.message)[0]).toBe('earlier');
      expect(response.metadata.warnings).toHaveLength(2);
    });
  });

  describe('behind a laya-js Router (routed: true)', () => {
    it('passes model, task and lang as routing options, with no warning', async () => {
      const router = fakeAgent();
      const backend = new LayaJsBackendAdapter({ predictor: router, routed: true });
      const response = await backend.decide(
        makeRequest({
          parameters: { model: 'multilingual', custom: { task: 'triage', lang: 'de' } },
        })
      );
      expect(router.predict.mock.calls[0]![2]).toEqual({
        model: 'multilingual',
        task: 'triage',
        lang: 'de',
      });
      expect(response.metadata.warnings).toBeUndefined();
    });

    it('passes no options argument when the request has none', async () => {
      const router = fakeAgent();
      await new LayaJsBackendAdapter({ predictor: router, routed: true }).decide(makeRequest());
      expect(router.predict.mock.calls[0]).toHaveLength(2);
    });

    it("keeps the router's routing decision on raw", async () => {
      const predictor: LayaJsPredictor = {
        predict: async () => ({
          model: 'laya-rl-agent',
          answers: { q: { type: 'noul', noul: 0.3, confidence: 0.7 } },
          usage: { input_tokens: 4, output_tokens: 0 },
          routing: { model: 'multilingual', reason: 'explicit lang' },
        }),
      };
      const response = await new LayaJsBackendAdapter({ predictor, routed: true }).decide(
        makeRequest({ questions: { q: { type: 'noul', instructions: 'x' } } })
      );
      expect(response.raw?.routing).toEqual({ model: 'multilingual', reason: 'explicit lang' });
    });

    it('rejects a non-string routing hint instead of coercing it', async () => {
      const router = fakeAgent();
      const error = await new LayaJsBackendAdapter({ predictor: router, routed: true })
        .decide(makeRequest({ parameters: { custom: { lang: 7 } } }))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect(router.predict).not.toHaveBeenCalled();
    });
  });

  describe('abort', () => {
    it('rejects with an AbortError, without loading, when already aborted', async () => {
      const load = vi.fn(async () => fakeAgent());
      const backend = new LayaJsBackendAdapter({ model: 'm', load });
      const controller = new AbortController();
      controller.abort();
      await expect(backend.decide(makeRequest(), controller.signal)).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(load).not.toHaveBeenCalled();
    });

    it('does not run the model when aborted during the load', async () => {
      const agent = fakeAgent();
      const controller = new AbortController();
      const backend = new LayaJsBackendAdapter({
        model: 'm',
        load: async () => {
          controller.abort();
          return agent;
        },
      });
      await expect(backend.decide(makeRequest(), controller.signal)).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(agent.predict).not.toHaveBeenCalled();
    });

    it('rejects with an AbortError when aborted while the run was in flight', async () => {
      const controller = new AbortController();
      const agent = fakeAgent((question) => {
        controller.abort();
        return fakeAnswer(question);
      });
      await expect(
        new LayaJsBackendAdapter({ predictor: agent }).decide(makeRequest(), controller.signal)
      ).rejects.toMatchObject({ name: 'AbortError' });
    });
  });
});

// ============================================================================
// Loading and lifecycle
// ============================================================================

describe('LayaJsBackendAdapter loading', () => {
  it('loads lazily, once, with the model and load options, even under concurrent calls', async () => {
    const agent = fakeAgent();
    const load = vi.fn(async () => agent);
    const loadOptions = { backend: 'cpu', dtype: 'f32' as const, offline: true };
    const backend = new LayaJsBackendAdapter({ model: 'aac6fef/laya-mlx', loadOptions, load });

    expect(load).not.toHaveBeenCalled();
    await Promise.all([
      backend.decide(makeRequest()),
      backend.decide(makeRequest()),
      backend.initialize(),
    ]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('aac6fef/laya-mlx', loadOptions);
    expect(agent.predict).toHaveBeenCalledTimes(2);
  });

  it('wraps a load failure in a ProviderError and retries on the next call', async () => {
    const agent = fakeAgent();
    const load = vi
      .fn<() => Promise<LayaJsPredictor>>()
      .mockRejectedValueOnce(
        new Error('Not a complete Laya checkpoint: model.safetensors is missing')
      )
      .mockResolvedValueOnce(agent);
    const backend = new LayaJsBackendAdapter({ model: './missing', load });

    const error = (await backend.decide(makeRequest()).catch((e: unknown) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.message).toMatch(/failed to load '\.\/missing'.*Not a complete Laya checkpoint/);
    expect(await backend.healthCheck()).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('healthCheck is false when the load fails', async () => {
    const backend = new LayaJsBackendAdapter({
      model: 'm',
      load: async () => {
        throw new Error('offline');
      },
    });
    expect(await backend.healthCheck()).toBe(false);
  });

  it('close() disposes an agent it loaded, and the next decide() loads again', async () => {
    const first = fakeAgent();
    const second = fakeAgent();
    const load = vi
      .fn<() => Promise<LayaJsPredictor>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const backend = new LayaJsBackendAdapter({ model: 'm', load });

    await backend.decide(makeRequest());
    await backend.close();
    await backend.close();
    expect(first.dispose).toHaveBeenCalledTimes(1);

    await backend.decide(makeRequest());
    expect(second.predict).toHaveBeenCalledTimes(1);
  });

  it('close() during a load still disposes the agent once it arrives', async () => {
    const agent = fakeAgent();
    let finish!: (value: LayaJsPredictor) => void;
    const load = vi.fn(() => new Promise<LayaJsPredictor>((resolve) => (finish = resolve)));
    const backend = new LayaJsBackendAdapter({ model: 'm', load });

    const starting = backend.initialize();
    const closing = backend.close();
    finish(agent);
    await starting;
    await closing;

    expect(agent.dispose).toHaveBeenCalledTimes(1);
  });

  it('close() during a load that fails does not throw', async () => {
    const backend = new LayaJsBackendAdapter({
      model: 'm',
      load: () => Promise.reject(new Error('offline')),
    });
    const starting = backend.initialize().catch(() => undefined);
    await expect(backend.close()).resolves.toBeUndefined();
    await starting;
  });

  it('close() leaves a predictor the caller supplied alone', async () => {
    const agent = fakeAgent();
    const backend = new LayaJsBackendAdapter({ predictor: agent });
    await backend.decide(makeRequest());
    await backend.close();
    expect(agent.dispose).not.toHaveBeenCalled();
    await expect(backend.decide(makeRequest())).resolves.toBeDefined();
  });
});

// ============================================================================
// State warnings (#284): nested JSON, and a state cut off by the token budget
// ============================================================================

describe('LayaJsBackendAdapter state warnings', () => {
  const warningsOf = (response: { metadata: { warnings?: readonly { category: string }[] } }) =>
    (response.metadata.warnings ?? []).map((w) => w.category);

  it('warns, and still answers, when the state is nested JSON', async () => {
    const agent = fakeAgent();
    const response = await new LayaJsBackendAdapter({ predictor: agent }).decide(
      makeRequest({ state: { ticket: { subject: 'Duplicate charge', tags: ['billing'] } } })
    );
    expect(response.metadata.warnings).toEqual([
      expect.objectContaining({
        category: 'request-advisory',
        severity: 'warning',
        field: 'state',
      }),
    ]);
    expect(agent.predict).toHaveBeenCalledTimes(1);
  });

  it('also warns for an array of objects, and not for flat objects, arrays or text', async () => {
    const backend = new LayaJsBackendAdapter({ predictor: fakeAgent() });
    const warnFor = async (state: unknown) =>
      warningsOf(await backend.decide(makeRequest({ state })));

    expect(await warnFor([{ a: 1 }])).toEqual(['request-advisory']);
    expect(await warnFor({ subject: 'x', n: 3, ok: true, none: null })).toEqual([]);
    expect(await warnFor(['a', 'b'])).toEqual([]);
    expect(await warnFor('plain text')).toEqual([]);
  });

  it('warns when an agent reports that the sequence fills its token budget', async () => {
    const agent = {
      ...fakeAgent(),
      config: { max_len: 512 },
      prepare: () => ({ items: [{ ids: new Array(100).fill(1) }, { ids: new Array(512).fill(1) }] }),
    };
    const response = await new LayaJsBackendAdapter({ predictor: agent }).decide(makeRequest());
    expect(response.metadata.warnings).toEqual([
      expect.objectContaining({
        category: 'token-limit-exceeded',
        severity: 'warning',
        field: 'state',
      }),
    ]);
  });

  it("uses the agent's own max_len, and stays quiet under the budget", async () => {
    const prepare = () => ({ items: [{ ids: new Array(600).fill(1) }] });
    const roomy = { ...fakeAgent(), config: { max_len: 1024 }, prepare };
    expect(
      warningsOf(await new LayaJsBackendAdapter({ predictor: roomy }).decide(makeRequest()))
    ).toEqual([]);
    const tight = { ...fakeAgent(), config: { max_len: 600 }, prepare };
    expect(
      warningsOf(await new LayaJsBackendAdapter({ predictor: tight }).decide(makeRequest()))
    ).toEqual(['token-limit-exceeded']);
  });

  it('estimates from the length when the predictor cannot prepare (a Router)', async () => {
    const backend = new LayaJsBackendAdapter({ predictor: fakeAgent(), routed: true });
    const long = await backend.decide(makeRequest({ state: 'word '.repeat(600) }));
    expect(warningsOf(long)).toEqual(['token-limit-exceeded']);
    const short = await backend.decide(makeRequest({ state: 'a short message' }));
    expect(warningsOf(short)).toEqual([]);
  });

  it('leaves it to predict() to report input that prepare() rejects', async () => {
    const agent = {
      ...fakeAgent(),
      prepare: () => {
        throw new Error('Question has too many options for the token budget');
      },
    };
    const response = await new LayaJsBackendAdapter({ predictor: agent }).decide(makeRequest());
    expect(warningsOf(response)).toEqual([]);
  });
});

describe('LayaJsBackendAdapter stateFormat / onOverBudget (#284)', () => {
  const nested = { ticket: { subject: 'Duplicate charge', tags: ['billing', 'refund'] } };
  const words = (n: number) => 'word '.repeat(n);
  const rejection = (backend: LayaJsBackendAdapter, overrides: Partial<IRDecisionRequest>) =>
    backend.decide(makeRequest(overrides)).then(
      () => undefined,
      (error: unknown) => error
    );

  it('by default, and when the defaults are spelled out, sends the same state object and the same warnings', async () => {
    const state = { ...nested, log: words(600) };
    const plain = fakeAgent();
    const spelled = fakeAgent();
    const a = await new LayaJsBackendAdapter({ predictor: plain }).decide(makeRequest({ state }));
    const b = await new LayaJsBackendAdapter({
      predictor: spelled,
      stateFormat: 'json',
      onOverBudget: 'warn',
    }).decide(makeRequest({ state }));
    expect(plain.predict.mock.calls[0]?.[0]).toBe(state);
    expect(spelled.predict.mock.calls[0]?.[0]).toBe(state);
    expect(b).toEqual(a);
    expect(a.metadata.warnings?.map((w) => w.category)).toEqual([
      'request-advisory',
      'token-limit-exceeded',
    ]);
  });

  it("'prose' sends sentences to prepare() and predict(), and says so", async () => {
    const prepare = vi.fn(() => ({ items: [{ ids: [1] }] }));
    const agent = { ...fakeAgent(), prepare };
    const response = await new LayaJsBackendAdapter({
      predictor: agent,
      stateFormat: 'prose',
    }).decide(makeRequest({ state: nested }));
    const prose = 'ticket subject: Duplicate charge. ticket tags: billing; refund.';
    expect(agent.predict.mock.calls[0]?.[0]).toBe(prose);
    expect(prepare).toHaveBeenCalledWith(prose, expect.anything());
    expect(response.metadata.warnings).toEqual([
      expect.objectContaining({ category: 'parameter-normalized', severity: 'info' }),
    ]);
  });

  it("'reject' refuses a request that fills an agent's budget, without predicting", async () => {
    const agent = {
      ...fakeAgent(),
      config: { max_len: 300 },
      prepare: () => ({ items: [{ ids: new Array(300).fill(1) }] }),
    };
    const error = await rejection(
      new LayaJsBackendAdapter({ predictor: agent, onOverBudget: 'reject' }),
      {}
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({
      code: ErrorCode.CONTEXT_LENGTH_EXCEEDED,
      message: expect.stringMatching(/300-token/),
    });
    expect(agent.predict).not.toHaveBeenCalled();
  });

  it("'reject' does not refuse what the multilingual checkpoint of a Router could hold", async () => {
    const router = () =>
      new LayaJsBackendAdapter({ predictor: fakeAgent(), routed: true, onOverBudget: 'reject' });
    const state = words(600); // about 750 tokens
    const response = await router().decide(makeRequest({ state }));
    expect(response.metadata.warnings?.map((w) => w.category)).toEqual(['token-limit-exceeded']);
    expect(
      await rejection(router(), { state, parameters: { model: 'multilingual' } })
    ).toBeUndefined();
    expect(await rejection(router(), { state, parameters: { model: 'english' } })).toBeInstanceOf(
      ValidationError
    );
    expect(await rejection(router(), { state: words(1200) })).toBeInstanceOf(ValidationError);
  });
});

// ============================================================================
// Decision backend contract
// ============================================================================

describe('decision backend contract: LayaJsBackendAdapter', () => {
  const newBackend = () =>
    new LayaJsBackendAdapter({ predictor: fakeAgent(), checkpoint: 'english' });

  it('answers every question, keyed and typed like the request', async () => {
    const response = await newBackend().decide(makeRequest());
    expect(Object.keys(response.answers)).toEqual(Object.keys(questions));
    for (const [name, question] of Object.entries(questions)) {
      expect(response.answers[name]?.type).toBe(question.type);
    }
  });

  it('returns values inside each question, and distributions that sum to 1', async () => {
    const { answers } = await newBackend().decide(makeRequest());
    for (const [name, question] of Object.entries(questions)) {
      const answer = answers[name]!;
      if (answer.confidence !== undefined) {
        expect(answer.confidence).toBeGreaterThanOrEqual(0);
        expect(answer.confidence).toBeLessThanOrEqual(1);
      }
      if (question.type === 'choice' && answer.type === 'choice') {
        expect(Object.keys(question.criteria)).toContain(answer.value);
        expect(Object.keys(answer.probabilities!)).toEqual(Object.keys(question.criteria));
        const total = Object.values(answer.probabilities!).reduce((a, b) => a + b, 0);
        expect(total).toBeCloseTo(1, 3);
      } else if (question.type === 'score' && answer.type === 'score') {
        expect(answer.value).toBeGreaterThanOrEqual(0);
        expect(answer.value).toBeLessThanOrEqual(question.criteria.length - 1);
        expect(answer.probabilities).toHaveLength(question.criteria.length);
        expect(answer.probabilities!.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
      } else if (answer.type === 'noul') {
        expect(answer.value).toBeGreaterThanOrEqual(0);
        expect(answer.value).toBeLessThanOrEqual(1);
      }
    }
  });

  it('returns a JSON-serializable response', async () => {
    const response = await newBackend().decide(makeRequest());
    expect(JSON.parse(JSON.stringify(response))).toEqual(response);
  });

  it('does not mutate the request', async () => {
    const request = makeRequest();
    const before = structuredClone(request);
    await newBackend().decide(request);
    expect(request).toEqual(before);
  });

  it('works through Bridge.decide', async () => {
    const bridge = new Bridge(new LayaFrontendAdapter(), newBackend());
    const response = await bridge.decide(makeRequest().state, questions);
    expect(response.answers.department).toMatchObject({ type: 'choice', value: 'billing' });
    expect(response.answers.angry).toEqual({ type: 'noul', value: 0.8123, confidence: 0.8123 });
    expect(response.metadata.provenance?.backend).toBe('laya-js-backend');
  });

  it('Bridge.decide refuses images, since the backend declares none', async () => {
    const bridge = new Bridge(new LayaFrontendAdapter(), newBackend());
    await expect(
      bridge.decide('s', questions, {
        images: [
          { type: 'image', source: { type: 'base64', mediaType: 'image/png', data: 'AAAA' } },
        ],
      })
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_REQUEST });
  });

  it('works through Bridge.decideFrom, in and out of Laya shape', async () => {
    const bridge = new Bridge(new LayaFrontendAdapter(), newBackend());
    const native = (await bridge.decideFrom({
      state: 'I was billed twice',
      questions: {
        urgency: {
          type: 'score',
          instructions: 'How urgent?',
          criteria: ['low', 'medium', 'high'],
        },
      },
    })) as { answers: Record<string, { type: string; score: number; probabilities: unknown }> };
    expect(native.answers.urgency).toMatchObject({
      type: 'score',
      score: 0.45,
      probabilities: { '0': 0.7, '1': 0.15, '2': 0.15 },
    });
  });

  it('works through Bridge.decideBatch, one state at a time', async () => {
    const agent = fakeAgent();
    const bridge = new Bridge(
      new LayaFrontendAdapter(),
      new LayaJsBackendAdapter({ predictor: agent })
    );
    const results = await bridge.decideBatch(['a', 'b', 'c'], {
      angry: { type: 'noul', instructions: 'Is the user angry?' },
    });
    expect(results).toHaveLength(3);
    expect(agent.predict.mock.calls.map((call) => call[0])).toEqual(['a', 'b', 'c']);
  });

  it('works through Router.decide', async () => {
    const router = new Router().register('laya-js', newBackend());
    const response = await router.decide(makeRequest());
    expect(Object.keys(response.answers)).toEqual(Object.keys(questions));
    expect(response.metadata.provenance?.backend).toBe('laya-js-backend');
  });

  it('propagates typed errors through Bridge.decide', async () => {
    const predictor: LayaJsPredictor = {
      predict: async () => {
        throw new Error("Question 'department' has too many options for the token budget");
      },
    };
    const bridge = new Bridge(new LayaFrontendAdapter(), new LayaJsBackendAdapter({ predictor }));
    await expect(bridge.decide('s', questions)).rejects.toMatchObject({
      code: ErrorCode.INVALID_REQUEST,
    });
  });
});
