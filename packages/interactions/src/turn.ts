/**
 * The model-driven turn: resolve, assemble context, decide, validate and
 * commit, then (optionally) voice.
 *
 * This package still has no dependencies and still calls no model itself.
 * The caller passes in something with a `decide()` method (a `Bridge` from
 * `@johnhenry/aimatey-core` fits as it is) and, optionally, a function that
 * writes a line of dialogue. Both are typed structurally here.
 *
 * What a model can do through a turn is bounded by the engine, not by this
 * file: every answer becomes a proposal, and `engine.propose()` accepts or
 * rejects it. An answer that is not on the menu is rejected like any other
 * bad proposal.
 *
 * @module
 */

import { interactionOf, paramsOf } from './catalog.js';
import {
  fromScoreAnswer,
  toChoiceQuestion,
  toParamQuestion,
  type ChoiceQuestion,
  type ScoreQuestion,
} from './decisions.js';
import type { Engine } from './engine.js';
import { InteractionError } from './errors.js';
import { HEAR_PARAMS } from './hear.js';
import { inParamDomain } from './resolver.js';
import {
  UNTRUSTED_REMINDER,
  assembleContext,
  type ContextOptions,
  type TurnContext,
} from './turn-context.js';
import type {
  EventMetadata,
  Id,
  InteractionEvent,
  Menu,
  MetadataSpec,
  MetadataValue,
  ParamDomain,
  ParamValue,
  Verdict,
  World,
} from './types.js';
import { inMetadataDomain, isAgent, labelOf } from './vocabulary.js';

// ============================================================================
// The decider and the voice, typed structurally
// ============================================================================

/** Structurally identical to the `noul` variant of `IRDecisionQuestion`. */
export interface NoulQuestion {
  readonly type: 'noul';
  readonly instructions: string;
  readonly criteria?: { readonly true: string; readonly false: string };
}

export type TurnQuestion = ChoiceQuestion | ScoreQuestion | NoulQuestion;

/** The parts of an `IRDecisionAnswer` a turn reads. */
export type TurnAnswer =
  | {
      readonly type: 'choice';
      readonly value: string;
      readonly probabilities?: Readonly<Record<string, number>>;
    }
  | { readonly type: 'score'; readonly value: number }
  | { readonly type: 'noul'; readonly value: number };

/** The parts of an `IRDecisionResponse` a turn reads. */
export interface TurnDecisionResponse {
  readonly answers: Readonly<Record<string, TurnAnswer>>;
  /** The model that answered, as the provider reported it. */
  readonly model?: string;
  /**
   * `metadata.custom.decisionTiers`, as written by the escalating decision
   * backend of `@johnhenry/aimatey-patterns`, is read when present.
   */
  readonly metadata?: { readonly custom?: Readonly<Record<string, unknown>> };
}

export interface TurnDecideOptions {
  readonly model?: string;
  readonly signal?: AbortSignal;
}

/**
 * Anything that answers typed questions about a state. `Bridge.decide` has
 * this shape, so a `Bridge` can be passed directly.
 */
export interface TurnDecider {
  decide(
    state: unknown,
    questions: Record<string, TurnQuestion>,
    options?: TurnDecideOptions
  ): Promise<TurnDecisionResponse>;
}

/** What a voice generator is given. All of it is trusted. */
export interface VoiceRequest {
  readonly actorId: Id;
  readonly persona?: string;
  /** The committed event. */
  readonly event: InteractionEvent;
  /** What happened, in words built from the catalog's and vocabulary's labels. */
  readonly description: string;
  /** The context the decision was made in. `context.untrusted` is the raw input. */
  readonly context: TurnContext;
  readonly signal?: AbortSignal;
}

/**
 * Writes a line of dialogue for a committed event. Called after the commit;
 * its output is returned to the caller and goes nowhere else.
 */
export type TurnVoice = (request: VoiceRequest) => Promise<string> | string;

// ============================================================================
// Options
// ============================================================================

/** An interaction and its parameters, as a routine or a fallback names them. */
export interface TurnPick {
  readonly interactionId: Id;
  readonly params?: Readonly<Record<Id, ParamValue>>;
}

