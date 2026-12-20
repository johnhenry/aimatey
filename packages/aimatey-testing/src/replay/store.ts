/**
 * Recording format and stores for the replay backend.
 *
 * Environment-neutral (no Node built-ins). The Node JSON-file store lives in
 * `./file-store.ts`.
 *
 * @module
 */

import type { JsonValue } from '@johnhenry/aimatey-types';
import { canonicalJson, canonicalize } from './canonical.js';

/** Which backend method a recording belongs to. */
export type ReplayKind = 'chat' | 'stream' | 'decide' | 'embed';

/** A thrown error, reduced to JSON. */
export interface ReplaySerializedError {
  readonly name: string;
  readonly message: string;
  /** `error.code`, when it is a string or number. */
  readonly code?: string | number;
  /** Other own enumerable, JSON-representable properties of the error. */
  readonly details?: { readonly [key: string]: JsonValue };
}

/**
 * One recorded call.
 *
 * Exactly one outcome is present: `response` (chat / decide / embed),
 * `chunks` (stream, optionally followed by `error` when the stream threw
 * after yielding them), or `error` alone (the call threw).
 */
export interface ReplayRecording {
  readonly kind: ReplayKind;
  /**
   * The normalized, redacted request the hash was computed from. Kept for
   * humans reading the file and for miss diagnostics; replay never reads it.
   */
  readonly request: JsonValue;
  readonly response?: JsonValue;
  readonly chunks?: readonly JsonValue[];
  readonly error?: ReplaySerializedError;
}

/**
 * Where recordings live. Each request hash maps to a *sequence*: the Nth
 * identical call made through one replay backend is answered by the Nth
 * recording.
 *
 * Implementations must return data that is safe to hand out (the replay
 * backend copies what it serves, and never mutates what `get` returned).
 */
export interface ReplayStore {
  /** The recordings for a hash, in call order, or `undefined` when none. */
  get(hash: string): Promise<readonly ReplayRecording[] | undefined>;
  /** Replace the whole sequence for a hash. */
  set(hash: string, recordings: readonly ReplayRecording[]): Promise<void>;
}

/** `format` marker of a serialized cassette. */
export const REPLAY_CASSETTE_FORMAT = 'aimatey-replay';
/** Current cassette schema version. */
export const REPLAY_CASSETTE_VERSION = 1;

/** A whole store as one JSON document (the on-disk file format). */
export interface ReplayCassette {
  readonly format: typeof REPLAY_CASSETTE_FORMAT;
  readonly version: typeof REPLAY_CASSETTE_VERSION;
  /** Request hash -> recordings in call order. */
  readonly recordings: { readonly [hash: string]: readonly ReplayRecording[] };
}

/**
 * Serialize a cassette deterministically: keys sorted at every level,
 * two-space indent, trailing newline. The same recordings always produce the
 * same bytes, whatever order they were recorded in.
 */
export function serializeCassette(cassette: ReplayCassette): string {
  return `${canonicalJson(cassette, 2)}\n`;
}

/**
 * Parse and validate a cassette from JSON text or an already-parsed object.
 *
 * @throws Error when the document is not a replay cassette of a supported version
 */
export function parseCassette(input: unknown): ReplayCassette {
  const data: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  if (typeof data !== 'object' || data === null) {
    throw new Error('aimatey-testing replay: cassette is not a JSON object');
  }
  const { format, version, recordings } = data as Record<string, unknown>;
  if (format !== REPLAY_CASSETTE_FORMAT) {
    throw new Error(
      `aimatey-testing replay: not a replay cassette (format is ${JSON.stringify(format)}, expected "${REPLAY_CASSETTE_FORMAT}")`
    );
  }
  if (version !== REPLAY_CASSETTE_VERSION) {
    throw new Error(
      `aimatey-testing replay: unsupported cassette version ${JSON.stringify(version)} (this build reads version ${REPLAY_CASSETTE_VERSION})`
    );
  }
  if (typeof recordings !== 'object' || recordings === null || Array.isArray(recordings)) {
    throw new Error('aimatey-testing replay: cassette "recordings" must be an object');
  }
  for (const [hash, sequence] of Object.entries(recordings)) {
    if (!Array.isArray(sequence)) {
      throw new Error(`aimatey-testing replay: cassette recordings["${hash}"] must be an array`);
    }
  }
  return canonicalize(data) as unknown as ReplayCassette;
}

/** An in-memory {@link ReplayStore} that can be dumped to / loaded from a cassette. */
export interface MemoryReplayStore extends ReplayStore {
  /** Number of distinct request hashes held. */
  readonly size: number;
  /** Drop every recording. */
  clear(): void;
  /** The current contents as a cassette (a copy). */
  toCassette(): ReplayCassette;
  /** The current contents as deterministic JSON text. */
  serialize(): string;
}

/**
 * Create an in-memory store, optionally preloaded from a cassette (object or
 * JSON text) -- for example one recorded in Node with the file store and
 * bundled into a browser test.
 */
export function createMemoryReplayStore(initial?: ReplayCassette | string): MemoryReplayStore {
  const map = new Map<string, readonly ReplayRecording[]>();
  if (initial !== undefined) {
    for (const [hash, sequence] of Object.entries(parseCassette(initial).recordings)) {
      map.set(hash, sequence);
    }
  }

  const toCassette = (): ReplayCassette =>
    canonicalize({
      format: REPLAY_CASSETTE_FORMAT,
      version: REPLAY_CASSETTE_VERSION,
      recordings: Object.fromEntries(map),
    }) as unknown as ReplayCassette;

  return {
    get size() {
      return map.size;
    },
    get(hash) {
      return Promise.resolve(map.get(hash));
    },
    set(hash, recordings) {
      map.set(hash, canonicalize(recordings) as unknown as readonly ReplayRecording[]);
      return Promise.resolve();
    },
    clear() {
      map.clear();
    },
    toCassette,
    serialize() {
      return serializeCassette(toCassette());
    },
  };
}
