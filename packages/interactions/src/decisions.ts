/**
 * Shapes that turn resolver output into typed-decision questions.
 *
 * Nothing here calls a model. These functions only reshape a {@link Menu}
 * or a {@link ParamDomain} into the `choice` and `score` question objects
 * that `@johnhenry/aimatey-types` defines (`IRDecisionQuestion`), and map a
 * `score` answer back onto a legal parameter value. The question types are
 * restated structurally so this package needs no dependency.
 *
 * @module
 */

import type { Menu, ParamDomain } from './types.js';

/** Structurally identical to the `choice` variant of `IRDecisionQuestion`. */
export interface ChoiceQuestion {
  readonly type: 'choice';
  readonly instructions: string;
  /** Option id to the text describing it. */
  readonly criteria: Record<string, string>;
}

/** Structurally identical to the `score` variant of `IRDecisionQuestion`. */
export interface ScoreQuestion {
  readonly type: 'score';
  readonly instructions: string;
  /** Ordered levels, low to high. */
  readonly criteria: readonly string[];
}

/** The most levels a `score` question takes. */
export const MAX_SCORE_LEVELS = 10;

/**
 * "Which interaction?" as a `choice` question: one option per available
 * interaction, keyed by interaction id. Returns `null` for an empty menu.
 */
export function toChoiceQuestion(
  menu: Menu,
  instructions = 'Choose one action.'
): ChoiceQuestion | null {
  if (menu.interactions.length === 0) {
    return null;
  }
  const criteria: Record<string, string> = {};
  for (const interaction of menu.interactions) {
    criteria[interaction.id] = interaction.label;
  }
  return { type: 'choice', instructions, criteria };
}

/**
 * The numeric values a range parameter is offered at: every grid point when
 * there are at most `maxLevels`, otherwise `maxLevels` grid points spread
 * evenly from `min` to `max`. Empty for an empty domain.
 */
export function scoreLevels(
  domain: Extract<ParamDomain, { kind: 'range' }>,
  maxLevels = MAX_SCORE_LEVELS
): readonly number[] {
  if (domain.min > domain.max) {
    return [];
  }
  const points = Math.round((domain.max - domain.min) / domain.step) + 1;
  const count = Math.max(1, Math.min(points, Math.floor(maxLevels)));
  const levels: number[] = [];
  for (let i = 0; i < count; i++) {
    const index = count === 1 ? 0 : Math.round((i * (points - 1)) / (count - 1));
    levels.push(Number((domain.min + index * domain.step).toFixed(10)));
  }
  return levels;
}

/**
 * One parameter as a question: an enum parameter becomes `choice`, a range
 * parameter becomes `score` over {@link scoreLevels}. Returns `null` when
 * there is nothing to ask: an empty domain, or a range with a single legal
 * value (a `score` question needs at least two levels).
 */
export function toParamQuestion(
  domain: ParamDomain,
  instructions: string = domain.label
): ChoiceQuestion | ScoreQuestion | null {
  if (domain.kind === 'enum') {
    if (domain.options.length === 0) {
      return null;
    }
    const criteria: Record<string, string> = {};
    for (const option of domain.options) {
      criteria[option.id] = option.label;
    }
    return { type: 'choice', instructions, criteria };
  }
  const levels = scoreLevels(domain);
  if (levels.length < 2) {
    return null;
  }
  return { type: 'score', instructions, criteria: levels.map((level) => String(level)) };
}

/**
 * Map a `score` answer (an index into the levels, possibly fractional) to a
 * legal value of the range parameter: out-of-range indexes are clamped,
 * fractional ones are interpolated between neighbouring levels and snapped
 * to the grid. Returns `null` for an empty domain or a non-finite answer.
 */
export function fromScoreAnswer(
  domain: Extract<ParamDomain, { kind: 'range' }>,
  answer: number,
  maxLevels = MAX_SCORE_LEVELS
): number | null {
  const levels = scoreLevels(domain, maxLevels);
  const first = levels[0];
  if (first === undefined || typeof answer !== 'number' || !Number.isFinite(answer)) {
    return null;
  }
  const index = Math.min(Math.max(answer, 0), levels.length - 1);
  const below = levels[Math.floor(index)] ?? first;
  const above = levels[Math.ceil(index)] ?? below;
  const exact = below + (above - below) * (index - Math.floor(index));
  const steps = Math.round((exact - domain.min) / domain.step);
  const snapped = Number((domain.min + steps * domain.step).toFixed(10));
  return Math.min(Math.max(snapped, domain.min), domain.max);
}