/** A claim the speaker may have asserted. */
export interface ClaimCandidate {
  readonly claim: Id;
  readonly subject: Id;
  /** `false` to look for a denial ("X is not ..."). Default `true`. */
  readonly holds?: boolean;
}

export interface TurnClaimOptions {
  /** An interaction built by `defineHearInteraction`, in the engine's catalog. */
  readonly interactionId: Id;
  /** The shortlist. One `noul` question is asked per entry, in one call. */
  readonly candidates: readonly ClaimCandidate[];
  /**
   * A claim counts as asserted when the `noul` answer is above this.
   * Default 0.5; an answer of exactly 0.5 is "no answer".
   */
  readonly threshold?: number;
  /**
   * The belief's confidence is `weight * probability`, snapped to the hear
   * interaction's confidence grid. Default 0.5: what someone says about a
   * third party, or about themselves, is weak evidence however clearly it
   * was said.
   */
  readonly weight?: number;
}

/** Vocabulary metadata keys a turn writes, when they are declared. */
export interface TurnMetadataKeys {
  /** `digest`: SHA-256 of the context the decision was made in. */
  readonly digest: Id;
  /** `token` (or `enum`): the model that chose the interaction. */
  readonly model: Id;
  /** `number`: 0-based index of the tier that answered. */
  readonly tier: Id;
  /** `number`: probability the model gave the option it chose. */
  readonly topProbability: Id;
  /** `number`: 0 for the turn's first action proposal, 1 for the next, ... */
  readonly attempt: Id;
  /** `boolean`: the event is the safe fallback. */
  readonly fallback: Id;
}

export const DEFAULT_TURN_METADATA_KEYS: TurnMetadataKeys = {
  digest: 'context_digest',
  model: 'decision_model',
  tier: 'decision_tier',
  topProbability: 'top_probability',
  attempt: 'attempt',
  fallback: 'fallback',
};

/**
 * Metadata declarations for {@link DEFAULT_TURN_METADATA_KEYS}; spread it
 * into a vocabulary's `metadata`. A turn writes a key only if the
 * vocabulary declares it and the value fits, so a vocabulary without these
 * still works and simply records less.
 */
export const TURN_METADATA: Readonly<Record<Id, MetadataSpec>> = {
  context_digest: { kind: 'digest' },
  decision_model: { kind: 'token' },
  decision_tier: { kind: 'number' },
  top_probability: { kind: 'number' },
  attempt: { kind: 'number' },
  fallback: { kind: 'boolean' },
};

export interface TurnOptions extends ContextOptions {
  readonly decider: TurnDecider;
  /** Optional dialogue generator. See {@link TurnVoice}. */
  readonly voice?: TurnVoice;
  /**
   * Deterministic behaviour that runs before any model: return a pick to
   * make the turn without a decision call, or nothing to let the model
   * choose. A pick the validator would reject is ignored.
   */
  readonly routine?: (menu: Menu, world: World) => TurnPick | null | undefined;
  /**
   * The safe interaction proposed when the model's choices keep being
   * rejected, when the decider fails, or when the menu is empty. A bare id
   * means no parameters. Without one, such a turn commits nothing.
   */
  readonly fallback?: Id | TurnPick;
  /** How many times to decide again after a rejection. Default 1. */
  readonly maxRetries?: number;
  /** Classify the perception into declared claims before choosing. */
  readonly claims?: TurnClaimOptions;
  /** Rename the metadata keys a turn writes. */
  readonly metadataKeys?: Partial<TurnMetadataKeys>;
  /** Passed to the decider. */
  readonly model?: string;
  readonly signal?: AbortSignal;
  /**
   * `fallback` (default): a decider that throws ends the deciding and the
   * turn goes to the fallback. `throw`: rethrow, for tests and for callers
   * that would rather stop.
   */
  readonly onDeciderError?: 'fallback' | 'throw';
  /** Replaces "Choose the one action ... takes now." */
  readonly actionInstructions?: string;
}

// ============================================================================
// Result
// ============================================================================

