/**
 * `fetch` for requests that carry credentials, and the one place where text of
 * the runtime or the provider becomes an error.
 *
 * The runtime's own errors quote what they were given: Node the whole header
 * value or URL it cannot use, Bun and Deno the URL of any request that fails.
 * Providers quote the key they refuse. The adapters put that text in the errors
 * and stream chunks they return, so a key ends up in logs.
 *
 * - {@link safeFetch}: errors of the runtime keep only the scheme and host of
 *   the URL.
 * - {@link httpError}: the error for an answer that is not ok.
 * - {@link redactorOf}: for text of the provider in any other error or warning.
 *
 * Errors are classified by what the provider really said, and only then is the
 * text cleaned. In JSON only strings are cleaned, after parsing.
 *
 * Internal to the package: not exported from the index.
 *
 * @module
 */

import { createErrorFromHttpResponse, type AdapterError } from '@johnhenry/aimatey-errors';
import { ErrorCode, type ErrorProvenance } from '@johnhenry/aimatey-types';

type HeaderMap = Record<string, string>;

/**
 * Throw a `TypeError` that names the header, never its value, if the runtime
 * would refuse one of these headers.
 */
export function assertSafeHeaders(headers: HeaderMap | undefined): void {
  for (const [name, value] of Object.entries(headers ?? {})) {
    try {
      new Headers([[name, value]]);
    } catch {
      // A key in the wrong place can also be the name.
      const label = /^[a-z][a-z-]{0,39}$/i.test(name) ? `The "${name}" header` : 'A custom header';
      // No `cause`: the original message holds the value.
      throw new TypeError(
        `${label} cannot be sent: it contains a character that HTTP headers do not allow, such as a line break. Check the API key and custom headers.`
      );
    }
  }
}

// ============================================================================
// Finding secrets in a text
// ============================================================================

const REDACTED = '[REDACTED]';
const LEFT_OUT = '[left out: it could not be checked for credentials]';

/** Shorter values are only matched as part of the URL: "v1" is also a word. */
const MIN_LENGTH = 6;
/** This much of a long secret is enough to recognize it, also when it is cut off. */
const MAX_PATTERN = 256;
/** Longer text of a provider is cut. Errors keep a few thousand characters. */
const MAX_TEXT = 100_000;
/** How much of the strings in one JSON body is checked; the rest is left out. */
const MAX_JSON_TEXT = 4_000_000;
/** From this many secrets, look them up by their first characters. */
const MANY_SECRETS = 32;

