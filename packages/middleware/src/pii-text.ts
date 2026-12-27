/**
 * Where to look for PII in the result of a tool.
 *
 * Results are mostly data: a Unix time or an id has the form of a phone number, and a change
 * inside JSON can break it. So in JSON only the values that are strings are looked at, never keys
 * or numbers, and all other characters stay as they are. The patterns for results are stricter too.
 *
 * @module
 */

type Change = (text: string) => string;

/** The index of the quote that ends the string literal starting at `start`. */
function endOfString(json: string, start: number): number {
  let end = start;
  for (;;) {
    end = json.indexOf('"', end + 1);
    let slashes = 0;
    while (json[end - 1 - slashes] === '\\') {
      slashes++;
    }
    if (slashes % 2 === 0) {
      return end;
    }
  }
}

/** Apply `change` to the values in valid JSON that are strings. No regular expression over it all. */
function mapJSONStrings(json: string, change: Change): string {
  let result = '';
  let copied = 0;
  let start = json.indexOf('"');
  while (start >= 0) {
    const end = endOfString(json, start);
    let next = end + 1;
    while (next < json.length && json.charCodeAt(next) <= 32) {
      next++;
    }
    if (json[next] !== ':') {
      const value = JSON.parse(json.slice(start, end + 1)) as string;
      // JSON in a string, as some tools give, is JSON too. A number in one is a text.
      const changed = mapJSONOrLines(value, change);
      if (changed !== value) {
        result += json.slice(copied, start) + JSON.stringify(changed);
        copied = end + 1;
      }
    }
    start = json.indexOf('"', end + 1);
  }
  return result + json.slice(copied);
}

const OBJECT_OR_ARRAY = /^\s*(?:\{\s*["}]|\[\s*[[{"\d\-tfn\]])/;
const STRING = /^\s*"/;
const NUMBER = /^\s*[\d-]/;

function isJSON(text: string, start: RegExp): boolean {
  // A failed parse is slow, and a log has many lines, so first a look at both ends
  if (!start.test(text) || (start === OBJECT_OR_ARRAY && !/[\]}]/.test(text.trimEnd().slice(-1)))) {
    return false;
  }
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const mapJSONOrLines = (text: string, change: Change): string =>
  isJSON(text, OBJECT_OR_ARRAY) || isJSON(text, STRING)
    ? mapJSONStrings(text, change)
    : mapLines(text, change);

/**
 * For text that is not JSON as a whole: JSON in one line, also after `data: `, and in a fenced
 * block is JSON still. The text around it is changed in one piece.
 */
function mapLines(text: string, change: Change): string {
  const lines = text.split('\n');
  const result: string[] = [];
  let other: string[] = [];
  const addJSON = (before: string, json: string) => {
    if (other.length > 0) {
      result.push(change(other.join('\n')));
      other = [];
    }
    result.push(before + mapJSONStrings(json, change));
  };
  // Each line is looked at once for a fence, so many fences without an end cost nothing
  const fences = lines.flatMap((line, i) => (/^\s*```/.test(line) ? [i] : []));
  let nextFence = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i === fences[nextFence]) {
      nextFence++;
      other.push(line);
      const end = fences[nextFence];
      const block = end === undefined ? '' : lines.slice(i + 1, end).join('\n');
      if (isJSON(block, OBJECT_OR_ARRAY)) {
        addJSON('', block);
        i = end! - 1;
      }
      continue;
    }
    const before = /^\s*data:/.exec(line)?.[0] ?? '';
    const json = line.slice(before.length);
    if (isJSON(json, OBJECT_OR_ARRAY)) {
      addJSON(before, json);
    } else {
      other.push(line);
    }
  }
  if (other.length > 0) {
    result.push(change(other.join('\n')));
  }
  return result.join('\n');
}

/** Apply `change` to a text in the result of a tool: to all of it, or to the strings in JSON. */
export function mapToolText(text: string, change: Change): string {
  // A number alone is JSON
  return isJSON(text, NUMBER) ? text : mapJSONOrLines(text, change);
}

/**
 * `\n` or `\u003c` before an address in text with escapes, such as code or cut JSON, is no part of
 * it, and `\u0040` is an `@`.
 */
const EMAIL =
  /(?:(?<=\\(?:[nrt]|u[\da-fA-F]{4}))|(?<![\w.%+-]|\\(?=[nrt]|u[\da-fA-F]{4})))[A-Za-z0-9._%+-]+(?:@|\\u0040)[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}\b/g;

/**
 * With a separator or a `+`, on one line, and not a part of a longer number. `123.4567890` and
 * two columns of numbers have only one separator, so without a `-` it needs two.
 */
const PHONE =
  /(?<!\w|\d[-.])(?:\+1[-. ]?|1[-. ])?(?:\(\d{3}\)[-. ]?\d{3}[-. ]?\d{4}|\d{3}[-. ]\d{3}[-. ]\d{4}|\d{3}-\d{7}|\d{6}-\d{4}|(?<=\+1[-. ]?)\d{10})(?![-.]?\d|\w)/g;

/** On one line, and not the decimals of a number. */
const CREDIT_CARD = /(?<!\w|\d\.)\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g;

/**
 * The patterns for the results of tools: stricter ones in the place of the defaults. Patterns of
 * the caller stay.
 */
export function toolPatterns(
  patterns: Record<string, RegExp>,
  defaults: Record<string, RegExp>
): Record<string, RegExp> {
  const strict = new Map([
    [defaults.email, EMAIL],
    [defaults.phone, PHONE],
    [defaults.creditCard, CREDIT_CARD],
  ]);
  return Object.fromEntries(
    Object.entries(patterns).map(([type, pattern]) => [type, strict.get(pattern) ?? pattern])
  );
}
