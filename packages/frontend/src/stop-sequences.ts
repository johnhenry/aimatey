/**
 * The stop sequences of a client.
 *
 * @module
 */

/**
 * The value of `field` as a list, or an error that says what is wrong with it: a backend that
 * gets something else fails with an error that looks like its own.
 *
 * @throws {TypeError} When it is neither a string nor a list of strings
 */
export function stopSequencesOf(value: unknown, field: string): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value;
  }
  throw new TypeError(`${field} must be a string or a list of strings`);
}