/** Lower case, with the same length, so that positions stay valid. */
function fold(text: string): string {
  const lower = text.toLowerCase();
  return lower.length === text.length
    ? lower
    : text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

interface Secret {
  readonly text: string;
  readonly replacement: string;
}

/**
 * Plain string search for a set of secrets, in any letter case. No regular
 * expression is made from them: engines limit its size, and the error for one
 * that is too large quotes it.
 */
class Secrets {
  private readonly all: Secret[];
  private readonly shortest: number;
  private index: Map<string, Map<number, Map<string, Secret[]>>> | undefined;

  constructor(texts: ReadonlyMap<string, string>) {
    this.all = [...texts].map(([text, replacement]) => ({ text: fold(text), replacement }));
    this.shortest = this.all.reduce((least, { text }) => Math.min(least, text.length), MAX_PATTERN);
  }

  /** Where the secrets are: `[start, end, replacement]`, unordered. */
  private find(text: string): Array<[number, number, string]> {
    const found: Array<[number, number, string]> = [];
    if (text.length < this.shortest) {
      return found;
    }
    const folded = fold(text);
    /** The secret starts at `start`. Returns where it, or what is there of it, ends. */
    const add = (secret: Secret, start: number): number => {
      let end = start + Math.min(secret.text.length, MAX_PATTERN);
      while (
        end - start < secret.text.length &&
        end < folded.length &&
        folded[end] === secret.text[end - start]
      ) {
        end++;
      }
      found.push([start, end, secret.replacement]);
      return end;
    };
    const search = (secret: Secret) => {
      const pattern = secret.text.slice(0, MAX_PATTERN);
      for (let at = folded.indexOf(pattern); at >= 0; ) {
        at = folded.indexOf(pattern, add(secret, at));
      }
    };
    if (this.all.length <= MANY_SECRETS) {
      this.all.forEach(search);
      return found;
    }

    this.all.filter((secret) => secret.text.length < MIN_LENGTH).forEach(search);
    this.index ??= this.buildIndex();
    const ends = new Map<Secret, number>();
    for (let at = 0; at + MIN_LENGTH <= folded.length; at++) {
      const byLength = this.index.get(folded.slice(at, at + MIN_LENGTH));
      for (const [length, byPattern] of byLength ?? []) {
        for (const secret of byPattern.get(folded.slice(at, at + length)) ?? []) {
          if (at >= (ends.get(secret) ?? 0)) {
            ends.set(secret, add(secret, at));
          }
        }
      }
    }
    return found;
  }

  /** The secrets by their first characters, the length of their pattern and the pattern. */
  private buildIndex(): Map<string, Map<number, Map<string, Secret[]>>> {
    const index = new Map<string, Map<number, Map<string, Secret[]>>>();
    for (const secret of this.all) {
      const pattern = secret.text.slice(0, MAX_PATTERN);
      const start = pattern.slice(0, MIN_LENGTH);
      if (start.length < MIN_LENGTH) {
        continue;
      }
      const byLength = index.get(start) ?? new Map<number, Map<string, Secret[]>>();
      const byPattern = byLength.get(pattern.length) ?? new Map<string, Secret[]>();
      const secrets = byPattern.get(pattern) ?? [];
      secrets.push(secret);
      byPattern.set(pattern, secrets);
      byLength.set(pattern.length, byPattern);
      index.set(start, byLength);
    }
    return index;
  }

  isIn(text: string): boolean {
    return this.find(text).length > 0;
  }

  /** `text` without the secrets, and not longer than {@link MAX_TEXT}. */
  remove(text: string): string {
    const cut = text.length > MAX_TEXT;
    // Look a bit further, so that a secret across the end is recognized.
    const source = cut ? text.slice(0, MAX_TEXT + MAX_PATTERN) : text;
    const limit = cut ? MAX_TEXT : text.length;
    let result = '';
    let done = 0;
    for (const [start, end, replacement] of this.find(source).sort(
      ([a, aEnd], [b, bEnd]) => a - b || bEnd - aEnd
    )) {
      if (start >= limit) {
        break;
      }
      if (start >= done) {
        result += source.slice(done, start) + replacement;
      }
      done = Math.max(done, end);
    }
    return cut || done > 0 ? result + source.slice(done, Math.max(done, limit)) : text;
  }
}

// ============================================================================
// What is secret about a request
// ============================================================================

const CREDENTIAL_NAME =
  /auth|key|token|secret|cookie|passw|credential|signature|assertion|bearer|bypass|hmac|jwt|access-?code|(^|[-_])(pass|pat|pwd|sas|sid|sig)([-_]|$)|session([-_]?id)?$/i;
/** Query parameters whose values are no secret and help in an error. */
const PUBLIC_PARAMETER = /^(after_id|alt|api-version|limit|pageSize|pageToken|version)$/i;
/** What people configure when a server needs no key; ordinary words in an error. */
const DUMMY_KEY =
  /^(anything|api-?key|dummy|empty|fake|key|lm-?studio|local(host)?|no-?key|none|not-?(needed|required|used)|null|ollama|placeholder|string|test|undefined|unused|vllm)$/i;

/** What to take out of errors about one request. */
interface Sensitive {
  /** The credentials. For text from the provider. */
  readonly credentials: Secrets;
  /** The credentials and the URL. For errors of the runtime. */
  readonly all: Secrets;
  /**
   * Set if no message of the runtime can be trusted, because the URL parser and
   * the user disagree about what is what: the text to use instead.
   */
  readonly notice?: string;
}

const NOT_HTTP =
  'The request failed. Check the `baseURL` option: it is not a valid HTTP URL, so the details are left out, as they can quote a password in it. It must start with http:// or https://, and characters such as / ? # @ % in a user name or password must be percent-encoded.';
/** `https://to/ken@host` is a request to the host `to`. */
const AT_AFTER_HOST =
  'The request failed. The details are left out because they can quote a password: the `baseURL` option has an "@" after its host. If it is part of a user name or password, percent-encode the characters / ? # @ % there.';

/** The URL, or undefined if it is not one that `fetch` can request over HTTP. */
function parseURL(url: string): URL | undefined {
  try {
    // In a browser, a base URL can be relative to the page.
    const parsed = new URL(url, globalThis.location?.href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** `text` as written, percent-decoded, percent-encoded and as in a JSON string. */
function spellings(text: string): string[] {
  const json = JSON.stringify(text).slice(1, -1);
  const all = [text, text.replace(/[\t\n\r]/g, ''), json, json.replaceAll('/', '\\/')];
  for (const convert of [decodeURIComponent, encodeURIComponent, encodeURI]) {
    try {
      all.push(convert(text));
    } catch {
      // Not valid percent-encoding, or a lone surrogate.
    }
  }
  return all;
}

function toBase64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text.slice(0, 8000))));
}

