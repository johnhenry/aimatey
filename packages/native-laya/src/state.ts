/**
 * Opt-in state handling shared by both Laya backends (#284): writing an
 * object state as prose, and refusing a request that is over the token
 * budget. Pure and dependency-light, so the browser entry (`./js.ts`) can
 * import it without pulling in the ONNX one.
 *
 * @module
 */

import type { IRWarning } from '@johnhenry/aimatey-types';
import { ErrorCode, ValidationError } from '@johnhenry/aimatey-errors';

/** Options both Laya backends take. Leaving them out keeps the default behaviour. */
export interface LayaStateOptions {
  /**
   * How an object or array state reaches the model. A string state is
   * always sent as given.
   *
   * - `'json'` (default): as the caller passed it; the runtime sends it as
   *   JSON text. Nested JSON gets a `request-advisory` warning.
   * - `'prose'`: rewritten as short sentences ({@link stateToProse}), and
   *   reported with an `info` warning. Laya reads prose better than nested
   *   JSON, but it also follows instructions planted in the state far more
   *   often: do not use this with untrusted text. See the readme.
   */
  readonly stateFormat?: 'json' | 'prose';
  /**
   * What to do when a question, its options and the state exceed the token
   * budget they share.
   *
   * - `'warn'` (default): run anyway, with a `token-limit-exceeded` warning.
   * - `'reject'`: throw a `ValidationError` (`CONTEXT_LENGTH_EXCEEDED`)
   *   without running the model. Where the runtime does not expose its
   *   tokenizer the check is a length estimate, so a request near the limit
   *   can still get through, and an unusual one that fits can be refused.
   */
  readonly onOverBudget?: 'warn' | 'reject';
}

/** `trustLevel` and `trust_level` both read "trust level". */
function humanize(key: string): string {
  return key
    .replace(
      /([a-z0-9])([A-Z])([a-z])/g,
      (_, a: string, b: string, c: string) => `${a} ${b.toLowerCase()}${c}`
    )
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
}

/** A value with no parts: its text, or undefined for an object or array. */
function scalarText(value: unknown): string | undefined {
  switch (typeof value) {
    case 'string':
      return value.trim() === '' ? 'empty' : value.trim();
    case 'boolean':
      return value ? 'yes' : 'no';
    case 'number':
    case 'bigint':
      return String(value);
    default:
      return value === null ? 'none' : undefined;
  }
}

/** Left out, as `JSON.stringify` leaves them out of an object. */
const isOmitted = (value: unknown): boolean =>
  value === undefined || typeof value === 'function' || typeof value === 'symbol';

/**
 * Write a state as sentences, one per value: `{ npc: { role: 'guard' },
 * tags: ['a', 'b'] }` becomes `npc role: guard. tags: a; b.` Nothing is
 * dropped except what JSON drops too (`undefined`, functions, symbols).
 * Text values are copied as they are, without quoting or escaping. Throws a
 * `ValidationError` for a state that contains itself.
 */
export function stateToProse(state: unknown, backend = 'laya-backend'): string {
  const sentences: string[] = [];
  const ancestors = new Set<object>();

  const say = (path: readonly string[], text: string): void => {
    const sentence = path.length > 0 ? `${path.join(' ')}: ${text}` : text;
    sentences.push(/[.!?]["')\]]?$/.test(sentence) ? sentence : `${sentence}.`);
  };

  const visit = (input: unknown, path: readonly string[]): void => {
    const toJSON = (input as { toJSON?: unknown } | null | undefined)?.toJSON;
    const value: unknown =
      typeof toJSON === 'function' ? (toJSON as (key: string) => unknown).call(input, '') : input;
    if (isOmitted(value)) {
      return;
    }
    const scalar = scalarText(value);
    if (scalar !== undefined) {
      say(path, scalar);
      return;
    }

    const node = value as object;
    if (ancestors.has(node)) {
      throw new ValidationError({
        code: ErrorCode.INVALID_REQUEST,
        message: 'The state contains itself, so it cannot be written as prose.',
        validationDetails: [{ field: 'state', value: undefined, reason: 'circular reference' }],
        provenance: { backend },
      });
    }
    ancestors.add(node);
    if (Array.isArray(node)) {
      const items = (node as unknown[]).map((item) => (isOmitted(item) ? null : item));
      const texts = items.map(scalarText);
      if (items.length === 0) {
        say(path, 'none');
      } else if (texts.every((text) => text !== undefined)) {
        say(path, texts.join('; '));
      } else {
        items.forEach((item, i) => visit(item, [...path, String(i + 1)]));
      }
    } else {
      const entries = Object.entries(node).filter(([, child]) => !isOmitted(child));
      if (entries.length === 0) {
        say(path, 'none');
      }
      for (const [key, child] of entries) {
        visit(child, [...path, humanize(key)]);
      }
    }
    ancestors.delete(node);
  };

  visit(state, []);
  return sentences.join(' ');
}

/** The state to send under `stateFormat`, and the warning that says it was rewritten. */
export function formatState(
  state: unknown,
  stateFormat: LayaStateOptions['stateFormat'],
  source: string
): { state: unknown; warnings: IRWarning[] } {
  if (stateFormat !== 'prose' || typeof state !== 'object' || state === null) {
    return { state, warnings: [] };
  }
  return {
    state: stateToProse(state, source),
    warnings: [
      {
        category: 'parameter-normalized',
        severity: 'info',
        message:
          "The object state was rewritten as prose (stateFormat: 'prose'). Laya follows instructions " +
          'planted in a prose state more often than in JSON; do not rely on it with untrusted text.',
        field: 'state',
        source,
      },
    ],
  };
}

/** The error `onOverBudget: 'reject'` throws. `what` names the part that is over `budget` tokens. */
export function overBudgetError(what: string, budget: number, backend: string): ValidationError {
  const reason = `${what} over the ${budget}-token budget that a question, its options and the state share`;
  return new ValidationError({
    code: ErrorCode.CONTEXT_LENGTH_EXCEEDED,
    message:
      `Laya was not run: ${reason} (onOverBudget: 'reject'). ` +
      'Shorten the state or the options.',
    validationDetails: [{ field: 'state', value: undefined, reason }],
    provenance: { backend },
  });
}
