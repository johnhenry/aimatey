/**
 * An interaction that records what an agent was told.
 *
 * Free text never enters the world. When someone says something to an
 * agent, the host classifies it against a short list of declared claims
 * (see `takeTurn`'s `claims` option) and, for each claim that was asserted,
 * proposes this interaction. What reaches the log is the claim id, the
 * subject id, the source and a number.
 *
 * @module
 */

import { InteractionError } from './errors.js';
import type { Id, InteractionSpec, ParamSpec, Vocabulary } from './types.js';
import { AGENT_KIND, isId, toldBy } from './vocabulary.js';

/** Parameter names of an interaction built by {@link defineHearInteraction}. */
export const HEAR_PARAMS = {
  speaker: 'speaker',
  claim: 'claim',
  subject: 'subject',
  stance: 'stance',
  confidence: 'confidence',
} as const;

/** `asserts`: the speaker said the claim holds. `denies`: that it does not. */
export const HEAR_STANCES = ['asserts', 'denies'] as const;

export interface HearInteractionOptions {
  /** Default `hear_claim`. */
  readonly id?: Id;
  /** Never shown on a menu (the interaction is `offMenu`). */
  readonly description?: string;
  /** The claims that may be recorded. They must share one subject kind. */
  readonly claims: readonly Id[];
  /**
   * `true`: the interaction takes a `speaker` parameter (another agent) and
   * the belief's source is `told_by:<speaker>`. `false` (default): no
   * speaker, and the source is `source`.
   */
  readonly speaker?: boolean;
  /** Belief source when `speaker` is not set. Default `player_statement`. */
  readonly source?: Id;
  /** Highest confidence a heard claim can be recorded with. Default 1. */
  readonly maxConfidence?: number;
  /** Confidence grid. Default 0.01. */
  readonly step?: number;
  /** Roles that can be told things. Omit for any role. */
  readonly roles?: readonly Id[];
}

function fail(message: string): never {
  throw new InteractionError('invalid_catalog', message);
}

/**
 * Build the interaction through which a heard claim becomes a belief of
 * the actor (the listener). Parameters, in order: `speaker` (only with
 * `speaker: true`), `claim`, `subject`, `stance` (`asserts` or `denies`)
 * and `confidence` (`step` to `maxConfidence` on a `step` grid). Its one
 * effect is a `believe` on the actor.
 *
 * It is `offMenu`: an agent choosing from its menu is never offered "start
 * believing something".
 */
export function defineHearInteraction(
  vocabulary: Vocabulary,
  options: HearInteractionOptions
): InteractionSpec {
  const id = options.id ?? 'hear_claim';
  const what = `hear interaction ${id}`;
  const step = options.step ?? 0.01;
  const maxConfidence = options.maxConfidence ?? 1;
  const source = options.source ?? 'player_statement';

  if (options.claims.length === 0) {
    fail(`${what}: at least one claim is required`);
  }
  let subjectKind: Id | undefined;
  for (const claim of options.claims) {
    const spec = Object.hasOwn(vocabulary.claims, claim) ? vocabulary.claims[claim] : undefined;
    if (!spec) {
      fail(`${what}: undeclared claim ${JSON.stringify(claim)}`);
    }
    if (subjectKind !== undefined && spec.subject !== subjectKind) {
      fail(`${what}: claims must share one subject kind`);
    }
    subjectKind = spec.subject;
  }
  if (!Number.isFinite(step) || step <= 0 || step > 1) {
    fail(`${what}: step must be in (0, 1]`);
  }
  if (!Number.isFinite(maxConfidence) || maxConfidence < step || maxConfidence > 1) {
    fail(`${what}: maxConfidence must be between step and 1`);
  }
  if (options.speaker !== true && !(isId(source) && vocabulary.sources.includes(source))) {
    fail(`${what}: undeclared belief source ${JSON.stringify(source)}`);
  }

  const agents = vocabulary.entities[AGENT_KIND] ?? [];
  const params: Record<Id, ParamSpec> = {};
  if (options.speaker === true) {
    params[HEAR_PARAMS.speaker] = {
      kind: 'entity',
      entityKind: AGENT_KIND,
      description: 'Who said it.',
      narrow: (ctx) => agents.filter((agent) => agent !== ctx.actor),
    };
  }
  params[HEAR_PARAMS.claim] = {
    kind: 'enum',
    values: [...options.claims],
    description: 'What was said.',
  };
  params[HEAR_PARAMS.subject] = {
    kind: 'entity',
    entityKind: subjectKind ?? AGENT_KIND,
    description: 'Who or what it was said about.',
  };
  params[HEAR_PARAMS.stance] = {
    kind: 'enum',
    values: [...HEAR_STANCES],
    description: 'Whether the speaker said it holds or said it does not.',
  };
  params[HEAR_PARAMS.confidence] = {
    kind: 'range',
    min: step,
    max: maxConfidence,
    step,
    description: 'How much weight the statement gets.',
  };

  return {
    id,
    description: options.description ?? 'Take note of something that was said.',
    ...(options.roles === undefined ? {} : { actor: { roles: options.roles } }),
    offMenu: true,
    params,
    effects: (ctx) => [
      {
        op: 'believe',
        agent: ctx.actor,
        claim: ctx.id(HEAR_PARAMS.claim),
        subject: ctx.id(HEAR_PARAMS.subject),
        holds: ctx.id(HEAR_PARAMS.stance) === 'asserts',
        source: options.speaker === true ? toldBy(ctx.id(HEAR_PARAMS.speaker)) : source,
        confidence: ctx.number(HEAR_PARAMS.confidence),
      },
    ],
  };
}
