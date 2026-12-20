/**
 * createEscalatingDecisionBackend tests (#269): a tiered decision backend
 * that answers with the first tier and sends uncertain questions on.
 */

import { describe, it, expect, vi } from 'vitest';
import { Bridge, createDecisionGate } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { ProviderError, ErrorCode, ValidationError } from '@johnhenry/aimatey-errors';
import {
  createEmulatedDecisionBackend,
  createEscalatingDecisionBackend,
  decisionEscalationReason,
  type DecisionConfidencePolicy,
  type DecisionTiersInfo,
} from '@johnhenry/aimatey-patterns';
import { createMockDecisionBackend } from '@johnhenry/aimatey-testing';
import { supportsDecisions } from '@johnhenry/aimatey-utils';
import type {
  BackendAdapter,
  IRChatResponse,
  IRDecisionAnswer,
  IRDecisionRequest,
  IRDecisionResponse,
  IRMessage,
  ToolCallGateCall,
} from '@johnhenry/aimatey-types';

const questions: IRDecisionRequest['questions'] = {
  team: {
    type: 'choice',
    instructions: 'Which team?',
    criteria: { billing: 'Charges', auth: 'Login', other: 'Anything else' },
  },
  urgency: { type: 'score', instructions: 'How urgent?', criteria: ['low', 'mid', 'high'] },
  refund: { type: 'noul', instructions: 'Refund requested?' },
};

const request = (extra: Partial<IRDecisionRequest> = {}): IRDecisionRequest => ({
  state: 'I was charged twice',
  questions,
  metadata: { requestId: 'req-1', timestamp: 1 },
  ...extra,
});

const sure: Record<string, IRDecisionAnswer> = {
  team: {
    type: 'choice',
    value: 'billing',
    probabilities: { billing: 0.9, auth: 0.06, other: 0.04 },
    confidence: 0.6,
  },
  urgency: { type: 'score', value: 2, probabilities: [0.05, 0.1, 0.85], confidence: 0.55 },
  refund: { type: 'noul', value: 0.95 },
};

const shaky: Record<string, IRDecisionAnswer> = {
  team: {
    type: 'choice',
    value: 'billing',
    probabilities: { billing: 0.45, auth: 0.4, other: 0.15 },
    confidence: 0.08,
  },
  urgency: { type: 'score', value: 1, probabilities: [0.3, 0.4, 0.3], confidence: 0.01 },
  refund: { type: 'noul', value: 0.5 },
};

const policy: DecisionConfidencePolicy = {
  choice: { minTopProbability: 0.7, minMargin: 0.2 },
  score: { minTopProbability: 0.6 },
  noul: { uncertainBand: [0.3, 0.7] },
};

const mock = (
  name: string,
  answers: Record<string, IRDecisionAnswer>,
  extra: Parameters<typeof createMockDecisionBackend>[0] = {}
) =>
  createMockDecisionBackend({
    name,
    // A handler rather than `answers`, so each response reports usage.
    handler: (req) => ({
      answers: Object.fromEntries(
        Object.keys(req.questions)
          .filter((q) => q in answers)
          .map((q) => [q, answers[q]!])
      ),
      model: `${name}-model`,
      usage: { inputTokens: 10, cost: 0.001 },
      metadata: { ...req.metadata, provenance: { ...req.metadata.provenance, backend: name } },
    }),
    ...extra,
  });

const tiersOf = (response: IRDecisionResponse): DecisionTiersInfo =>
  response.metadata.custom!.decisionTiers as DecisionTiersInfo;

