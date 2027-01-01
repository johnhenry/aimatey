/**
 * Escalating decision backend
 *
 * Answer a typed-decision request with a cheap backend first and send only
 * the questions it is unsure about on to the next one. The result is itself
 * a decision-capable `BackendAdapter`, so `Bridge.decide()`,
 * `Bridge.decideBatch()` and `createDecisionGate()` use it like any single
 * backend.
 *
 * {@link createDecisionEscalation} is the middleware cousin: two stages, the
 * whole request rerun, Vercel's `when` condition language. This one is a
 * backend, takes any number of tiers, escalates per question, and reads
 * confidence from the signals an answer actually carries (top probability,
 * margin, concentration, the `noul` value itself).
 *
 * @module
 */

import { AdapterError, ErrorCode, ProviderError } from '@johnhenry/aimatey-errors';
import type {
  AdapterMetadata,
  BackendAdapter,
  IRDecisionAnswer,
  IRDecisionQuestion,
  IRDecisionRequest,
  IRDecisionResponse,
  IRDecisionUsage,
  IRWarning,
} from '@johnhenry/aimatey-types';
import { decisionConfidence, noulConfidence } from '@johnhenry/aimatey-utils';
import { intersectCapabilities } from './ensemble.js';
import { invalid, sumUsage } from './shared.js';

// ============================================================================
// Policy
// ============================================================================

/** Why an answer was not accepted from the tier that gave it. */
export type DecisionEscalationReason =
  /** `choice` / `score`: the highest probability is below `minTopProbability`. */
  | 'top_probability_below'
  /** `choice`: the gap between the two highest probabilities is below `minMargin`. */
  | 'margin_below'
  /** The answer's `confidence` (concentration) is below `minConfidence`. */
  | 'confidence_below'
  /** `noul`: the value lies inside `uncertainBand`. */
  | 'probability_in_band'
  /** A threshold is set but the answer carries no signal to compare against it. */
  | 'signal_unavailable'
  /** `shouldEscalate` returned true. */
  | 'policy'
  /** `scope: 'request'`: another question in the same request was uncertain. */
  | 'request_scope'
  /** The tier's response had no answer for the question. */
  | 'unanswered'
  /** The tier threw. */
  | 'tier_error';

/** What {@link DecisionConfidencePolicy.shouldEscalate} is given for one answer. */
export interface DecisionEscalationContext {
  /** Question name. */
  readonly question: string;
  /** The question as asked. */
  readonly definition: IRDecisionQuestion;
  readonly answer: IRDecisionAnswer;
  /** 0-based index of the tier that produced `answer`. */
  readonly tier: number;
  /** Name of that tier's backend. */
  readonly backend: string;
  /** What the thresholds decided: a reason to escalate, or undefined to accept. */
  readonly reason: DecisionEscalationReason | undefined;
  /** The tier's whole response. */
  readonly response: IRDecisionResponse;
  /** The original request (every question, not only the ones this tier was asked). */
  readonly request: IRDecisionRequest;
}

/**
 * When an answer is too uncertain to accept from the tier that gave it.
 *
 * Every threshold is optional and there are **no defaults**: how far a
 * model's probabilities can be trusted differs per model, question type and
 * domain, so choose them from labeled runs (`calibrationReport()` in
 * `@johnhenry/aimatey-testing`). A type with no thresholds is always
 * accepted unless `shouldEscalate` says otherwise. All comparisons against a
 * minimum are strict (`value < minimum` escalates; equal is accepted); the
 * `noul` band is inclusive at both ends.
 */
export interface DecisionConfidencePolicy {
  readonly choice?: {
    /** Escalate when the winning option's probability is below this. Needs `probabilities`. */
    readonly minTopProbability?: number;
    /** Escalate when the two highest probabilities are closer than this. Needs `probabilities`. */
    readonly minMargin?: number;
    /**
     * Escalate when `confidence` is below this. `confidence` is the
     * concentration of the distribution (`1 - H(p) / ln(n)`), derived from
     * `probabilities` when the provider reports only those.
     */
    readonly minConfidence?: number;
  };

  /**
   * `score` answers carry the same optional signals as `choice`:
   * `probabilities` over the levels and `confidence`.
   */
  readonly score?: {
    /** Escalate when the most likely level's probability is below this. Needs `probabilities`. */
    readonly minTopProbability?: number;
    /** Escalate when `confidence` (given, or derived from `probabilities`) is below this. */
    readonly minConfidence?: number;
  };

