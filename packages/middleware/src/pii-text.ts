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
      const changed = isJSON(value, /^\s*[[{"]/) ? mapJSONStrings(value, change) : change(value);
      if (changed !== value) {
        result += json.slice(copied, start) + JSON.stringify(changed);
        copied = end + 1;
      }
    }
    start = json.indexOf('"', end + 1);
  }
  return result + json.slice(copied);
}

function isJSON(text: string, start: RegExp): boolean {
  if (!start.test(text)) {
    return false;
  }
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Apply `change` to a text in the result of a tool: to all of it, or to the strings in JSON. */
export function mapToolText(text: string, change: Change): string {
  return isJSON(text, /^\s*[[{"\d-]/) ? mapJSONStrings(text, change) : change(text);
}

/** `\n` before an address in text with escapes, such as code or cut JSON, is no part of it. */
const EMAIL =
  /(?:(?<=\\[nrt])|(?<![\w.%+-]|\\(?=[nrt])))[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}\b/g;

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