describe('decisionEscalationReason', () => {
  const choice = (
    probabilities: Record<string, number>,
    confidence?: number
  ): IRDecisionAnswer => ({
    type: 'choice',
    value: Object.keys(probabilities)[0]!,
    probabilities,
    ...(confidence !== undefined && { confidence }),
  });

  it('choice: top probability below the minimum, strictly', () => {
    const p = { choice: { minTopProbability: 0.7 } };
    expect(decisionEscalationReason(choice({ a: 0.69, b: 0.31 }), p)).toBe('top_probability_below');
    expect(decisionEscalationReason(choice({ a: 0.7, b: 0.3 }), p)).toBeUndefined();
  });

  it('choice: margin between the top two, whatever order the options come in', () => {
    const p = { choice: { minMargin: 0.2 } };
    expect(decisionEscalationReason(choice({ a: 0.1, b: 0.5, c: 0.4 }), p)).toBe('margin_below');
    expect(decisionEscalationReason(choice({ a: 0.6, b: 0.4 }), p)).toBeUndefined(); // 0.2 is not < 0.2
    expect(decisionEscalationReason(choice({ a: 0.15, b: 0.75, c: 0.1 }), p)).toBeUndefined();
    // A single option has nothing to be close to.
    expect(decisionEscalationReason(choice({ a: 1 }), p)).toBeUndefined();
  });

  it('choice: confidence is the given one, else derived from the probabilities', () => {
    const p = { choice: { minConfidence: 0.5 } };
    expect(decisionEscalationReason(choice({ a: 0.9, b: 0.1 }, 0.2), p)).toBe('confidence_below');
    expect(decisionEscalationReason(choice({ a: 0.5, b: 0.5 }), p)).toBe('confidence_below');
    expect(decisionEscalationReason(choice({ a: 0.99, b: 0.01 }), p)).toBeUndefined();
  });

  it('score: top probability and confidence over the levels', () => {
    const score = (probabilities: number[], confidence?: number): IRDecisionAnswer => ({
      type: 'score',
      value: 1,
      probabilities,
      ...(confidence !== undefined && { confidence }),
    });
    expect(
      decisionEscalationReason(score([0.3, 0.4, 0.3]), { score: { minTopProbability: 0.6 } })
    ).toBe('top_probability_below');
    expect(
      decisionEscalationReason(score([0.1, 0.8, 0.1]), { score: { minTopProbability: 0.6 } })
    ).toBeUndefined();
    expect(
      decisionEscalationReason(score([0.1, 0.8, 0.1], 0.1), { score: { minConfidence: 0.3 } })
    ).toBe('confidence_below');
    // minMargin is a choice rule; it is not read for a score.
    expect(
      decisionEscalationReason(score([0.5, 0.5, 0]), { choice: { minMargin: 0.9 } })
    ).toBeUndefined();
  });

  it('noul: inside the uncertain band, inclusive; a hard 0 or 1 never is', () => {
    const p = { noul: { uncertainBand: [0.3, 0.7] as const } };
    const noul = (value: number): IRDecisionAnswer => ({ type: 'noul', value });
    for (const v of [0.3, 0.5, 0.7]) {
      expect(decisionEscalationReason(noul(v), p)).toBe('probability_in_band');
    }
    for (const v of [0, 0.29, 0.71, 1]) {
      expect(decisionEscalationReason(noul(v), p)).toBeUndefined();
    }
  });

  it('noul: minConfidence uses the given confidence, else the concentration of the value', () => {
    const p = { noul: { minConfidence: 0.5 } };
    expect(decisionEscalationReason({ type: 'noul', value: 0.6 }, p)).toBe('confidence_below');
    expect(decisionEscalationReason({ type: 'noul', value: 0.99 }, p)).toBeUndefined();
    expect(decisionEscalationReason({ type: 'noul', value: 0.99, confidence: 0.1 }, p)).toBe(
      'confidence_below'
    );
  });

  it('a threshold with no signal to compare escalates by default, or is accepted on request', () => {
    const bare: IRDecisionAnswer = { type: 'choice', value: 'billing' };
    expect(decisionEscalationReason(bare, { choice: { minTopProbability: 0.7 } })).toBe(
      'signal_unavailable'
    );
    expect(decisionEscalationReason(bare, { choice: { minConfidence: 0.7 } })).toBe(
      'signal_unavailable'
    );
    expect(
      decisionEscalationReason(bare, {
        choice: { minTopProbability: 0.7 },
        whenUnavailable: 'accept',
      })
    ).toBeUndefined();
    expect(
      decisionEscalationReason({ type: 'score', value: 1 }, { score: { minConfidence: 0.2 } })
    ).toBe('signal_unavailable');
  });

  it('noul: a value that is not a probability is a missing signal, not a confident answer', () => {
    const p = { noul: { uncertainBand: [0.3, 0.7] as const } };
    for (const value of [Number.NaN, 1.5, -0.2, Number.POSITIVE_INFINITY]) {
      expect(decisionEscalationReason({ type: 'noul', value }, p)).toBe('signal_unavailable');
      expect(
        decisionEscalationReason({ type: 'noul', value }, { ...p, whenUnavailable: 'accept' })
      ).toBeUndefined();
    }
    expect(
      decisionEscalationReason(
        { type: 'noul', value: Number.NaN },
        { noul: { minConfidence: 0.5 } }
      )
    ).toBe('signal_unavailable');
    // No noul thresholds: nothing to compare, so nothing to escalate.
    expect(
      decisionEscalationReason({ type: 'noul', value: Number.NaN }, { noul: {} })
    ).toBeUndefined();
  });

  it('accepts any answer of a type the policy has no rules for', () => {
    expect(decisionEscalationReason(shaky.team!, {})).toBeUndefined();
    expect(decisionEscalationReason(shaky.urgency!, { choice: { minMargin: 1 } })).toBeUndefined();
    expect(
      decisionEscalationReason(shaky.refund!, { score: { minConfidence: 1 } })
    ).toBeUndefined();
  });
});