type Add = (text: string, replacement?: string, minLength?: number) => void;

function addHeader(add: Add, name: string, value: string): void {
  const text = value.trim();
  const [scheme = '', ...params] = text.split(/\s+/);
  if (DUMMY_KEY.test(params.length > 0 ? params.join(' ') : scheme)) {
    return;
  }
  add(text);
  if (/cookie/i.test(name)) {
    for (const pair of text.split(';')) {
      add(pair.trim());
      add(pair.replace(/^[^=]*=/, '').trim());
    }
    return;
  }
  if (params.length === 0) {
    return;
  }
  add(params.join(' '));
  if (/^basic$/i.test(scheme)) {
    try {
      const decoded = atob(params[0]!);
      add(decoded);
      add(decoded.replace(/^[^:]*:/, ''));
    } catch {
      // Not base64.
    }
  } else if (!/^bearer$/i.test(scheme)) {
    // `Digest a="b", c="d"`, or the parts of an AWS signature.
    for (const part of params.join(' ').split(/[\s,]+/)) {
      const [, key = '', quoted = ''] = /^([\w-]+)=(.*)$/s.exec(part) ?? [];
      if (key !== 'SignedHeaders') {
        add(quoted.replace(/^"|"$/g, ''));
        add(key === 'Credential' ? quoted.replace(/\/.*$/s, '') : '');
      }
    }
  }
}