  readonly noul?: {
    /**
     * `[lo, hi]`: escalate when the value lies inside, inclusive -- the
     * undecided middle, e.g. `[0.3, 0.7]`. A backend that only ever answers
     * 0 or 1 never lands here.
     */
    readonly uncertainBand?: readonly [number, number];
    /**
     * Escalate when the answer's `confidence` is below this -- the given
     * one, else `noulConfidence(value)`, the concentration of `[p, 1 - p]`.
     */
    readonly minConfidence?: number;
  };

  /**
   * What to do when a threshold is set but the answer has nothing to compare
   * against it (`minTopProbability` on an answer without `probabilities`, as
   * every LLM-emulated `choice` and `score` answer is). `'escalate'` treats
   * an answer that cannot be graded as one not to act on; `'accept'` lets it
   * through.
   * @default 'escalate'
   */
  readonly whenUnavailable?: 'escalate' | 'accept';

  /**
   * Final say per answer, after the thresholds. Return `true` to escalate,
   * `false` to accept, or `undefined` to keep the thresholds' verdict
   * (`context.reason`). Use it for per-question rules, or as the only rule
   * for a signal the thresholds do not cover.
   */
  readonly shouldEscalate?: (context: DecisionEscalationContext) => boolean | undefined;
}

type Choice = Extract<IRDecisionAnswer, { type: 'choice' }>;
type Score = Extract<IRDecisionAnswer, { type: 'score' }>;

function assertUnit(field: string, value: unknown): void {
  if (value !== undefined && !(typeof value === 'number' && value >= 0 && value <= 1)) {
    throw invalid(field, value, `${field} must be a number in [0, 1]`);
  }
}

function validatePolicy(policy: DecisionConfidencePolicy): void {
  if (typeof policy !== 'object' || policy === null) {
    throw invalid('policy', policy, 'a confidence policy is required');
  }
  assertUnit('policy.choice.minTopProbability', policy.choice?.minTopProbability);
  assertUnit('policy.choice.minMargin', policy.choice?.minMargin);
  assertUnit('policy.choice.minConfidence', policy.choice?.minConfidence);
  assertUnit('policy.score.minTopProbability', policy.score?.minTopProbability);
  assertUnit('policy.score.minConfidence', policy.score?.minConfidence);
  assertUnit('policy.noul.minConfidence', policy.noul?.minConfidence);
  const band = policy.noul?.uncertainBand as unknown;
  if (band !== undefined) {
    const ok =
      Array.isArray(band) &&
      band.length === 2 &&
      typeof band[0] === 'number' &&
      typeof band[1] === 'number' &&
      band[0] >= 0 &&
      band[1] <= 1 &&
      band[0] <= band[1];
    if (!ok) {
      throw invalid(
        'policy.noul.uncertainBand',
        band,
        'uncertainBand must be [lo, hi] with 0 <= lo <= hi <= 1'
      );
    }
  }
  if (
    policy.whenUnavailable !== undefined &&
    policy.whenUnavailable !== 'escalate' &&
    policy.whenUnavailable !== 'accept'
  ) {
    throw invalid(
      'policy.whenUnavailable',
      policy.whenUnavailable,
      "whenUnavailable must be 'escalate' or 'accept'"
    );
  }
  if (policy.shouldEscalate !== undefined && typeof policy.shouldEscalate !== 'function') {
    throw invalid(
      'policy.shouldEscalate',
      policy.shouldEscalate,
      'shouldEscalate must be a function'
    );
  }
}

/**
 * Apply a policy's thresholds (not its `shouldEscalate` callback) to one
 * answer: the reason to escalate it, or undefined to accept it. Pure.
 *
 * Checks run in a fixed order and the first that fails is the reason: for
 * `choice`, top probability, margin, confidence; for `score`, top
 * probability, confidence; for `noul`, band, confidence. A missing signal is
 * reported only when no available one already failed.
 */