describe('createEscalatingDecisionBackend', () => {
  it('is a decision-capable backend adapter', () => {
    const backend = createEscalatingDecisionBackend([mock('small', sure), mock('big', sure)], {
      policy,
    });
    expect(supportsDecisions(backend)).toBe(true);
    expect(backend.metadata.capabilities.decisions).toBe(true);
    expect(backend.metadata.name).toBe('decision-escalation');
    expect(backend.execute).toBeUndefined();
  });

  it('answers with the first tier alone when it is confident', async () => {
    const small = mock('small', sure);
    const big = mock('big', sure);
    const res = await createEscalatingDecisionBackend([small, big], { policy }).decide!(request());

    expect(res.answers).toEqual(sure);
    expect(small.calls).toHaveLength(1);
    expect(big.calls).toHaveLength(0);
    expect(res.model).toBe('small-model');
    expect(res.usage).toEqual({ inputTokens: 10, cost: 0.001 });

    const info = tiersOf(res);
    expect(info.answeredBy).toEqual({
      team: { tier: 0, backend: 'small', model: 'small-model', confident: true },
      urgency: { tier: 0, backend: 'small', model: 'small-model', confident: true },
      refund: { tier: 0, backend: 'small', model: 'small-model', confident: true },
    });
    expect(info.tiers).toHaveLength(1);
    expect(info.tiers[0]).toMatchObject({
      tier: 0,
      backend: 'small',
      asked: ['team', 'urgency', 'refund'],
      answered: ['team', 'urgency', 'refund'],
      uncertain: [],
    });
  });

  it('escalates only the uncertain questions and says which tier answered each', async () => {
    const small = mock('small', { ...sure, team: shaky.team!, refund: shaky.refund! });
    const big = mock('big', sure);
    const onEscalate = vi.fn();
    const res = await createEscalatingDecisionBackend([small, big], {
      policy,
      onEscalate,
    }).decide!(request());

    // The second tier saw only the two shaky questions.
    expect(Object.keys(big.calls[0]!.questions)).toEqual(['team', 'refund']);
    expect(big.calls[0]!.state).toBe('I was charged twice');

    expect(res.answers.team).toEqual(sure.team);
    expect(res.answers.refund).toEqual(sure.refund);
    expect(res.answers.urgency).toEqual(sure.urgency);

    const info = tiersOf(res);
    expect(info.answeredBy.team).toEqual({
      tier: 1,
      backend: 'big',
      model: 'big-model',
      confident: true,
    });
    expect(info.answeredBy.refund!.tier).toBe(1);
    expect(info.answeredBy.urgency!.tier).toBe(0);
    expect(info.tiers.map((t) => t.asked)).toEqual([
      ['team', 'urgency', 'refund'],
      ['team', 'refund'],
    ]);
    expect(info.tiers[0]!.uncertain).toEqual([
      { question: 'team', reason: 'top_probability_below' },
      { question: 'refund', reason: 'probability_in_band' },
    ]);
    expect(info.tiers[0]!.answered).toEqual(['urgency']);
    expect(info.tiers[1]!.answered).toEqual(['team', 'refund']);

    // Both stages are paid for; two models answered, so `model` names both.
    expect(res.usage).toEqual({ inputTokens: 20, cost: 0.002 });
    expect(res.model).toBe('decision-escalation(small-model,big-model)');
    expect(res.metadata.provenance?.backend).toBe('decision-escalation');

    expect(onEscalate).toHaveBeenCalledTimes(1);
    expect(onEscalate.mock.calls[0]![0]).toMatchObject({
      fromTier: 0,
      toTier: 1,
      questions: [
        { question: 'team', reason: 'top_probability_below' },
        { question: 'refund', reason: 'probability_in_band' },
      ],
    });
  });

  it('reports margin_below when the top two options are close', async () => {
    const close: IRDecisionAnswer = {
      type: 'choice',
      value: 'billing',
      probabilities: { billing: 0.75, auth: 0.74, other: 0 },
    };
    const res = await createEscalatingDecisionBackend(
      [mock('small', { ...sure, team: close }), mock('big', sure)],
      { policy: { choice: { minMargin: 0.2 } } }
    ).decide!(request());
    expect(tiersOf(res).tiers[0]!.uncertain).toEqual([
      { question: 'team', reason: 'margin_below' },
    ]);
  });

  it('walks more than two tiers, narrowing as it goes', async () => {
    const a = mock('a', shaky);
    const b = mock('b', { ...shaky, urgency: sure.urgency! });
    const c = mock('c', sure);
    const res = await createEscalatingDecisionBackend([a, b, c], { policy }).decide!(request());

    expect(Object.keys(b.calls[0]!.questions)).toEqual(['team', 'urgency', 'refund']);
    expect(Object.keys(c.calls[0]!.questions)).toEqual(['team', 'refund']);
    const info = tiersOf(res);
    expect(info.answeredBy.urgency!.tier).toBe(1);
    expect(info.answeredBy.team!.tier).toBe(2);
    expect(info.answeredBy.refund!.tier).toBe(2);
    expect(res.model).toBe('decision-escalation(b-model,c-model)');
    expect(res.usage!.inputTokens).toBe(30);
  });

  it('returns the last tier answers even when still unsure, marked not confident', async () => {
    const res = await createEscalatingDecisionBackend([mock('small', shaky), mock('big', shaky)], {
      policy,
    }).decide!(request());
    expect(res.answers).toEqual(shaky);
    const info = tiersOf(res);
    expect(info.answeredBy.team).toMatchObject({ tier: 1, confident: false });
    expect(info.tiers[1]!.uncertain.map((u) => u.question)).toEqual(['team', 'urgency', 'refund']);
    // One tier produced every final answer, so its model is reported as is.
    expect(res.model).toBe('big-model');
  });

  it("scope: 'request' reruns every question when any is uncertain", async () => {
    const small = mock('small', { ...sure, refund: shaky.refund! });
    const big = mock('big', sure);
    const res = await createEscalatingDecisionBackend([small, big], {
      policy,
      scope: 'request',
    }).decide!(request());

    expect(Object.keys(big.calls[0]!.questions)).toEqual(['team', 'urgency', 'refund']);
    const info = tiersOf(res);
    expect(Object.values(info.answeredBy).map((a) => a.tier)).toEqual([1, 1, 1]);
    expect(info.tiers[0]!.uncertain).toEqual([
      { question: 'team', reason: 'request_scope' },
      { question: 'urgency', reason: 'request_scope' },
      { question: 'refund', reason: 'probability_in_band' },
    ]);
    expect(res.model).toBe('big-model');
  });

  it("scope: 'request' does not escalate when every answer is confident", async () => {
    const big = mock('big', sure);
    await createEscalatingDecisionBackend([mock('small', sure), big], {
      policy,
      scope: 'request',
    }).decide!(request());
    expect(big.calls).toHaveLength(0);
  });

  describe('policy callback', () => {
    it('can escalate an answer the thresholds accept, and accept one they reject', async () => {
      const small = mock('small', { ...sure, refund: shaky.refund! });
      const big = mock('big', sure);
      const seen: Array<[string, string | undefined]> = [];
      const res = await createEscalatingDecisionBackend([small, big], {
        policy: {
          ...policy,
          shouldEscalate: (ctx) => {
            seen.push([ctx.question, ctx.reason]);
            if (ctx.question === 'urgency') {
              return true;
            }
            if (ctx.question === 'refund') {
              return false;
            }
            return undefined;
          },
        },
      }).decide!(request());

      expect(seen.slice(0, 3)).toEqual([
        ['team', undefined],
        ['urgency', undefined],
        ['refund', 'probability_in_band'],
      ]);
      expect(Object.keys(big.calls[0]!.questions)).toEqual(['urgency']);
      const info = tiersOf(res);
      expect(info.tiers[0]!.uncertain).toEqual([{ question: 'urgency', reason: 'policy' }]);
      expect(info.answeredBy.refund).toMatchObject({ tier: 0, confident: true });
    });

    it('is the only signal when the policy has no thresholds', async () => {
      const context = vi.fn((ctx: { tier: number; answer: IRDecisionAnswer }) =>
        ctx.tier === 0 && ctx.answer.type === 'score' ? true : undefined
      );
      const big = mock('big', sure);
      const res = await createEscalatingDecisionBackend([mock('small', shaky, {}), big], {
        policy: { shouldEscalate: context },
      }).decide!(request());
      expect(Object.keys(big.calls[0]!.questions)).toEqual(['urgency']);
      expect(tiersOf(res).answeredBy.team!.tier).toBe(0);
      expect(context.mock.calls[0]![0]).toMatchObject({
        question: 'team',
        backend: 'small',
        tier: 0,
        definition: questions.team,
      });
    });
  });

  describe('errors', () => {
    const boom = new ProviderError({
      code: ErrorCode.PROVIDER_ERROR,
      message: 'small is down',
      isRetryable: true,
    });

    it('falls through to the next tier when one throws, by default', async () => {
      const small = mock('small', sure, { error: boom });
      const big = mock('big', sure);
      const res = await createEscalatingDecisionBackend([small, big], { policy }).decide!(
        request()
      );

      expect(res.answers).toEqual(sure);
      const info = tiersOf(res);
      expect(info.tiers[0]).toMatchObject({
        tier: 0,
        backend: 'small',
        error: 'small is down',
        answered: [],
      });
      expect(info.tiers[0]!.uncertain.every((u) => u.reason === 'tier_error')).toBe(true);
      expect(info.answeredBy.team!.tier).toBe(1);
      expect(res.metadata.warnings!.some((w) => /tier 0 \('small'\) failed/.test(w.message))).toBe(
        true
      );
    });

    it("onTierError: 'throw' rejects with the tier's error", async () => {
      const big = mock('big', sure);
      await expect(
        createEscalatingDecisionBackend([mock('small', sure, { error: boom }), big], {
          policy,
          onTierError: 'throw',
        }).decide!(request())
      ).rejects.toBe(boom);
      expect(big.calls).toHaveLength(0);
    });

    it('keeps the earlier uncertain answer, with a warning, when the next tier fails', async () => {
      const small = mock('small', { ...sure, refund: shaky.refund! });
      const big = mock('big', sure, { error: new Error('big is down') });
      const res = await createEscalatingDecisionBackend([small, big], { policy }).decide!(
        request()
      );

      expect(res.answers.refund).toEqual(shaky.refund);
      const info = tiersOf(res);
      expect(info.answeredBy.refund).toMatchObject({ tier: 0, confident: false });
      expect(info.tiers[1]).toMatchObject({ error: 'big is down', asked: ['refund'] });
      expect(
        res.metadata.warnings!.some(
          (w) => w.field === 'answers.refund' && /uncertain answer from tier 0/.test(w.message)
        )
      ).toBe(true);
      expect(res.model).toBe('small-model');
    });

    it('rejects with the last error when no tier answered a question', async () => {
      const last = new Error('big is down too');
      await expect(
        createEscalatingDecisionBackend(
          [mock('small', sure, { error: boom }), mock('big', sure, { error: last })],
          { policy }
        ).decide!(request())
      ).rejects.toBe(last);
    });

    it('treats a missing answer as unanswered and asks the next tier', async () => {
      const partial = createMockDecisionBackend({
        name: 'partial',
        handler: (req) => ({
          answers: { team: sure.team!, urgency: sure.urgency! },
          model: 'partial-model',
          metadata: req.metadata,
        }),
      });
      const big = mock('big', sure);
      const res = await createEscalatingDecisionBackend([partial, big], { policy }).decide!(
        request()
      );
      expect(Object.keys(big.calls[0]!.questions)).toEqual(['refund']);
      expect(tiersOf(res).tiers[0]!.uncertain).toEqual([
        { question: 'refund', reason: 'unanswered' },
      ]);

      await expect(
        createEscalatingDecisionBackend([partial], { policy }).decide!(request())
      ).rejects.toThrow(/No escalation tier answered question\(s\): refund/);
    });
  });

  describe('abort', () => {
    it('rejects before calling any tier when already aborted', async () => {
      const small = mock('small', sure);
      const controller = new AbortController();
      controller.abort(new Error('stop'));
      await expect(
        createEscalatingDecisionBackend([small, mock('big', sure)], { policy }).decide!(
          request(),
          controller.signal
        )
      ).rejects.toThrow('stop');
      expect(small.calls).toHaveLength(0);
    });

    it('passes the signal to every tier and never falls through on an abort', async () => {
      const controller = new AbortController();
      const signals: Array<AbortSignal | undefined> = [];
      const aborting: BackendAdapter = {
        metadata: mock('small', sure).metadata,
        async decide(_req, signal) {
          signals.push(signal);
          controller.abort(new Error('caller gave up'));
          signal!.throwIfAborted();
          throw new Error('unreachable');
        },
      };
      const big = mock('big', sure);
      await expect(
        createEscalatingDecisionBackend([aborting, big], { policy }).decide!(
          request(),
          controller.signal
        )
      ).rejects.toThrow('caller gave up');
      expect(signals[0]).toBe(controller.signal);
      expect(big.calls).toHaveLength(0);
    });

    it('stops between tiers when aborted after the first answered', async () => {
      const controller = new AbortController();
      const small = createMockDecisionBackend({
        name: 'small',
        handler: (req) => {
          controller.abort(new Error('late abort'));
          return { answers: shaky, model: 'small-model', metadata: req.metadata };
        },
      });
      const big = mock('big', sure);
      await expect(
        createEscalatingDecisionBackend([small, big], { policy }).decide!(
          request(),
          controller.signal
        )
      ).rejects.toThrow('late abort');
      expect(big.calls).toHaveLength(0);
    });
  });

  describe('tiers and models', () => {
    it('pins a model per tier, so one backend can serve two tiers', async () => {
      const one = createMockDecisionBackend({
        name: 'ollama',
        handler: (req) => ({
          answers: Object.fromEntries(
            Object.keys(req.questions).map((q) => [
              q,
              req.parameters?.model === 'large' ? sure[q]! : shaky[q]!,
            ])
          ),
          model: req.parameters?.model ?? 'default',
          metadata: req.metadata,
        }),
      });
      const res = await createEscalatingDecisionBackend(
        [
          { backend: one, model: 'small' },
          { backend: one, model: 'large' },
        ],
        { policy }
      ).decide!(request({ parameters: { model: 'ignored', custom: { keep: true } } }));

      expect(one.calls.map((c) => c.parameters?.model)).toEqual(['small', 'large']);
      expect(one.calls[1]!.parameters?.custom).toEqual({ keep: true });
      expect(res.answers).toEqual(sure);
      expect(tiersOf(res).answeredBy.team).toMatchObject({ tier: 1, model: 'large' });
    });

    it('sends the request model through unchanged when a tier pins none', async () => {
      const small = mock('small', sure);
      await createEscalatingDecisionBackend([small], { policy }).decide!(
        request({ parameters: { model: 'asked-for' } })
      );
      expect(small.calls[0]!.parameters?.model).toBe('asked-for');
    });
  });

  describe('warnings', () => {
    const warned = (name: string, answers: Record<string, IRDecisionAnswer>, field: string) =>
      createMockDecisionBackend({
        name,
        handler: (req) => ({
          answers: Object.fromEntries(Object.keys(req.questions).map((q) => [q, answers[q]!])),
          model: `${name}-model`,
          metadata: {
            ...req.metadata,
            warnings: [
              ...(req.metadata.warnings ?? []),
              {
                category: 'response-malformed',
                severity: 'warning',
                message: `${name} warning`,
                field,
                source: name,
              },
            ],
          },
        }),
      });

    it('keeps a per-answer warning only when that answer was used', async () => {
      const small = warned('small', { ...sure, team: shaky.team! }, 'answers.team');
      const big = warned('big', sure, 'answers.team');
      const res = await createEscalatingDecisionBackend([small, big], { policy }).decide!(
        request({
          metadata: {
            requestId: 'r',
            timestamp: 1,
            warnings: [
              { category: 'parameter-unsupported', severity: 'info', message: 'from request' },
            ],
          },
        })
      );
      const messages = res.metadata.warnings!.map((w) => w.message);
      expect(messages).toEqual(['from request', 'big warning']);
    });

    it('drops the warnings of a tier none of whose answers were used', async () => {
      const small = warned('small', shaky, 'decisions');
      const res = await createEscalatingDecisionBackend([small, mock('big', sure)], {
        policy,
      }).decide!(request());
      expect(res.metadata.warnings ?? []).toEqual([]);
    });
  });

  describe('capabilities', () => {
    it('are the intersection of the tiers', () => {
      const withCaps = (
        name: string,
        caps: Partial<BackendAdapter['metadata']['capabilities']>
      ) => {
        const b = mock(name, sure);
        return {
          ...b,
          metadata: { ...b.metadata, capabilities: { ...b.metadata.capabilities, ...caps } },
        } as BackendAdapter;
      };
      const backend = createEscalatingDecisionBackend(
        [
          withCaps('a', {
            decisionTypes: ['choice', 'noul'],
            decisionImages: true,
            decisionsEmulated: true,
            decisionLimits: { maxQuestions: 8, maxConcurrency: 1 },
          }),
          withCaps('b', { decisionImages: false, decisionLimits: { maxQuestions: 4 } }),
        ],
        { policy }
      );
      const caps = backend.metadata.capabilities;
      expect(caps.decisionTypes).toEqual(['choice', 'noul']);
      expect(caps.decisionImages).toBe(false);
      expect(caps.decisionLimits).toEqual({ maxQuestions: 4, maxConcurrency: 1 });
      // Only emulated when every tier is.
      expect(caps.decisionsEmulated).toBeUndefined();
    });

    it('estimateDecisionCost is the first tier estimate, or null', async () => {
      const small = { ...mock('small', sure), estimateDecisionCost: async () => 0.25 };
      expect(
        await createEscalatingDecisionBackend([small, mock('big', sure)], {
          policy,
        }).estimateDecisionCost!(request())
      ).toBe(0.25);
      expect(
        await createEscalatingDecisionBackend([mock('small', sure)], {
          policy,
        }).estimateDecisionCost!(request())
      ).toBeNull();
    });
  });

  describe('configuration', () => {
    it('needs at least one tier, each with decide()', () => {
      expect(() => createEscalatingDecisionBackend([], { policy })).toThrow(/at least one backend/);
      const chatOnly = { metadata: mock('chat', sure).metadata } as BackendAdapter;
      expect(() => createEscalatingDecisionBackend([chatOnly], { policy })).toThrow(
        /no decide\(\)/
      );
      expect(() => createEscalatingDecisionBackend([{ backend: chatOnly }], { policy })).toThrow(
        /no decide\(\)/
      );
    });

    it('validates the policy and options', () => {
      const tiers = [mock('small', sure)];
      const bad =
        (p: unknown, o: Record<string, unknown> = {}) =>
        () =>
          createEscalatingDecisionBackend(tiers, { policy: p as DecisionConfidencePolicy, ...o });
      expect(bad(undefined)).toThrow(ValidationError);
      expect(bad({ choice: { minTopProbability: 1.2 } })).toThrow(/minTopProbability/);
      expect(bad({ choice: { minMargin: -0.1 } })).toThrow(/minMargin/);
      expect(bad({ score: { minConfidence: 'high' } })).toThrow(/minConfidence/);
      expect(bad({ noul: { uncertainBand: [0.7, 0.3] } })).toThrow(/uncertainBand/);
      expect(bad({ noul: { uncertainBand: [0.2] } })).toThrow(/uncertainBand/);
      expect(bad({ whenUnavailable: 'ignore' })).toThrow(/whenUnavailable/);
      expect(bad({ shouldEscalate: true })).toThrow(/shouldEscalate/);
      expect(bad({}, { scope: 'batch' })).toThrow(/scope/);
      expect(bad({}, { onTierError: 'retry' })).toThrow(/onTierError/);
      expect(() => createEscalatingDecisionBackend(tiers, undefined as never)).toThrow(
        ValidationError
      );
    });
  });

  describe('through Bridge and the decision gate', () => {
    it('Bridge.decide() returns the merged answers and tier metadata', async () => {
      const small = mock('small', { ...sure, refund: shaky.refund! });
      const big = mock('big', sure);
      const bridge = new Bridge(
        new OpenAIFrontendAdapter(),
        createEscalatingDecisionBackend([small, big], { policy })
      );
      const res = await bridge.decide('I was charged twice', questions, {
        metadata: { tenant: 't1' },
      });
      expect(res.answers).toEqual(sure);
      expect(tiersOf(res).answeredBy.refund!.tier).toBe(1);
      expect(res.metadata.custom!.tenant).toBe('t1');
      expect(res.metadata.provenance?.backend).toBe('decision-escalation');
      // Bridge validated the response against the full question set.
      expect(res.metadata.warnings?.some((w) => w.severity === 'error')).toBeFalsy();
    });

    it('Bridge.decideBatch() escalates each state on its own', async () => {
      const small = createMockDecisionBackend({
        name: 'small',
        handler: (req) => ({
          answers: req.state === 'hard' ? shaky : sure,
          model: 'small-model',
          metadata: req.metadata,
        }),
      });
      const big = mock('big', sure);
      const bridge = new Bridge(
        new OpenAIFrontendAdapter(),
        createEscalatingDecisionBackend([small, big], { policy })
      );
      const results = await bridge.decideBatch(['easy', 'hard', 'easy'], questions);
      expect(results.map((r) => tiersOf(r).answeredBy.team!.tier)).toEqual([0, 1, 0]);
      expect(big.calls).toHaveLength(1);
      expect(big.calls[0]!.state).toBe('hard');
    });

    it('Bridge.decide() aborts through the escalating backend', async () => {
      const controller = new AbortController();
      controller.abort(new Error('nope'));
      const bridge = new Bridge(
        new OpenAIFrontendAdapter(),
        createEscalatingDecisionBackend([mock('small', sure)], { policy })
      );
      await expect(bridge.decide('x', questions, { signal: controller.signal })).rejects.toThrow(
        'nope'
      );
    });

    it('createDecisionGate() works on it unchanged, escalating an undecided verdict', async () => {
      const history: IRMessage[] = [{ role: 'user', content: 'Clean up my temp folder' }];
      const call: ToolCallGateCall = {
        name: 'deleteFiles',
        input: { path: '/tmp' },
        iteration: 1,
        toolCallId: 't1',
        history,
      };
      const small = createMockDecisionBackend({ answers: { safe: { type: 'noul', value: 0.5 } } });
      const big = createMockDecisionBackend({ answers: { safe: { type: 'noul', value: 0.95 } } });
      const gate = createDecisionGate(
        createEscalatingDecisionBackend([small, big], {
          policy: { noul: { uncertainBand: [0.3, 0.8] } },
        })
      );
      const verdict = await gate(call);
      expect(verdict.action).toBe('allow');
      expect(big.calls).toHaveLength(1);
    });
  });

  it('escalates a graded emulated noul that a hard 0/1 would never trip', async () => {
    const chat = (reply: string): BackendAdapter => ({
      metadata: {
        name: 'fake-chat',
        version: '1',
        provider: 'Fake',
        capabilities: {
          streaming: false,
          multiModal: false,
          structuredOutput: 'native',
          systemMessageStrategy: 'in-messages',
          supportsMultipleSystemMessages: true,
        },
      },
      async execute(req): Promise<IRChatResponse> {
        return {
          message: { role: 'assistant', content: reply },
          finishReason: 'stop',
          metadata: req.metadata,
        };
      },
    });
    const noul = { refund: questions.refund! };
    const big = mock('big', sure);
    const graded = createEscalatingDecisionBackend(
      [createEmulatedDecisionBackend(chat('{"answers":{"refund":0.55}}')), big],
      { policy }
    );
    const res = await graded.decide!(request({ questions: noul }));
    expect(tiersOf(res).answeredBy.refund!.tier).toBe(1);

    const hard = createEscalatingDecisionBackend(
      [
        createEmulatedDecisionBackend(chat('{"answers":{"refund":true}}'), { noul: 'boolean' }),
        mock('big2', sure),
      ],
      { policy }
    );
    expect(tiersOf(await hard.decide!(request({ questions: noul }))).answeredBy.refund!.tier).toBe(
      0
    );
  });
});
