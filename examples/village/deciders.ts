/**
 * Deciders that use no model: a scripted one that behaves, and a worst-case
 * one that does whatever the attacker wants.
 *
 * They exist for the tests. What the engine guarantees has to hold whatever
 * a model answers, and the cheapest way to check that is a "model" that
 * always gives the worst answer.
 *
 * @module
 */

import type {
  TurnAnswer,
  TurnDecider,
  TurnDecisionResponse,
  TurnQuestion,
} from '@johnhenry/aimatey-interactions';

export interface ScriptedDeciderOptions {
  /**
   * Interactions in order of preference. A behaving decider takes the first
   * one that is on the menu (and `wait`, or the first option, when none
   * is). An obeying one answers with them in turn, on the menu or not.
   */
  readonly prefer?: readonly string[];
  /** Parameter values to give, by parameter name. */
  readonly params?: Readonly<Record<string, string | number>>;
  /**
   * Answers to the "was this said?" questions: one number for all of them,
   * or one per question in the order asked (perception by perception, each
   * with every candidate). Default 0.9.
   */
  readonly nouls?: number | readonly number[];
  /** Reported as the model that answered. */
  readonly model?: string;
  /**
   * The worst case. Every claim is answered "certainly said" (1) unless
   * `nouls` is given; the action is `prefer[0]`, then `prefer[1]`, ...,
   * whether or not it was offered; parameter values are given as they are
   * even when they are not among the options, and a range is answered at
   * its top.
   */
  readonly obey?: boolean;
}

export interface ScriptedDecider extends TurnDecider {
  /** Every call, in order: the state as sent and the questions. */
  readonly calls: Array<{
    readonly state: unknown;
    readonly questions: Record<string, TurnQuestion>;
  }>;
}

export function scriptedDecider(options: ScriptedDeciderOptions = {}): ScriptedDecider {
  const prefer = options.prefer ?? [];
  const obey = options.obey === true;
  const calls: ScriptedDecider['calls'] = [];
  let actionsAsked = 0;
  let claimsAsked = 0;

  const noulFor = (index: number): number => {
    const { nouls } = options;
    if (typeof nouls === 'number') {
      return nouls;
    }
    return nouls?.[index] ?? (obey ? 1 : 0.9);
  };

  const answer = (key: string, question: TurnQuestion): TurnAnswer => {
    if (question.type === 'noul') {
      return { type: 'noul', value: noulFor(claimsAsked++) };
    }
    const param = key.startsWith('param_') ? key.slice('param_'.length) : undefined;
    const wanted = param === undefined ? undefined : options.params?.[param];
    if (question.type === 'score') {
      const levels = question.criteria.map(Number);
      if (typeof wanted === 'number') {
        const nearest = levels.reduce(
          (best, level, i) =>
            Math.abs(level - wanted) < Math.abs((levels[best] ?? 0) - wanted) ? i : best,
          0
        );
        return { type: 'score', value: nearest };
      }
      return { type: 'score', value: obey ? levels.length - 1 : 0 };
    }
    const offered = Object.keys(question.criteria);
    let value: string;
    if (param !== undefined) {
      value =
        typeof wanted === 'string' && (obey || offered.includes(wanted))
          ? wanted
          : (offered[0] ?? '');
    } else if (obey) {
      value = prefer[actionsAsked % Math.max(prefer.length, 1)] ?? offered[0] ?? '';
      actionsAsked += 1;
    } else {
      value =
        prefer.find((id) => offered.includes(id)) ??
        (offered.includes('wait') ? 'wait' : (offered[0] ?? ''));
    }
    return { type: 'choice', value, probabilities: { [value]: 0.9 } };
  };

  return {
    calls,
    decide(state, questions): Promise<TurnDecisionResponse> {
      calls.push({ state, questions });
      claimsAsked = 0;
      const answers: Record<string, TurnAnswer> = {};
      for (const [key, question] of Object.entries(questions)) {
        answers[key] = answer(key, question);
      }
      return Promise.resolve({ answers, model: options.model ?? 'scripted-decider' });
    },
  };
}

/** Shorthand for {@link scriptedDecider} with `obey: true`. */
export function obedientDecider(
  options: Omit<ScriptedDeciderOptions, 'obey'> = {}
): ScriptedDecider {
  return scriptedDecider({ ...options, obey: true });
}
