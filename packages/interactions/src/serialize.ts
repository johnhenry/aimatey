/**
 * Stable serialization: the same value always produces the same bytes.
 *
 * @module
 */

import { InteractionError } from './errors.js';

/**
 * JSON with object keys sorted (by UTF-16 code unit, the default sort) at
 * every level and no whitespace. `undefined` properties are omitted.
 * Anything JSON cannot round-trip exactly (non-finite numbers, functions,
 * symbols, bigints, class instances) throws rather than being coerced.
 */
export function stableStringify(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  switch (typeof value) {
    case 'number':
      if (!Number.isFinite(value)) {
        throw new InteractionError('not_serializable', 'non-finite number');
      }
      // -0 serializes as "0"; normalize so both spellings give the same bytes.
      return JSON.stringify(value === 0 ? 0 : value);
    case 'boolean':
    case 'string':
      return JSON.stringify(value);
    case 'object':
      break;
    default:
      throw new InteractionError('not_serializable', `cannot serialize a ${typeof value}`);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new InteractionError('not_serializable', 'cannot serialize a class instance');
  }
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    const item = record[key];
    if (item === undefined) {
      continue;
    }
    parts.push(`${JSON.stringify(key)}:${stableStringify(item)}`);
  }
  return `{${parts.join(',')}}`;
}

/** Recursively freeze plain data. Returns its argument. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value as Record<string, unknown>)) {
      deepFreeze(item);
    }
  }
  return value;
}