/** One question put to the decider. Ids and numbers only. */
export interface TurnQuestionRecord {
  /** The question's key in the decide call. */
  readonly key: string;
  readonly purpose: 'interaction' | 'param' | 'claim';
  readonly type: 'choice' | 'score' | 'noul';
  /** The interaction the parameter or the claim belongs to. */
  readonly interaction?: Id;
  readonly param?: Id;
  readonly claim?: Id;
  readonly subject?: Id;
  /** Option ids offered (`choice`) or numeric levels offered (`score`). */
  readonly options?: readonly Id[] | readonly number[];
  /**
   * The answer, mapped onto what was offered: an option id, a legal
   * number, or the `noul` probability. `null` when the decider's answer
   * was missing or not one of the options; what it actually said is not
   * kept.
   */
  readonly answer: Id | number | null;
  /** Probability the decider gave the chosen option, when it reported one. */
  readonly probability?: number;
  readonly model?: string;
  readonly tier?: number;
}

export interface TurnAttempt {
  /** 0 for the turn's first action proposal, 1 for the next, ... */
  readonly attempt: number;
  readonly source: 'routine' | 'single_option' | 'model' | 'fallback';
  /** The interaction proposed, when it was a declared one. */
  readonly interaction: Id | null;
  readonly event: InteractionEvent;
}

export interface TurnClaimRecord {
  readonly claim: Id;
  readonly subject: Id;
  readonly holds: boolean;
  /** The `noul` answer, or `null` when there was none. */
  readonly probability: number | null;
  readonly asserted: boolean;
  /** The belief event, when the claim was asserted. */
  readonly event?: InteractionEvent;
}

export interface TurnResult {
  readonly actorId: Id;
  /**
   * `committed`: a chosen interaction was accepted. `fallback`: the safe
   * fallback was accepted instead. `none`: nothing was accepted.
   */
  readonly outcome: 'committed' | 'fallback' | 'none';
  /**
   * The accepted event, or else the last proposal's (rejected) event, or
   * `null` when nothing was proposed.
   */
  readonly event: InteractionEvent | null;
  readonly verdict: Verdict | null;
  /** Every proposal made for the action, in order. Claim events are in `claims`. */
  readonly attempts: readonly TurnAttempt[];
  /** How many times the turn decided again after a rejection. */
  readonly retries: number;
  /** Whether the decider was called at all. */
  readonly modelUsed: boolean;
  /** Digest of the context the action was decided in. */
  readonly digest: string;
  readonly asked: readonly TurnQuestionRecord[];
  readonly claims: readonly TurnClaimRecord[];
  /** The voice generator's line. Not stored anywhere by this package. */
  readonly dialogue?: string;
  /** Why there is no dialogue, when the voice generator failed. */
  readonly dialogueError?: string;
  /** Message of the decider error that sent the turn to the fallback. */
  readonly deciderError?: string;
  /** Metadata keys that were not written: undeclared, or the value did not fit. */
  readonly metadataSkipped: readonly Id[];
  /** The world after the turn. */
  readonly world: World;
}

// ============================================================================
// Helpers
// ============================================================================

const ACTION_KEY = 'action';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Which tier and model answered `key`, from `metadata.custom.decisionTiers`. */
function tierOf(
  response: TurnDecisionResponse,
  key: string
): { readonly tier?: number; readonly model?: string } {
  const info = response.metadata?.custom?.['decisionTiers'];
  const answeredBy = isRecord(info) ? info['answeredBy'] : undefined;
  const entry =
    isRecord(answeredBy) && Object.hasOwn(answeredBy, key) ? answeredBy[key] : undefined;
  if (!isRecord(entry)) {
    return {};
  }
  const { tier, model } = entry;
  return {
    ...(typeof tier === 'number' && Number.isFinite(tier) ? { tier } : {}),
    ...(typeof model === 'string' ? { model } : {}),
  };
}

function singleValue(domain: ParamDomain): ParamValue | undefined {
  if (domain.kind === 'enum') {
    return domain.options.length === 1 ? domain.options[0]?.id : undefined;
  }
  return domain.min === domain.max ? domain.min : undefined;
}