export function decisionEscalationReason(
  answer: IRDecisionAnswer,
  policy: DecisionConfidencePolicy
): DecisionEscalationReason | undefined {
  const unavailable = policy.whenUnavailable === 'accept' ? undefined : 'signal_unavailable';

  if (answer.type === 'noul') {
    const rules = policy.noul;
    if (!rules) {
      return undefined;
    }
    // A value that is not a probability (NaN, outside [0, 1]) compares false
    // against every threshold, which would read as "confident". It carries no
    // usable signal, so it is handled like a missing one.
    if (
      (rules.uncertainBand || rules.minConfidence !== undefined) &&
      !(typeof answer.value === 'number' && answer.value >= 0 && answer.value <= 1)
    ) {
      return unavailable;
    }
    if (rules.uncertainBand) {
      const [lo, hi] = rules.uncertainBand;
      if (answer.value >= lo && answer.value <= hi) {
        return 'probability_in_band';
      }
    }
    if (
      rules.minConfidence !== undefined &&
      (answer.confidence ?? noulConfidence(answer.value)) < rules.minConfidence
    ) {
      return 'confidence_below';
    }
    return undefined;
  }

  const rules = answer.type === 'choice' ? policy.choice : policy.score;
  if (!rules) {
    return undefined;
  }
  const probabilities = probabilityList(answer);
  let missing = false;

  if (rules.minTopProbability !== undefined) {
    if (!probabilities) {
      missing = true;
    } else if (probabilities[0]! < rules.minTopProbability) {
      return 'top_probability_below';
    }
  }
  const minMargin = answer.type === 'choice' ? policy.choice?.minMargin : undefined;
  if (minMargin !== undefined) {
    if (!probabilities) {
      missing = true;
    } else if (probabilities[0]! - (probabilities[1] ?? 0) < minMargin - MARGIN_EPSILON) {
      return 'margin_below';
    }
  }
  if (rules.minConfidence !== undefined) {
    const confidence =
      answer.confidence ?? (probabilities ? decisionConfidence(probabilities) : undefined);
    if (confidence === undefined) {
      missing = true;
    } else if (confidence < rules.minConfidence) {
      return 'confidence_below';
    }
  }
  return missing ? unavailable : undefined;
}

/**
 * Slack for the margin check: `0.6 - 0.4` is `0.19999999999999996` in
 * floating point, which must not read as "below 0.2".
 */
const MARGIN_EPSILON = 1e-9;

/** An answer's probabilities, highest first; undefined when it reports none. */
function probabilityList(answer: Choice | Score): number[] | undefined {
  const raw = answer.probabilities;
  if (!raw) {
    return undefined;
  }
  const list = (Array.isArray(raw) ? [...(raw as readonly number[])] : Object.values(raw)).filter(
    (p): p is number => typeof p === 'number' && Number.isFinite(p)
  );
  return list.length > 0 ? list.sort((a, b) => b - a) : undefined;
}

// ============================================================================
// Options and result metadata
// ============================================================================

/** One step of the ladder: a backend, optionally pinned to a model. */
export interface DecisionTier {
  readonly backend: BackendAdapter;
  /**
   * Model this tier asks for, replacing the request's `parameters.model`.
   * Lets one adapter serve two tiers (a small model, then a large one).
   */
  readonly model?: string;
}

/** Options for {@link createEscalatingDecisionBackend}. */
export interface EscalatingDecisionOptions {
  /** When an answer is too uncertain to accept. */
  readonly policy: DecisionConfidencePolicy;

  /**
   * What goes to the next tier when some answers are uncertain.
   * - `'question'`: only the uncertain questions; the rest keep the answers
   *   they have. Cheapest, and each answer is attributed to its own tier.
   * - `'request'`: every question the tier was asked, for backends whose
   *   answers to one question lean on the others.
   * @default 'question'
   */
  readonly scope?: 'question' | 'request';

  /**
   * What a tier that throws means.
   * - `'escalate'`: record it and ask the next tier the same questions. If
   *   no later tier answers a question, the best earlier answer is returned
   *   with a warning; a question nobody answered rejects with the last
   *   error.
   * - `'throw'`: reject with the tier's error.
   *
   * An abort is never treated as a tier error: it always rejects.
   * @default 'escalate'
   */
  readonly onTierError?: 'escalate' | 'throw';

  /** Called once per tier that passes questions on, before the next tier runs. */
  readonly onEscalate?: (info: {
    /** 0-based index of the tier being left. */
    readonly fromTier: number;
    readonly toTier: number;
    /** The questions going on, with why. */
    readonly questions: readonly DecisionEscalatedQuestion[];
    readonly request: IRDecisionRequest;
  }) => void;

  /**
   * Adapter name.
   * @default 'decision-escalation'
   */
  readonly name?: string;
}

/** A question a tier did not settle, and why. */
export interface DecisionEscalatedQuestion {
  readonly question: string;
  readonly reason: DecisionEscalationReason;
}

