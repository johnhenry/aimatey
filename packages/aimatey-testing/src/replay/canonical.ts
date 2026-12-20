/**
 * Canonical JSON and hashing for the replay backend.
 *
 * Everything here is environment-neutral: no Node built-ins, only
 * `TextEncoder` and Web Crypto (`globalThis.crypto.subtle`), so the same
 * request produces the same hash in Node, a browser and a worker.
 *
 * @module
 */

import type { JsonValue } from '@johnhenry/aimatey-types';

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    out += BASE64[a >> 2];
    out += BASE64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? BASE64[c & 63] : '=';
  }
  return out;
}

/**
 * Assign an own enumerable property. Plain assignment would turn a
 * `"__proto__"` key into a prototype change and silently drop it.
 */
export function setOwn(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isAbortSignal(value: object): boolean {
  return typeof AbortSignal !== 'undefined' && value instanceof AbortSignal;
}

/**
 * Turn any value into plain, key-sorted JSON data.
 *
 * - object keys are sorted by UTF-16 code unit (the default `Array#sort`
 *   order, identical in every engine), so key insertion order never matters;
 * - `undefined`, functions, symbols and `AbortSignal`s are dropped from
 *   objects and become `null` inside arrays (what `JSON.stringify` does);
 * - `NaN` and `±Infinity` become `null`, `-0` becomes `0`;
 * - `Date` becomes its ISO string, `bigint` becomes `{ "$bigint": "…" }`,
 *   binary (`ArrayBuffer` / typed arrays) becomes `{ "$base64": "…" }`,
 *   `Map` becomes a key-sorted object and `Set` an array;
 * - objects with a `toJSON()` method are converted through it.
 *
 * @throws TypeError on a circular reference
 */
export function canonicalize(value: unknown): JsonValue {
  const result = walk(value, new Set());
  return result === undefined ? null : result;
}

function walk(value: unknown, seen: Set<object>): JsonValue | undefined {
  if (value === null) {
    return null;
  }
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : null;
    case 'bigint':
      return { $bigint: value.toString() };
    case 'undefined':
    case 'function':
    case 'symbol':
      return undefined;
    default:
      break;
  }

  const object = value as object;
  if (isAbortSignal(object)) {
    return undefined;
  }
  if (object instanceof Date) {
    return Number.isNaN(object.getTime()) ? null : object.toISOString();
  }
  if (object instanceof ArrayBuffer) {
    return { $base64: bytesToBase64(new Uint8Array(object)) };
  }
  if (ArrayBuffer.isView(object)) {
    return {
      $base64: bytesToBase64(new Uint8Array(object.buffer, object.byteOffset, object.byteLength)),
    };
  }

  if (seen.has(object)) {
    throw new TypeError('canonicalize: cannot canonicalize a circular structure');
  }
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      return object.map((item) => walk(item, seen) ?? null);
    }
    if (object instanceof Set) {
      return [...object].map((item) => walk(item, seen) ?? null);
    }
    const toJSON = (object as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      return walk((toJSON as () => unknown).call(object), seen);
    }
    const entries: [string, unknown][] =
      object instanceof Map
        ? [...object.entries()].map(([k, v]) => [String(k), v])
        : Object.entries(object);
    const out: { [key: string]: JsonValue } = {};
    for (const [key, item] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const converted = walk(item, seen);
      if (converted !== undefined) {
        setOwn(out, key, converted);
      }
    }
    return out;
  } finally {
    seen.delete(object);
  }
}

/**
 * Serialize a value as canonical JSON: {@link canonicalize}d, so the same
 * data always yields the same string. Compact by default; pass `indent` for
 * the diff-friendly form used on disk.
 */
export function canonicalJson(value: unknown, indent?: number): string {
  return JSON.stringify(canonicalize(value), null, indent);
}

/**
 * SHA-256 of a UTF-8 string, lowercase hex, via Web Crypto.
 *
 * @throws Error when the environment has no `crypto.subtle` (for example a
 *   page served from an insecure origin)
 */
export async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'aimatey-testing replay: Web Crypto (globalThis.crypto.subtle) is not available in this environment'
    );
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  let hex = '';
  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}