function addUserinfo(add: Add, configured: string, parsed: URL | undefined, odd: boolean): void {
  // As written: all before the last `@`. If that is not where the URL parser
  // found it, every part of it can be the secret.
  const written = configured.replace(/^\s*([a-z][a-z0-9+.-]*:)?[/\\]*/i, '');
  const userinfo = written.slice(0, Math.max(0, written.lastIndexOf('@')));
  add(userinfo);
  if (odd) {
    userinfo.split(/[/?#@:\\]+/).forEach((part) => add(part));
  } else {
    add(userinfo.replace(/^[^:]*:/, ''));
  }
  if (parsed?.username || parsed?.password) {
    const { username, password } = parsed;
    add(password || username);
    add(`${username}:${password}`);
    add(`//${username}${password && `:${password}`}@`, `//${REDACTED}@`);
    // Deno sends them as basic authentication.
    add(toBase64(`${username}:${password}`));
    try {
      add(toBase64(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`));
    } catch {
      // Not valid percent-encoding.
    }
  }
}

function addQueryAndFragment(add: Add, url: string): void {
  const [, query = ''] = /^[^?#]*\?([^#]*)/.exec(url) ?? [];
  let secret = false;
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=');
    const name = at < 0 ? pair : pair.slice(0, at);
    if (pair && !PUBLIC_PARAMETER.test(name)) {
      secret = true;
      const value = at < 0 ? name : pair.slice(at + 1);
      add(value);
      add(value.replaceAll('+', ' '));
    }
  }
  if (secret) {
    add(`?${query}`, `?${REDACTED}`, 2);
  }
  const [, fragment = ''] = /#(.*)$/s.exec(url) ?? [];
  for (const part of [fragment, ...fragment.split(/[#?&]/)]) {
    add(part);
    add(part.replace(/^[^=]*=/, ''));
  }
}

function sensitiveOf(url: string, headers: HeaderMap | undefined, baseURL = url): Sensitive {
  const texts = new Map<string, string>();
  const add: Add = (text, replacement = REDACTED, minLength = MIN_LENGTH) => {
    for (const spelling of text ? spellings(text) : []) {
      if (spelling.length >= minLength) {
        texts.set(spelling, replacement);
      }
    }
  };

  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value === 'string' && CREDENTIAL_NAME.test(name)) {
      addHeader(add, name, value);
    }
  }

  // Only what was configured can be written wrong. An adapter's own path can
  // hold an `@` (`/run/@cf/...`).
  const base = parseURL(baseURL);
  const afterHost = base ? base.pathname + base.search + base.hash : '';
  // Changing a query (`searchParams.set`) encodes the `@` in it.
  const odd = !base || /@|%40/.test(afterHost);
  addUserinfo(add, baseURL, base, odd);
  const parsed = parseURL(url);
  // The value of a query in the base URL is also known without the adapter's path.
  for (const text of [baseURL, base?.href, url, parsed?.href]) {
    addQueryAndFragment(add, text ?? '');
  }
  const credentials = new Secrets(texts);

  const safe = parsed && !odd ? `${parsed.protocol}//${parsed.host}` : REDACTED;
  add(url, safe);
  add(baseURL, safe);
  if (parsed) {
    add(parsed.href, safe);
    // Deno leaves out the user name and password.
    add(`${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`, safe);
    add(parsed.pathname + parsed.search);
    add(parsed.pathname);
  }
  return {
    credentials,
    all: new Secrets(texts),
    ...(odd && { notice: base ? AT_AFTER_HOST : NOT_HTTP }),
  };
}

/** `new URL(url)`, with an error that does not quote the URL. */
export function safeURL(url: string): URL {
  try {
    return new URL(url);
  } catch (error) {
    const { code } = error as { code?: string };
    const failure = Object.assign(new TypeError(NOT_HTTP), code !== undefined && { code });
    // As when `fetch` gets this address
    connectionErrors.set(failure, ErrorCode.NETWORK_ERROR);
    throw failure;
  }
}

// ============================================================================
// Errors of the runtime
// ============================================================================

/** Read a property; `undefined` if its getter throws. */
function read(value: object, key: PropertyKey): unknown {
  try {
    return (value as Record<PropertyKey, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** How many values {@link someText} looks at. Messages and causes come first. */
const MAX_SCANNED_VALUES = 10_000;

/** Whether `test` holds for a text of this error, in any property at any level. */
function someText(error: unknown, test: (text: string) => boolean): boolean {
  const first: unknown[] = [error];
  const rest: unknown[] = [];
  const seen = new Set<unknown>();
  const push = (values: Iterable<unknown>) => {
    for (const value of values) {
      if (first.length + rest.length >= MAX_SCANNED_VALUES) {
        return;
      }
      (typeof value === 'string' || value instanceof Error ? first : rest).push(value);
    }
  };
  for (let i = 0, j = 0; i < first.length || j < rest.length; ) {
    const value = i < first.length ? first[i++] : rest[j++];
    if (typeof value === 'string') {
      if (test(value)) {
        return true;
      }
      continue;
    }
    if (
      typeof value !== 'object' ||
      value === null ||
      seen.has(value) ||
      ArrayBuffer.isView(value)
    ) {
      continue;
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        push(value);
        continue;
      }
      if (value instanceof URL) {
        push([value.href]);
      } else if (value instanceof Map || value instanceof Set || value instanceof Headers) {
        push(value);
      }
      // Own properties, also hidden ones (Node's `input`, Bun's `path`), and
      // getters of its class (the message of a `DOMException`).
      for (
        let level: object | null = value;
        level && level !== Object.prototype;
        level = Object.getPrototypeOf(level) as object | null
      ) {
        for (const key of Reflect.ownKeys(level)) {
          if (level === value || Object.getOwnPropertyDescriptor(level, key)?.get) {
            push([read(value, key)]);
          }
        }
      }
    } catch {
      // Something that cannot be inspected (a revoked proxy).
    }
  }
  return false;
}

/** Messages of the runtime that quote nothing. */
const HARMLESS_MESSAGE =
  /^(fetch failed|terminated|(this|the) operation (was aborted|timed out)( due to timeout)?\.?|unable to connect\. is the computer able to access the url\?|the signal has been aborted)$/i;

/** A copy of an error with only its standard properties, without the secrets. */
function rebuild(source: unknown, sensitive: Sensitive, depth = 0): Error {
  const clean = (text: string) => sensitive.all.remove(text);
  const from: object = typeof source === 'object' && source !== null ? source : {};
  const given = from === source ? read(from, 'message') : source;
  const text = typeof given === 'string' ? given : 'Unknown error';
  const message =
    sensitive.notice !== undefined && !HARMLESS_MESSAGE.test(text) ? sensitive.notice : clean(text);
  const name = read(from, 'name');

  if (typeof DOMException !== 'undefined' && source instanceof DOMException) {
    // Its name and code are read-only; this sets both.
    return new DOMException(message, clean(String(name)));
  }
  const errors = read(from, 'errors');
  let copy: Error;
  if (source instanceof AggregateError && Array.isArray(errors) && depth < 5) {
    const copies = errors.slice(0, 20).map((error) => rebuild(error, sensitive, depth + 1));
    copy = new AggregateError(copies, message);
  } else if (source instanceof TypeError) {
    copy = new TypeError(message);
  } else if (source instanceof SyntaxError) {
    copy = new SyntaxError(message);
  } else {
    copy = new Error(message);
  }
  const hidden = (key: string, value: unknown) =>
    Object.defineProperty(copy, key, { value, configurable: true, writable: true });

  if (typeof name === 'string' && name !== copy.name) {
    hidden('name', clean(name));
  }
  const kept = ['code', 'errno', 'syscall', 'status', 'isRetryable'];
  if (sensitive.notice === undefined) {
    kept.push('path', 'hostname', 'address', 'port');
  }
  for (const key of kept) {
    const value = read(from, key);
    if (['string', 'number', 'boolean'].includes(typeof value)) {
      Object.assign(copy, { [key]: typeof value === 'string' ? clean(value) : value });
    }
  }
  // Deno says what went wrong ("Connection refused") only in the cause.
  const cause = read(from, 'cause');
  if (cause !== undefined && cause !== null && depth < 5) {
    hidden('cause', rebuild(cause, sensitive, depth + 1));
  }
  return copy;
}

/** Where the connection failed, for errors of {@link safeFetch}. */
const connectionErrors = new WeakMap<object, ErrorCode>();

/**
 * `NETWORK_ERROR` for an error of {@link safeFetch} itself, `STREAM_INTERRUPTED` for one from
 * reading the body, `undefined` for any other error.
 */
export const connectionErrorCode = (error: unknown): ErrorCode | undefined =>
  connectionErrors.get(error as object);

/** `guard` that remembers the errors under `code`. A body that is not JSON came in full. */
const marking =
  (guard: Guard, code: ErrorCode): Guard =>
  async (run) => {
    try {
      return await guard(run);
    } catch (error) {
      if (typeof error === 'object' && error !== null && !(error instanceof SyntaxError)) {
        connectionErrors.set(error, code);
      }
      throw error;
    }
  };

/** Copies of errors that {@link isFetchFailure} holds for. */
const fetchFailures = new WeakSet<object>();

/**
 * Whether `fetch` itself failed. Adapters report that as a `NetworkError`. Asked
 * about the error of the runtime, not about the text that is left of it.
 */
export function isFetchFailure(error: unknown): error is TypeError {
  return (
    error instanceof TypeError && (fetchFailures.has(error) || error.message.includes('fetch'))
  );
}

function redactError(error: unknown, sensitive: () => Sensitive): unknown {
  try {
    const known = sensitive();
    if (known.notice === undefined && !someText(error, (text) => known.all.isIn(text))) {
      return error;
    }
    const copy = rebuild(error, known);
    if (isFetchFailure(error)) {
      fetchFailures.add(copy);
    }
    return copy;
  } catch {
    return new TypeError(`fetch failed ${LEFT_OUT}`);
  }
}

/**
 * The error to report for a failed request: `error` itself, or, if it quotes
 * the URL or a credential, a copy that does not.
 */
export function redactFetchError(
  error: unknown,
  url: string,
  headers?: HeaderMap,
  baseURL?: string
): unknown {
  return redactError(error, () => sensitiveOf(url, headers, baseURL));
}

// ============================================================================
// Text of the provider
// ============================================================================

/** Takes the credentials of a request out of what the provider answered. */
export interface Redactor {
  /** `text` without the credentials. If it is JSON, only its strings change. */
  text(text: string): string;
  /** `value` itself, or, if a string in it holds a credential, a copy without it. */
  value<T>(value: T): T;
  /** The error to report when `data`, a text from the provider, cannot be read. */
  unreadable(error: unknown, data: string): unknown;
  /** Clean the texts of an error in place. Its class, code and the rest stay. */
  failure<E>(error: E): E;
}

const MAX_DEPTH = 100;
/** What the code of a caller decides by, and what has no text of a provider. */
const UNCHANGED_FIELDS = new Set(['name', 'code', 'category', 'cause', 'provenance', 'stack']);
/** Where a provider says what went wrong. Kept also if a key is the same word. */
const MESSAGE_PROPERTIES = new Set(['detail', 'error', 'error_description', 'errors', 'message']);

function redactorFor(secrets: () => Secrets): Redactor {
  const clean = <T>(input: T, whenUnsure: T, budget = { left: MAX_JSON_TEXT }): T => {
    const string = (text: string, depth: number): string => {
      // Plain text is cut to this. JSON pays for the strings in it.
      budget.left -= Math.min(text.length, MAX_TEXT);
      if (budget.left < 0) {
        return LEFT_OUT;
      }
      // An error can hold the JSON of another one.
      if (/^\s*[{[]/.test(text)) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          return secrets().remove(text);
        }
        const cleaned = walk(parsed, depth + 1);
        // A property that is there twice is parsed once: do not return the other.
        return cleaned === parsed && !secrets().isIn(text) ? text : JSON.stringify(cleaned);
      }
      return secrets().remove(text);
    };
    const walk = (value: unknown, depth: number): unknown => {
      if (typeof value === 'string') {
        return depth > MAX_DEPTH ? LEFT_OUT : string(value, depth);
      }
      if (typeof value !== 'object' || value === null) {
        return value;
      }
      if (depth > MAX_DEPTH) {
        return LEFT_OUT;
      }
      if (Array.isArray(value)) {
        const items = value.map((item) => walk(item, depth + 1));
        return items.some((item, i) => item !== value[i]) ? items : value;
      }
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        return value;
      }
      let changed = false;
      const entries = Object.entries(value).map(([name, item]) => {
        const cleanName = MESSAGE_PROPERTIES.has(name) ? name : secrets().remove(name);
        const cleanItem = walk(item, depth + 1);
        changed ||= cleanName !== name || cleanItem !== item;
        return [cleanName, cleanItem];
      });
      return changed ? Object.fromEntries(entries) : value;
    };
    try {
      return walk(input, 0) as T;
    } catch {
      return whenUnsure;
    }
  };

  const redactor: Redactor = {
    text: (text) => clean(text, LEFT_OUT),
    value: (value) => clean<unknown>(value, LEFT_OUT) as typeof value,
    unreadable: (error, data) => {
      const cleaned = redactor.text(data);
      if (cleaned === data) {
        return error;
      }
      // A `SyntaxError` quotes a part of the data, which can be half a key.
      // Reading the clean data gives the same error without it.
      try {
        JSON.parse(cleaned);
      } catch (cleanError) {
        return cleanError;
      }
      return new Error('The data from the provider cannot be read');
    },
    failure: (error) => {
      if (error instanceof Error) {
        const { message, stack } = error;
        rewrite(error, redactor.text(message), stack);
        for (const [key, value] of Object.entries(error)) {
          if (!UNCHANGED_FIELDS.has(key)) {
            Object.assign(error, { [key]: redactor.value(value) });
          }
        }
      }
      return error;
    },
  };
  return redactor;
}

/** Give `error` another message, also in its stack. */
function rewrite(error: Error, message: string, stack = error.stack): void {
  const before = error.message;
  if (message === before) {
    return;
  }
  error.message = message;
  if (stack !== undefined) {
    const at = before ? stack.indexOf(before) : -1;
    error.stack =
      at < 0
        ? `${error.name}: ${message}`
        : stack.slice(0, at) + message + stack.slice(at + before.length);
  }
}

const redactors = new WeakMap<object, Redactor>();
const unchanged: Redactor = {
  text: (text) => text,
  value: (value) => value,
  unreadable: (error) => error,
  failure: (error) => error,
};

/**
 * The redactor for a response of {@link safeFetch}, its body, or the object that
 * its `json()` gave.
 */
export function redactorOf(source: unknown): Redactor {
  return (
    (typeof source === 'object' && source !== null ? redactors.get(source) : undefined) ?? unchanged
  );
}

/** `target`, with the redactor of `source`. */
export function withRedactorOf<T extends object>(target: T, source: unknown): T {
  redactors.set(target, redactorOf(source));
  return target;
}

/**
 * The error for an answer that is not ok. `body` is its text, if it has already
 * been read.
 */
export async function httpError(
  response: Response,
  provenance: ErrorProvenance,
  body?: string
): Promise<AdapterError> {
  const redactor = redactorOf(response);
  const text = body ?? (await response.text());
  const build = (statusText: string, content: string) =>
    createErrorFromHttpResponse(response.status, statusText, content, provenance, response.headers);
  // The class, code and retryability come from what the provider said ...
  const error = build(response.statusText, text);
  const cleanStatusText = redactor.text(response.statusText);
  const cleanText = redactor.text(text);
  if (cleanStatusText !== response.statusText || cleanText !== text) {
    // ... and the texts from what may be repeated. Cleaning comes before
    // building, which cuts long texts and could leave half a key.
    const clean = build(cleanStatusText, cleanText);
    const detail = clean.message.slice(clean.message.indexOf(': '));
    rewrite(error, error.message.slice(0, error.message.indexOf(': ')) + detail);
    for (const key of ['providerMessage', 'details', 'httpContext'] as const) {
      if (key in error) {
        Object.assign(error, { [key]: (clean as unknown as Record<string, unknown>)[key] });
      }
    }
  }
  return redactor.failure(error);
}

// ============================================================================
// The request
// ============================================================================

/**
 * `target` with some of its members replaced. The rest is used on `target`
 * itself, which native methods and getters require.
 */
function override<T extends object>(target: T, members: Record<PropertyKey, unknown>): T {
  // Not a proxy for `target` itself: that has to give the members of a frozen
  // object unchanged.
  return new Proxy(Object.create(target) as T, {
    get(_target, key) {
      if (Object.hasOwn(members, key)) {
        return members[key];
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}

type Guard = <T>(run: () => Promise<T>) => Promise<T>;
type Body = ReadableStream<Uint8Array<ArrayBuffer>>;

/** `body`, with errors that went through `guard`. */
function guardBody(body: Body, guard: Guard, redactor: Redactor): Body {
  const getReader = (...options: []) => {
    const reader = body.getReader(...options);
    return override(reader, {
      read: (...view: []) => guard(() => reader.read(...view)),
      cancel: (reason?: unknown) => guard(() => reader.cancel(reason)),
      get closed() {
        return guard(() => reader.closed);
      },
    });
  };
  const values = async function* (options?: { preventCancel?: boolean }) {
    const reader = getReader();
    let ended = false;
    try {
      while (true) {
        // Counts as the end until it succeeds: a failed body needs no cancel.
        ended = true;
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        ended = false;
        yield value;
      }
    } finally {
      if (!ended && !options?.preventCancel) {
        await reader.cancel();
      }
      reader.releaseLock();
    }
  };
  const guarded = override(body, {
    getReader,
    values,
    [Symbol.asyncIterator]: values,
    tee: () => body.tee().map((branch) => guardBody(branch, guard, redactor)),
    pipeTo: (...args: Parameters<Body['pipeTo']>) => guard(() => body.pipeTo(...args)),
  });
  redactors.set(guarded, redactor);
  return guarded;
}

// As the runtime has them, also if something patches the prototype later.
const { json: nativeJson, text: nativeText } = (globalThis.Response?.prototype ??
  {}) as Partial<Response>;

/** `response`, with errors that went through `guard`. */
function guardResponse(response: Response, guard: Guard, redactor: Redactor): Response {
  const json = async () => {
    let value: unknown;
    // Wrappers around `fetch` replace `json`, after reading the body or to change
    // the answer. Use theirs. `text` can be replaced too, which `json` ignores.
    if (nativeText && response.json === nativeJson) {
      const text = await nativeText.call(response);
      try {
        value = JSON.parse(text);
      } catch {
        // The runtime's own error, which quotes a part of the text.
        await new Response(redactor.text(text)).json();
        throw new SyntaxError('The response is not valid JSON');
      }
    } else {
      value = await response.json();
    }
    if (typeof value === 'object' && value !== null) {
      redactors.set(value, redactor);
    }
    return value;
  };
  const members: Record<PropertyKey, unknown> = {
    json: () => guard(json),
    text: () => guard(() => response.text()),
    clone: () => guardResponse(response.clone(), guard, redactor),
    get body() {
      return response.body && guardBody(response.body, guard, redactor);
    },
  };
  for (const key of ['arrayBuffer', 'blob', 'bytes', 'formData'] as const) {
    // Older runtimes have no `bytes`.
    if (typeof response[key] === 'function') {
      members[key] = () => guard<unknown>(() => response[key]());
    }
  }
  const guarded = override(response, members);
  redactors.set(guarded, redactor);
  return guarded;
}

export interface SafeRequestInit extends Omit<RequestInit, 'headers'> {
  headers?: HeaderMap;
  /**
   * The part of the URL that the user configured. Without it, all of the URL
   * counts as configured. Not passed to `fetch`.
   */
  baseURL?: string;
}

/**
 * `fetch`, with errors that do not quote the URL or header values. That
 * includes errors from reading the body.
 *
 * What the provider answers is passed on as it is. To put it in an error or a
 * warning, use {@link httpError} or {@link redactorOf}.
 */
export async function safeFetch(
  url: string,
  { baseURL, ...init }: SafeRequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  assertSafeHeaders(init.headers);
  let known: Sensitive | undefined;
  const sensitive = () => (known ??= sensitiveOf(url, init.headers, baseURL));
  const guard: Guard = async (run) => {
    try {
      return await run();
    } catch (error) {
      // The caller's own abort reason is theirs to see, unchanged.
      if (init.signal?.aborted && error === init.signal.reason) {
        throw error;
      }
      throw redactError(error, sensitive);
    }
  };
  const redactor = redactorFor(() => sensitive().credentials);
  const request = marking(guard, ErrorCode.NETWORK_ERROR);
  const body = marking(guard, ErrorCode.STREAM_INTERRUPTED);
  return guardResponse(await request(() => fetchImpl(url, init)), body, redactor);
}