/** What one tier did, in `metadata.custom.decisionTiers.tiers`. */
export interface DecisionTierTrace {
  /** 0-based index into the tiers the backend was built with. */
  readonly tier: number;
  readonly backend: string;
  /** Model the tier reported; absent when it threw. */
  readonly model?: string;
  /** Questions this tier was asked. */
  readonly asked: readonly string[];
  /** Questions whose final answer is this tier's. */
  readonly answered: readonly string[];
  /**
   * Questions this tier left unsettled, with why. On every tier but the last
   * they went to the next tier; on the last they are returned as answered,
   * marked `confident: false`.
   */
  readonly uncertain: readonly DecisionEscalatedQuestion[];
  /** The tier's error message, when it threw. */
  readonly error?: string;
  readonly usage?: IRDecisionUsage;
}

/** `metadata.custom.decisionTiers` on a response from {@link createEscalatingDecisionBackend}. */
export interface DecisionTiersInfo {
  /** Per question: the tier whose answer is in `answers`. */
  readonly answeredBy: Readonly<
    Record<
      string,
      {
        /** 0-based tier index. */
        readonly tier: number;
        readonly backend: string;
        readonly model: string;
        /**
         * True when the policy accepted the answer. False when it is a last
         * resort: the final tier was still unsure, or later tiers failed.
         */
        readonly confident: boolean;
      }
    >
  >;
  /** Every tier that ran, in order. Tiers never reached are absent. */
  readonly tiers: readonly DecisionTierTrace[];
}

// ============================================================================
// Backend
// ============================================================================

const PROVIDER = '@johnhenry/aimatey-patterns';