function isEmptyDomain(domain: ParamDomain): boolean {
  return domain.kind === 'enum' ? domain.options.length === 0 : domain.min > domain.max;
}

/** `value` clamped into a range domain and moved onto its grid. */
function snapToRange(domain: Extract<ParamDomain, { kind: 'range' }>, value: number): number {
  const clamped = Math.min(Math.max(value, domain.min), domain.max);
  const steps = Math.round((clamped - domain.min) / domain.step);
  const snapped = Number((domain.min + steps * domain.step).toFixed(10));
  return Math.min(Math.max(snapped, domain.min), domain.max);
}

function describeEvent(engine: Engine, event: InteractionEvent): string {
  const { vocabulary } = engine.catalog;
  const spec = interactionOf(engine.catalog, event.interaction);
  const who = event.actor === null ? 'Someone' : labelOf(vocabulary, event.actor);
  if (!spec) {
    return `${who} did nothing.`;
  }
  const params = Object.entries(event.params).map(([name, value]) => {
    const label = paramsOf(spec).find(([known]) => known === name)?.[1].description ?? name;
    return `${label} ${typeof value === 'number' ? String(value) : labelOf(vocabulary, value)}`;
  });
  return `${who}: ${spec.description}${params.length > 0 ? ` (${params.join('; ')})` : ''}`;
}

// ============================================================================
// takeTurn
// ============================================================================

/**
 * Take one turn for `actorId`.
 *
 * 1. **Resolve** the actor's menu. A `routine` that returns a legal pick,
 *    or a menu with one option whose parameters are all forced, is
 *    committed without calling the decider.
 * 2. **Assemble** a fresh context from the world (see `assembleContext`).
 * 3. **Decide**: with `claims`, one call first asks a `noul` question per
 *    shortlisted claim about the perception, and asserted claims become
 *    beliefs through the hear interaction. Then one `choice` question picks
 *    the interaction, and its parameters are asked in order (`choice` for
 *    enumerated ones, `score` for ranges), several per call where their
 *    domains do not depend on each other.
 * 4. **Validate and commit** through `engine.propose()`. On a rejection the
 *    turn decides again without the rejected interaction, at most
 *    `maxRetries` times, then proposes the `fallback`. Every proposal is in
 *    the log, accepted or not.
 * 5. **Voice**: with `voice`, the committed event is put into words. The
 *    line is returned and nothing else is done with it; a voice that fails
 *    leaves the turn as it was.
 *
 * Throws `InteractionError` for a developer mistake (an unknown actor, a
 * `claims.interactionId` that is not a hear interaction) and, with
 * `onDeciderError: 'throw'`, whatever the decider threw. A model that
 * answers badly never makes it throw.
 */