function isTier(value: BackendAdapter | DecisionTier): value is DecisionTier {
  return typeof (value as DecisionTier).backend === 'object' && !('metadata' in value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Build a decision backend that answers with the first tier and escalates
 * the uncertain questions to the next.
 *
 * Each tier is asked only what is still open. An answer the policy accepts
 * is final; one it does not accept goes to the next tier (with
 * `scope: 'request'`, so does every other question that tier was asked). The
 * last tier's answers are returned whatever their confidence, since there is
 * nowhere left to send them, and marked `confident: false` when the policy
 * would have escalated.
 *
 * The response:
 * - `answers`: for each question, the answer of the last tier that gave one.
 * - `metadata.custom.decisionTiers`: {@link DecisionTiersInfo} -- which tier
 *   answered each question, and what every tier that ran was asked, settled
 *   and passed on.
 * - `usage`: the sum over every tier that ran, since each one is paid for.
 * - `model`, `provider`, `id`: the answering tier's when one tier produced
 *   every final answer; otherwise `model` is `name(model-a,model-b)` in tier
 *   order and `provider` is this package.
 * - `metadata.warnings`: the request's, then those of the tiers whose
 *   answers were used (a warning about a single answer is kept only if that
 *   answer was), then one per failed tier and per last-resort answer.
 *
 * A tier error is passed over by default (`onTierError`); an aborted signal
 * always rejects, and is checked before every tier. Capabilities are the
 * intersection of the tiers' (`decisionTypes`, `decisionImages`, tightest
 * `decisionLimits`), because any question may reach any tier.
 * `estimateDecisionCost()` is the first tier's estimate: a lower bound.
 *
 * `request.parameters.model` goes to every tier unchanged unless the tier
 * pins its own with `{ backend, model }`.
 *
 * @example
 * ```typescript
 * const backend = createEscalatingDecisionBackend(
 *   [
 *     smallDecisionBackend,
 *     createEmulatedDecisionBackend(new OpenAIBackendAdapter(), { model: 'gpt-6.2-sol' }),
 *   ],
 *   {
 *     policy: {
 *       choice: { minTopProbability: 0.7, minMargin: 0.2 },
 *       noul: { uncertainBand: [0.3, 0.7] },
 *     },
 *   }
 * );
 * const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
 * const res = await bridge.decide(ticket, questions);
 * res.metadata.custom.decisionTiers.answeredBy.team; // { tier: 1, backend: '...', ... }
 * ```
 */
export function createEscalatingDecisionBackend(
  tiers: readonly (BackendAdapter | DecisionTier)[],
  options: EscalatingDecisionOptions
): BackendAdapter {
  if (!tiers || tiers.length === 0) {
    throw new AdapterError({
      code: ErrorCode.INVALID_REQUEST,
      message: 'createEscalatingDecisionBackend needs at least one backend',
      isRetryable: false,
    });
  }
  const ladder: DecisionTier[] = tiers.map((t) => (isTier(t) ? t : { backend: t }));
  for (const { backend } of ladder) {
    if (typeof backend?.decide !== 'function') {
      throw new AdapterError({
        code: ErrorCode.UNSUPPORTED_FEATURE,
        message: `Backend '${backend?.metadata?.name}' has no decide(); it cannot be an escalation tier`,
        isRetryable: false,
        provenance: { backend: backend?.metadata?.name },
      });
    }
  }
  if (typeof options !== 'object' || options === null) {
    throw invalid('options', options, 'options with a confidence policy are required');
  }
  const { policy, onEscalate } = options;
  validatePolicy(policy);
  const scope = options.scope ?? 'question';
  if (scope !== 'question' && scope !== 'request') {
    throw invalid('scope', scope, "scope must be 'question' or 'request'");
  }
  const onTierError = options.onTierError ?? 'escalate';
  if (onTierError !== 'escalate' && onTierError !== 'throw') {
    throw invalid('onTierError', onTierError, "onTierError must be 'escalate' or 'throw'");
  }
  const name = options.name ?? 'decision-escalation';
  const backends = ladder.map((t) => t.backend);
  const first = backends[0]!;

  const metadata: AdapterMetadata = {
    name,
    version: '1.0.0',
    provider: PROVIDER,
    capabilities: {
      streaming: false,
      multiModal: false,
      tools: false,
      decisions: true,
      ...intersectCapabilities(backends),
      ...(backends.every((b) => b.metadata.capabilities.decisionsEmulated === true) && {
        decisionsEmulated: true,
      }),
      systemMessageStrategy: 'not-supported',
      supportsMultipleSystemMessages: false,
    },
    config: {
      tiers: ladder.map((t) => ({ backend: t.backend.metadata.name, model: t.model })),
      scope,
      onTierError,
    },
  };

  return {
    metadata,

    async decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
      const names = Object.keys(request.questions);
      /** The latest answer each question has, and whether the policy accepted it. */
      const held = new Map<
        string,
        { answer: IRDecisionAnswer; tier: number; model: string; confident: boolean }
      >();
      const responses = new Map<number, IRDecisionResponse>();
      const trace: Array<{
        tier: number;
        backend: string;
        model?: string;
        asked: string[];
        uncertain: DecisionEscalatedQuestion[];
        error?: string;
        usage?: IRDecisionUsage;
      }> = [];
      const ownWarnings: IRWarning[] = [];
      let usage: IRDecisionUsage | undefined;
      let lastError: unknown;
      let pending = names;

      for (let i = 0; i < ladder.length && pending.length > 0; i++) {
        signal?.throwIfAborted();
        const { backend, model } = ladder[i]!;
        const backendName = backend.metadata.name;
        const isLast = i === ladder.length - 1;
        const asked = pending;
        const tierRequest: IRDecisionRequest = {
          ...request,
          questions:
            asked.length === names.length
              ? request.questions
              : Object.fromEntries(asked.map((q) => [q, request.questions[q]!])),
          ...(model !== undefined && { parameters: { ...request.parameters, model } }),
        };

        let response: IRDecisionResponse;
        try {
          response = await backend.decide!(tierRequest, signal);
        } catch (error) {
          // An abort is the caller's decision, not this tier's failure.
          if (signal?.aborted || onTierError === 'throw') {
            throw error;
          }
          lastError = error;
          const uncertain = asked.map(
            (question): DecisionEscalatedQuestion => ({ question, reason: 'tier_error' })
          );
          trace.push({ tier: i, backend: backendName, asked, uncertain, error: messageOf(error) });
          ownWarnings.push({
            category: 'capability-unsupported',
            severity: 'warning',
            message: `Escalation tier ${i} ('${backendName}') failed${
              isLast ? '' : ' and was passed over'
            }: ${messageOf(error)}`,
            field: 'decisions',
            source: name,
          });
          if (!isLast) {
            onEscalate?.({ fromTier: i, toTier: i + 1, questions: uncertain, request });
          }
          continue;
        }

        responses.set(i, response);
        usage = sumUsage(usage, response.usage);

        const uncertain: DecisionEscalatedQuestion[] = [];
        for (const question of asked) {
          const answer = response.answers[question];
          if (!answer) {
            uncertain.push({ question, reason: 'unanswered' });
            continue;
          }
          const threshold = decisionEscalationReason(answer, policy);
          const verdict = policy.shouldEscalate?.({
            question,
            definition: request.questions[question]!,
            answer,
            tier: i,
            backend: backendName,
            reason: threshold,
            response,
            request,
          });
          const reason: DecisionEscalationReason | undefined =
            verdict === true ? (threshold ?? 'policy') : verdict === false ? undefined : threshold;
          held.set(question, {
            answer,
            tier: i,
            model: response.model,
            confident: reason === undefined,
          });
          if (reason !== undefined) {
            uncertain.push({ question, reason });
          }
        }

        // 'request' scope: one shaky answer sends the whole tier's questions on.
        const passedOn: DecisionEscalatedQuestion[] =
          scope === 'request' && uncertain.length > 0
            ? asked.map(
                (question) =>
                  uncertain.find((u) => u.question === question) ?? {
                    question,
                    reason: 'request_scope',
                  }
              )
            : uncertain;

        trace.push({
          tier: i,
          backend: backendName,
          model: response.model,
          asked,
          uncertain: isLast ? uncertain : passedOn,
          ...(response.usage && { usage: response.usage }),
        });
        pending = passedOn.map((u) => u.question);
        if (!isLast && pending.length > 0) {
          onEscalate?.({ fromTier: i, toTier: i + 1, questions: passedOn, request });
        }
      }

      const unanswered = names.filter((q) => !held.has(q));
      if (unanswered.length > 0) {
        if (lastError !== undefined) {
          throw lastError instanceof Error ? lastError : new Error(messageOf(lastError));
        }
        throw new ProviderError({
          code: ErrorCode.PROVIDER_ERROR,
          message: `No escalation tier answered question(s): ${unanswered.join(', ')}`,
          isRetryable: false,
          provenance: { backend: name },
        });
      }

      const answers: Record<string, IRDecisionAnswer> = {};
      const answeredBy: Record<
        string,
        { tier: number; backend: string; model: string; confident: boolean }
      > = {};
      const lastTierRun = trace[trace.length - 1]!.tier;
      for (const question of names) {
        const h = held.get(question)!;
        answers[question] = h.answer;
        answeredBy[question] = {
          tier: h.tier,
          backend: ladder[h.tier]!.backend.metadata.name,
          model: h.model,
          confident: h.confident,
        };
        // An answer the policy rejected that a later tier failed to replace.
        if (!h.confident && h.tier < lastTierRun) {
          ownWarnings.push({
            category: 'capability-unsupported',
            severity: 'warning',
            message: `No later tier answered question '${question}'; the uncertain answer from tier ${h.tier} ('${ladder[h.tier]!.backend.metadata.name}') was kept.`,
            field: `answers.${question}`,
            source: name,
          });
        }
      }

      const contributing = [...new Set(names.map((q) => held.get(q)!.tier))].sort((a, b) => a - b);
      const requestWarnings = request.metadata.warnings ?? [];
      const warnings: IRWarning[] = [...requestWarnings];
      for (const tier of contributing) {
        for (const warning of responses.get(tier)!.metadata.warnings ?? []) {
          if (warnings.includes(warning)) {
            continue;
          }
          // A warning about one answer travels only with that answer.
          const about = warning.field?.startsWith('answers.')
            ? warning.field.slice('answers.'.length)
            : undefined;
          if (about !== undefined && about in answeredBy && answeredBy[about]!.tier !== tier) {
            continue;
          }
          warnings.push(warning);
        }
      }
      warnings.push(...ownWarnings);

      const sole = contributing.length === 1 ? responses.get(contributing[0]!)! : undefined;
      const decisionTiers: DecisionTiersInfo = {
        answeredBy,
        tiers: trace.map((t) => ({
          ...t,
          answered: names.filter((q) => answeredBy[q]!.tier === t.tier),
        })),
      };

      return {
        ...(sole?.id !== undefined && { id: sole.id }),
        ...(sole
          ? sole.provider !== undefined && { provider: sole.provider }
          : { provider: PROVIDER }),
        answers,
        model:
          sole?.model ?? `${name}(${contributing.map((t) => responses.get(t)!.model).join(',')})`,
        ...(usage && { usage }),
        metadata: {
          ...request.metadata,
          provenance: { ...request.metadata.provenance, backend: name },
          ...(warnings.length > 0 && { warnings }),
          custom: { ...request.metadata.custom, decisionTiers },
        },
      };
    },

    /** The first tier's estimate: a lower bound, since later tiers may also run. */
    estimateDecisionCost(request: IRDecisionRequest): Promise<number | null> {
      return typeof first.estimateDecisionCost === 'function'
        ? first.estimateDecisionCost(request)
        : Promise.resolve(null);
    },
  };
}