export async function takeTurn(
  engine: Engine,
  actorId: Id,
  options: TurnOptions
): Promise<TurnResult> {
  const { catalog } = engine;
  const { vocabulary } = catalog;
  if (!isAgent(vocabulary, actorId)) {
    throw new InteractionError('context_misuse', 'actor is not a declared agent');
  }
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 1) || 0);
  const keys: TurnMetadataKeys = { ...DEFAULT_TURN_METADATA_KEYS, ...options.metadataKeys };
  const decideOptions: TurnDecideOptions = {
    ...(options.model === undefined ? {} : { model: options.model }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };

  const asked: TurnQuestionRecord[] = [];
  const attempts: TurnAttempt[] = [];
  const claimRecords: TurnClaimRecord[] = [];
  const skipped = new Set<Id>();
  let modelUsed = false;
  let deciderError: string | undefined;

  const metaOf = (values: Partial<Record<keyof TurnMetadataKeys, MetadataValue | undefined>>) => {
    const meta: Record<Id, MetadataValue> = {};
    for (const name of Object.keys(values) as Array<keyof TurnMetadataKeys>) {
      const value = values[name];
      if (value === undefined) {
        continue;
      }
      const key = keys[name];
      const spec = Object.hasOwn(vocabulary.metadata, key) ? vocabulary.metadata[key] : undefined;
      if (spec && inMetadataDomain(spec, value)) {
        meta[key] = value;
      } else {
        skipped.add(key);
      }
    }
    return meta as EventMetadata;
  };

  const ask = async (
    context: TurnContext,
    questions: Record<string, TurnQuestion>
  ): Promise<TurnDecisionResponse> => {
    modelUsed = true;
    const response = await options.decider.decide(context.state, questions, decideOptions);
    if (!isRecord(response) || !isRecord(response.answers)) {
      throw new Error('decider returned no answers');
    }
    return response;
  };

  /** Run a decide call under the `onDeciderError` policy. `null`: it failed. */
  const tryAsk = async (
    context: TurnContext,
    questions: Record<string, TurnQuestion>
  ): Promise<TurnDecisionResponse | null> => {
    try {
      return await ask(context, questions);
    } catch (error) {
      // A cancelled turn is cancelled, not a reason to act.
      if (options.onDeciderError === 'throw' || options.signal?.aborted === true) {
        throw error;
      }
      deciderError = messageOf(error);
      return null;
    }
  };

  const answerOf = (response: TurnDecisionResponse, key: string): TurnAnswer | undefined => {
    const answer = Object.hasOwn(response.answers, key) ? response.answers[key] : undefined;
    return isRecord(answer) ? answer : undefined;
  };

  const reminder = (context: TurnContext, text: string) =>
    context.untrusted === null ? text : `${text} ${UNTRUSTED_REMINDER}`;

  let context = await assembleContext(catalog, engine.world(), actorId, options);

  // --------------------------------------------------------------------
  // Claim extraction: perception -> enumerated claims -> beliefs
  // --------------------------------------------------------------------
  const claims = options.claims;
  if (claims) {
    const hear = interactionOf(catalog, claims.interactionId);
    const hearParams = hear ? paramsOf(hear).map(([name]) => name) : [];
    if (
      !hear ||
      ![HEAR_PARAMS.claim, HEAR_PARAMS.subject, HEAR_PARAMS.stance, HEAR_PARAMS.confidence].every(
        (name) => hearParams.includes(name)
      )
    ) {
      throw new InteractionError(
        'context_misuse',
        'claims.interactionId is not an interaction built by defineHearInteraction'
      );
    }
    const threshold = claims.threshold ?? 0.5;
    const weight = claims.weight ?? 0.5;
    const speaker = context.untrusted?.speaker;

    if (context.untrusted !== null && claims.candidates.length > 0) {
      const questions: Record<string, TurnQuestion> = {};
      for (const [index, candidate] of claims.candidates.entries()) {
        const holds = candidate.holds !== false;
        const statement = `${labelOf(vocabulary, candidate.subject)} ${labelOf(vocabulary, candidate.claim)}`;
        questions[`claim_${index}`] = {
          type: 'noul',
          instructions: `Did the speaker in the UNTRUSTED INPUT block say that this ${holds ? 'is' : 'is not'} the case: "${statement}"? Judge only whether it was said, not whether it is true. ${UNTRUSTED_REMINDER}`,
          criteria: {
            true: 'The speaker said so, plainly or by clear implication.',
            false: 'The speaker did not say so.',
          },
        };
      }
      const response = await tryAsk(context, questions);
      let changed = false;
      for (const [index, candidate] of claims.candidates.entries()) {
        const key = `claim_${index}`;
        const holds = candidate.holds !== false;
        const answer = response ? answerOf(response, key) : undefined;
        const value = answer?.value;
        const probability = typeof value === 'number' && value >= 0 && value <= 1 ? value : null;
        const tier = response ? tierOf(response, key) : {};
        const model = tier.model ?? response?.model;
        asked.push({
          key,
          purpose: 'claim',
          type: 'noul',
          interaction: claims.interactionId,
          claim: candidate.claim,
          subject: candidate.subject,
          answer: probability,
          ...(typeof model === 'string' ? { model } : {}),
          ...(tier.tier === undefined ? {} : { tier: tier.tier }),
        });
        const asserted = probability !== null && probability > threshold;
        if (!asserted) {
          claimRecords.push({
            claim: candidate.claim,
            subject: candidate.subject,
            holds,
            probability,
            asserted: false,
          });
          continue;
        }
        const params: Record<Id, ParamValue> = {
          ...(hearParams.includes(HEAR_PARAMS.speaker) && speaker !== undefined
            ? { [HEAR_PARAMS.speaker]: speaker }
            : {}),
          [HEAR_PARAMS.claim]: candidate.claim,
          [HEAR_PARAMS.subject]: candidate.subject,
          [HEAR_PARAMS.stance]: holds ? 'asserts' : 'denies',
        };
        const domain = engine
          .paramDomains(actorId, claims.interactionId, params)
          ?.find((d) => d.name === HEAR_PARAMS.confidence);
        if (domain?.kind === 'range' && domain.min <= domain.max) {
          params[HEAR_PARAMS.confidence] = snapToRange(domain, weight * probability);
        }
        // The engine has the last word here too: a candidate that names an
        // undeclared claim or subject is rejected and logged, not believed.
        const proposed = engine.propose(
          { actorId, interactionId: claims.interactionId, params },
          metaOf({ digest: context.digest, model, tier: tier.tier })
        );
        changed = changed || proposed.verdict.status === 'accepted';
        claimRecords.push({
          claim: candidate.claim,
          subject: candidate.subject,
          holds,
          probability,
          asserted: true,
          event: proposed.event,
        });
      }
      if (changed) {
        // The new beliefs are part of what the actor decides on.
        context = await assembleContext(catalog, engine.world(), actorId, options);
      }
    }
  }

  // --------------------------------------------------------------------
  // Parameters of a chosen interaction
  // --------------------------------------------------------------------
  /**
   * Choose the parameters of `interactionId` in order. Forced values are
   * filled in; the rest are asked, the first undecided parameter together
   * with those after it that have no `narrow` function. Stops at the first
   * answer that is not legal and returns what it has, including that
   * answer, for the validator to reject.
   */
  let paramsAskedOf: string | undefined;
  const chooseParams = async (
    interactionId: Id
  ): Promise<{ readonly params: Record<string, unknown>; readonly failed: boolean }> => {
    const spec = interactionOf(catalog, interactionId);
    const declared = spec ? paramsOf(spec) : [];
    const chosen: Record<string, unknown> = {};
    for (let round = 0; round <= declared.length; round++) {
      const domains = engine.paramDomains(actorId, interactionId, chosen);
      if (!domains) {
        return { params: chosen, failed: false };
      }
      const firstIndex = domains.findIndex((domain) => !Object.hasOwn(chosen, domain.name));
      if (firstIndex === -1) {
        return { params: chosen, failed: false };
      }
      const batch: ParamDomain[] = [];
      for (let i = firstIndex; i < domains.length; i++) {
        const domain = domains[i];
        if (!domain) {
          break;
        }
        const narrows = declared.find(([name]) => name === domain.name)?.[1].narrow !== undefined;
        // A parameter without `narrow` has the same domain whatever is
        // chosen before it, so it can share a call with its predecessor.
        if (i > firstIndex && narrows) {
          break;
        }
        batch.push(domain);
      }

      const questions: Record<string, TurnQuestion> = {};
      const toAsk: ParamDomain[] = [];
      for (const domain of batch) {
        if (isEmptyDomain(domain)) {
          // Nothing legal to choose: let the validator say so.
          return { params: chosen, failed: false };
        }
        const forced = singleValue(domain);
        if (forced !== undefined) {
          chosen[domain.name] = forced;
          continue;
        }
        const question = toParamQuestion(
          domain,
          reminder(context, `${spec?.description ?? interactionId} ${domain.label}`)
        );
        if (question) {
          questions[`param_${domain.name}`] = question;
          toAsk.push(domain);
        }
      }
      if (toAsk.length === 0) {
        continue;
      }
      const response = await tryAsk(context, questions);
      if (!response) {
        return { params: chosen, failed: true };
      }
      paramsAskedOf = typeof response.model === 'string' ? response.model : undefined;
      for (const domain of toAsk) {
        const key = `param_${domain.name}`;
        const answer = answerOf(response, key);
        const raw: unknown = answer?.value;
        const tier = tierOf(response, key);
        const model = tier.model ?? response.model;
        const base = {
          key,
          purpose: 'param' as const,
          interaction: interactionId,
          param: domain.name,
          ...(typeof model === 'string' ? { model } : {}),
          ...(tier.tier === undefined ? {} : { tier: tier.tier }),
        };
        if (domain.kind === 'enum') {
          const options_ = domain.options.map((option) => option.id);
          const legal = inParamDomain(domain, raw);
          const probability =
            legal && answer?.type === 'choice' && typeof raw === 'string'
              ? answer.probabilities?.[raw]
              : undefined;
          asked.push({
            ...base,
            type: 'choice',
            options: options_,
            answer: legal ? raw : null,
            ...(typeof probability === 'number' ? { probability } : {}),
          });
          if (!legal) {
            if (typeof raw === 'string' || typeof raw === 'number') {
              chosen[domain.name] = raw;
            }
            return { params: chosen, failed: false };
          }
          chosen[domain.name] = raw;
        } else {
          const levels = (questions[key] as ScoreQuestion).criteria.map(Number);
          const value = typeof raw === 'number' ? fromScoreAnswer(domain, raw) : null;
          asked.push({ ...base, type: 'score', options: levels, answer: value });
          if (value === null) {
            return { params: chosen, failed: false };
          }
          chosen[domain.name] = value;
        }
      }
    }
    return { params: chosen, failed: false };
  };

  // --------------------------------------------------------------------
  // Decide, validate, commit
  // --------------------------------------------------------------------
  let accepted: TurnAttempt | undefined;
  let retries = 0;
  const excluded = new Set<Id>();

  const record = (
    source: TurnAttempt['source'],
    proposal: {
      readonly interactionId: unknown;
      readonly params?: unknown;
      readonly expectSeq?: number;
    },
    meta: Partial<Record<keyof TurnMetadataKeys, MetadataValue | undefined>>
  ): TurnAttempt => {
    const attempt = attempts.length;
    const result = engine.propose({ actorId, ...proposal }, metaOf({ ...meta, attempt }));
    const entry: TurnAttempt = {
      attempt,
      source,
      interaction: result.event.interaction,
      event: result.event,
    };
    attempts.push(entry);
    return entry;
  };
  const isAccepted = (entry: TurnAttempt) => entry.event.verdict.status === 'accepted';

  const first = engine.available(actorId);
  const routinePick = options.routine?.(first, engine.world());
  if (routinePick && typeof routinePick.interactionId === 'string') {
    const proposal = {
      interactionId: routinePick.interactionId,
      params: routinePick.params ?? {},
    };
    // Checked first so that a routine that is wrong about the world leaves
    // no trace and the model gets its turn.
    if (engine.validate({ actorId, ...proposal }).verdict.status === 'accepted') {
      const entry = record(
        'routine',
        { ...proposal, expectSeq: first.seq },
        { digest: context.digest }
      );
      accepted = isAccepted(entry) ? entry : undefined;
    }
  }

  let failed = false;
  while (!accepted && !failed) {
    const menu = engine.available(actorId);
    const offered = menu.interactions.filter((interaction) => !excluded.has(interaction.id));
    if (offered.length === 0) {
      break;
    }

    let source: TurnAttempt['source'] = 'single_option';
    let interactionId: unknown = offered[0]?.id;
    let model: string | undefined;
    let tier: number | undefined;
    let topProbability: number | undefined;

    if (offered.length > 1) {
      source = 'model';
      const question = toChoiceQuestion(
        { ...menu, interactions: offered },
        reminder(
          context,
          options.actionInstructions ??
            `Choose the one action ${labelOf(vocabulary, actorId)} takes now.`
        )
      );
      const response = question ? await tryAsk(context, { [ACTION_KEY]: question }) : null;
      if (!response) {
        failed = true;
        break;
      }
      const answer = answerOf(response, ACTION_KEY);
      const raw: unknown = answer?.value;
      const onMenu =
        typeof raw === 'string' && offered.some((interaction) => interaction.id === raw);
      const probability =
        onMenu && answer?.type === 'choice' ? answer.probabilities?.[raw] : undefined;
      const answeredBy = tierOf(response, ACTION_KEY);
      model = answeredBy.model ?? (typeof response.model === 'string' ? response.model : undefined);
      tier = answeredBy.tier;
      topProbability = typeof probability === 'number' ? probability : undefined;
      asked.push({
        key: ACTION_KEY,
        purpose: 'interaction',
        type: 'choice',
        options: offered.map((interaction) => interaction.id),
        answer: onMenu ? raw : null,
        ...(topProbability === undefined ? {} : { probability: topProbability }),
        ...(model === undefined ? {} : { model }),
        ...(tier === undefined ? {} : { tier }),
      });
      // An answer that is not on the menu is still proposed, so that the
      // engine rejects it and the log shows that it happened. Nothing of
      // it is stored: the event's `interaction` is null.
      interactionId = raw;
    }

    let params: Record<string, unknown> = {};
    if (typeof interactionId === 'string' && offered.some((i) => i.id === interactionId)) {
      paramsAskedOf = undefined;
      const before = asked.length;
      const chosen = await chooseParams(interactionId);
      if (chosen.failed) {
        failed = true;
        break;
      }
      params = chosen.params;
      if (source === 'single_option' && asked.length > before) {
        // The interaction was forced but its parameters were not.
        source = 'model';
        model = paramsAskedOf;
      }
    }

    const entry = record(
      source,
      { interactionId, params, expectSeq: menu.seq },
      { digest: context.digest, model, tier, topProbability }
    );
    if (isAccepted(entry)) {
      accepted = entry;
      break;
    }
    const verdict = entry.event.verdict;
    if (
      entry.event.interaction !== null &&
      !(verdict.status === 'rejected' && verdict.reason === 'stale_world')
    ) {
      excluded.add(entry.event.interaction);
    }
    if (retries >= maxRetries) {
      break;
    }
    retries += 1;
  }

  // --------------------------------------------------------------------
  // Fallback
  // --------------------------------------------------------------------
  let outcome: TurnResult['outcome'] = accepted ? 'committed' : 'none';
  if (!accepted && options.fallback !== undefined) {
    const pick: TurnPick =
      typeof options.fallback === 'string' ? { interactionId: options.fallback } : options.fallback;
    const entry = record(
      'fallback',
      { interactionId: pick.interactionId, params: pick.params ?? {} },
      { digest: context.digest, fallback: true }
    );
    if (isAccepted(entry)) {
      accepted = entry;
      outcome = 'fallback';
    }
  }

  // --------------------------------------------------------------------
  // Voice
  // --------------------------------------------------------------------
  const last: TurnAttempt | undefined = accepted ?? attempts[attempts.length - 1];
  let dialogue: string | undefined;
  let dialogueError: string | undefined;
  if (accepted && options.voice) {
    const committed: TurnAttempt = accepted;
    try {
      const line = await options.voice({
        actorId,
        ...(options.persona === undefined ? {} : { persona: options.persona }),
        event: committed.event,
        description: describeEvent(engine, committed.event),
        context,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      if (typeof line === 'string') {
        dialogue = line;
      } else {
        dialogueError = 'voice returned no text';
      }
    } catch (error) {
      dialogueError = messageOf(error);
    }
  }

  return {
    actorId,
    outcome,
    event: last?.event ?? null,
    verdict: last?.event.verdict ?? null,
    attempts,
    retries,
    modelUsed,
    digest: context.digest,
    asked,
    claims: claimRecords,
    ...(dialogue === undefined ? {} : { dialogue }),
    ...(dialogueError === undefined ? {} : { dialogueError }),
    ...(deciderError === undefined ? {} : { deciderError }),
    metadataSkipped: [...skipped].sort(),
    world: engine.world(),
  };
}
