/**
 * Record/replay backend.
 *
 * Wraps a `BackendAdapter`: in `record` mode every call goes to the wrapped
 * backend and its outcome is stored under a stable hash of the request; in
 * `replay` mode nothing is called and outcomes are served from the store.
 *
 * Environment-neutral (no Node built-ins).
 *
 * @module
 */

import type {
  AdapterMetadata,
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRDecisionRequest,
  IRDecisionResponse,
  IREmbedRequest,
  IREmbedResponse,
  IRStreamChunk,
  JsonValue,
} from '@johnhenry/aimatey-types';
import { canonicalJson, canonicalize, setOwn, sha256Hex } from './canonical.js';
import type { ReplayKind, ReplayRecording, ReplaySerializedError, ReplayStore } from './store.js';
import { createMemoryReplayStore } from './store.js';

// ============================================================================
// Options
// ============================================================================

/**
 * - `record`: always call the wrapped backend and store what it returned.
 *   The first recording made for a hash replaces whatever the store held
 *   for it, so re-recording never leaves stale entries behind.
 * - `replay`: never call anything. A request with no recording throws
 *   {@link ReplayMissError}.
 * - `auto`: replay when a recording exists, otherwise call the wrapped
 *   backend and append the result.
 */
export type ReplayMode = 'record' | 'replay' | 'auto';

/** Which part of a recording a value belongs to. */
export type ReplayPart = 'request' | 'response' | 'chunk' | 'error';

export interface ReplayNormalizeContext {
  readonly kind: ReplayKind;
  /** The built-in normalization, for hooks that only want to add to it. */
  readonly defaultNormalize: (request: unknown) => unknown;
}

export interface ReplayRedactContext {
  readonly kind: ReplayKind;
  readonly part: ReplayPart;
}

export interface ReplayBackendOptions {
  /** @default 'replay' */
  readonly mode?: ReplayMode;

  /**
   * The backend to record from. Required for `record` and `auto`; optional
   * for `replay`, where it only supplies `metadata` and decides which
   * methods exist -- none of its methods are ever called.
   */
  readonly backend?: BackendAdapter;

  /**
   * Where recordings live.
   * @default a fresh in-memory store
   */
  readonly store?: ReplayStore;

  /**
   * Adapter metadata to report. Defaults to the wrapped backend's, or to a
   * permissive `replay` adapter (chat, streaming, decisions, embeddings)
   * when there is no wrapped backend.
   */
  readonly metadata?: AdapterMetadata;

  /**
   * Decide what part of a request identifies it. Whatever this returns is
   * canonicalized, redacted and hashed. The default
   * ({@link defaultNormalizeRequest}) keeps the whole request except the
   * `stream` flag, message `trust` labels and the volatile `metadata` fields.
   */
  readonly normalize?: (request: unknown, context: ReplayNormalizeContext) => unknown;

  /**
   * Extra object keys whose values are replaced by `"[REDACTED]"` wherever
   * they appear in a request, response, chunk or error. Strings match the
   * whole key case-insensitively. Added to {@link DEFAULT_SECRET_KEYS}.
   */
  readonly secretKeys?: readonly (string | RegExp)[];

  /**
   * Last word on what gets stored: called with each JSON value about to be
   * hashed (requests) or written (everything), after key-based redaction.
   * Return the value to keep.
   */
  readonly redact?: (value: JsonValue, context: ReplayRedactContext) => JsonValue;

  /**
   * Record thrown errors (and replay them by throwing) instead of letting
   * them pass through unrecorded. Aborts are never recorded.
   * @default false
   */
  readonly recordErrors?: boolean;

  /**
   * Build the value to throw when replaying a recorded error.
   * @default a {@link ReplayedError}
   */
  readonly reviveError?: (
    error: ReplaySerializedError,
    context: { kind: ReplayKind; hash: string }
  ) => unknown;

  /**
   * What to do in `replay` mode when a hash has recordings but the call
   * count has run past the end of its sequence: `'throw'` a
   * {@link ReplayMissError}, or keep serving the `'last'` recording.
   * @default 'throw'
   */
  readonly onExhausted?: 'throw' | 'last';

  /**
   * Delay between replayed stream chunks, in milliseconds. Recordings carry
   * no timing, so this is the only pacing there is.
   * @default 0
   */
  readonly streamChunkDelayMs?: number;
}

/** Counters kept by a replay backend. */
export interface ReplayStats {
  /** Calls answered from the store. */
  readonly replayed: number;
  /** Calls forwarded to the wrapped backend and stored. */
  readonly recorded: number;
  /** Calls that threw {@link ReplayMissError}. */
  readonly misses: number;
}

/** A `BackendAdapter` that records to / replays from a {@link ReplayStore}. */
export type ReplayBackend = BackendAdapter & {
  readonly mode: ReplayMode;
  readonly store: ReplayStore;
  readonly stats: ReplayStats;
  /** The hash this backend would file a request under. */
  hashRequest(kind: ReplayKind, request: unknown): Promise<string>;
  /**
   * Forget per-hash call counts (and zero `stats`), so the next identical
   * request is treated as the first again.
   */
  reset(): void;
};

// ============================================================================
// Errors
// ============================================================================

/**
 * Thrown when a request has no recording to replay.
 */
export class ReplayMissError extends Error {
  readonly code = 'REPLAY_MISS' as const;
  /** Hash the request was looked up under. */
  readonly hash: string;
  readonly kind: ReplayKind;
  /** Zero-based position of this call among identical requests. */
  readonly index: number;
  /** How many recordings exist for the hash (0 = never recorded). */
  readonly recorded: number;
  /** One-line human description of the request. */
  readonly summary: string;
  /** The normalized request that was hashed. */
  readonly request: JsonValue;

  constructor(init: {
    hash: string;
    kind: ReplayKind;
    index: number;
    recorded: number;
    summary: string;
    request: JsonValue;
  }) {
    const reason =
      init.recorded === 0
        ? 'no recording exists for it'
        : `this is call #${init.index + 1} with this hash and only ${init.recorded} ${init.recorded === 1 ? 'was' : 'were'} recorded`;
    super(
      `Replay miss for ${init.kind} request ${init.hash}: ${reason}.\n` +
        `  request: ${init.summary}\n` +
        `  Record it by running once with mode 'record' (or 'auto').`
    );
    this.name = 'ReplayMissError';
    this.hash = init.hash;
    this.kind = init.kind;
    this.index = init.index;
    this.recorded = init.recorded;
    this.summary = init.summary;
    this.request = init.request;
  }
}

/**
 * The default error thrown when a recorded error is replayed. `name`,
 * `message` and `code` are the recorded ones; other recorded properties are
 * copied onto the instance, and the raw record is on `recorded`.
 */
export class ReplayedError extends Error {
  readonly recorded: ReplaySerializedError;
  code?: string | number;

  constructor(recorded: ReplaySerializedError) {
    super(recorded.message);
    Object.assign(this, recorded.details);
    this.name = recorded.name;
    if (recorded.code !== undefined) {
      this.code = recorded.code;
    }
    this.recorded = recorded;
  }
}

// ============================================================================
// Normalization and redaction
// ============================================================================

/**
 * Keys redacted by default, matched against the whole key,
 * case-insensitively, with `-` and `_` ignored.
 */
export const DEFAULT_SECRET_KEYS: readonly string[] = [
  'authorization',
  'proxyauthorization',
  'apikey',
  'xapikey',
  'apisecret',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'sessiontoken',
  'bearertoken',
  'secret',
  'clientsecret',
  'secretkey',
  'secretaccesskey',
  'privatekey',
  'password',
  'passwd',
  'cookie',
  'setcookie',
  'xgoogapikey',
  'xauthtoken',
];

/** What a redacted value is replaced with. */
export const REDACTED = '[REDACTED]';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The built-in request normalization: what identifies a request.
 *
 * Dropped: `stream` (the recording kind already separates `execute` from
 * `executeStream`), and all of `metadata` except `metadata.custom` --
 * `requestId`, `timestamp`, `providerResponseId`, `provenance`, `warnings`
 * and `principal` change from run to run or name a user, and none of them
 * changes what a model would answer. The `trust` label of a chat message is
 * dropped for the same reason (no adapter sends it), so cassettes recorded
 * before a message was labelled still match. Everything else is kept, so any
 * other change to messages, tools, parameters, state or questions is a
 * different request.
 */
export function defaultNormalizeRequest(request: unknown): unknown {
  if (!isRecord(request)) {
    return request;
  }
  const { stream: _stream, metadata, ...rest } = request;
  if (Array.isArray(rest.messages)) {
    rest.messages = rest.messages.map((message: unknown) => {
      if (!isRecord(message) || !('trust' in message)) {
        return message;
      }
      const { trust: _trust, ...unlabelled } = message;
      return unlabelled;
    });
  }
  const custom = isRecord(metadata) ? metadata.custom : undefined;
  if (isRecord(custom) && Object.keys(custom).length > 0) {
    return { ...rest, metadata: { custom } };
  }
  return rest;
}

function buildSecretMatcher(extra: readonly (string | RegExp)[]): (key: string) => boolean {
  const squash = (key: string): string => key.toLowerCase().replace(/[-_]/g, '');
  const exact = new Set(DEFAULT_SECRET_KEYS);
  const patterns: RegExp[] = [];
  for (const entry of extra) {
    if (typeof entry === 'string') {
      exact.add(squash(entry));
    } else {
      patterns.push(entry);
    }
  }
  return (key) =>
    exact.has(squash(key)) ||
    patterns.some((pattern) => {
      pattern.lastIndex = 0;
      return pattern.test(key);
    });
}

function redactKeys(
  value: JsonValue,
  isSecret: (key: string) => boolean,
  namedMap?: string
): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => redactKeys(item, isSecret));
  }
  if (typeof value === 'object' && value !== null) {
    const out: { [key: string]: JsonValue } = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === namedMap && typeof item === 'object' && item !== null && !Array.isArray(item)) {
        // The keys of this map are names the caller chose (a decision's
        // question names), not credentials: redact inside each entry only.
        const named: { [name: string]: JsonValue } = {};
        for (const [name, entry] of Object.entries(item)) {
          setOwn(named, name, redactKeys(entry, isSecret));
        }
        setOwn(out, key, named);
        continue;
      }
      setOwn(out, key, isSecret(key) && item !== null ? REDACTED : redactKeys(item, isSecret));
    }
    return out;
  }
  return value;
}

// ============================================================================
// Request summaries (for miss diagnostics)
// ============================================================================

function clip(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) =>
        isRecord(part) ? (typeof part.text === 'string' ? part.text : `[${String(part.type)}]`) : ''
      )
      .join(' ');
  }
  return '';
}

/**
 * A one-line description of a (normalized) request, used in
 * {@link ReplayMissError} messages.
 */
export function summarizeReplayRequest(kind: ReplayKind, request: unknown): string {
  if (!isRecord(request)) {
    return `${kind} ${clip(canonicalJson(request))}`;
  }
  const parts: string[] = [kind];
  const parameters = isRecord(request.parameters) ? request.parameters : {};
  if (typeof parameters.model === 'string') {
    parts.push(`model=${parameters.model}`);
  }
  if (Array.isArray(request.messages)) {
    const messages = request.messages as unknown[];
    parts.push(`messages=${messages.length}`);
    const last = messages[messages.length - 1];
    if (isRecord(last)) {
      parts.push(`last=${String(last.role)}:${JSON.stringify(clip(textOf(last.content)))}`);
    }
    if (Array.isArray(request.tools)) {
      parts.push(`tools=${request.tools.length}`);
    }
  } else if (isRecord(request.questions)) {
    const questions = Object.entries(request.questions).map(
      ([name, question]) => `${name}:${isRecord(question) ? String(question.type) : '?'}`
    );
    parts.push(`questions=[${questions.join(', ')}]`);
    parts.push(
      `state=${clip(typeof request.state === 'string' ? JSON.stringify(request.state) : canonicalJson(request.state))}`
    );
  } else if ('input' in request) {
    const input = request.input;
    parts.push(
      Array.isArray(input)
        ? `inputs=${input.length} first=${JSON.stringify(clip(String(input[0] ?? '')))}`
        : `input=${JSON.stringify(clip(String(input)))}`
    );
  } else {
    parts.push(clip(canonicalJson(request)));
  }
  return parts.join(' ');
}

// ============================================================================
// Backend
// ============================================================================

const DEFAULT_METADATA: AdapterMetadata = {
  name: 'replay',
  version: '1.0.0',
  provider: 'replay',
  capabilities: {
    streaming: true,
    multiModal: true,
    tools: true,
    decisions: true,
    embeddings: true,
    systemMessageStrategy: 'in-messages',
    supportsMultipleSystemMessages: true,
  },
};

function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  return (
    signal?.aborted === true ||
    (typeof error === 'object' && error !== null && (error as Error).name === 'AbortError')
  );
}

/** Wait `ms`, rejecting early (with the abort reason) if `signal` aborts. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      try {
        signal?.throwIfAborted();
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function serializeError(error: unknown): ReplaySerializedError {
  if (typeof error !== 'object' || error === null) {
    return { name: 'Error', message: String(error) };
  }
  const source = error as Record<string, unknown>;
  const details: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!['name', 'message', 'code', 'stack', 'cause'].includes(key)) {
      details[key] = value;
    }
  }
  let safeDetails: JsonValue;
  try {
    safeDetails = canonicalize(details);
  } catch {
    safeDetails = {};
  }
  const code = source.code;
  return {
    name: typeof source.name === 'string' ? source.name : 'Error',
    message: typeof source.message === 'string' ? source.message : canonicalJson(safeDetails),
    ...((typeof code === 'string' || typeof code === 'number') && { code }),
    ...(isRecord(safeDetails) &&
      Object.keys(safeDetails).length > 0 && {
        details: safeDetails,
      }),
  };
}

/** A private, key-sorted copy of stored data, safe to hand to a caller. */
function copyOut<T>(value: unknown): T {
  return JSON.parse(canonicalJson(value)) as T;
}

/**
 * Create a record/replay backend.
 *
 * @example
 * ```typescript
 * const store = createMemoryReplayStore();
 *
 * // once, against the real thing
 * const recording = createReplayBackend({ mode: 'record', backend: real, store });
 * await new Bridge(frontend, recording).chat(request);
 *
 * // afterwards, offline
 * const replaying = createReplayBackend({ mode: 'replay', store });
 * await new Bridge(frontend, replaying).chat(request); // same bytes, no network
 * ```
 *
 * In `record` and `auto` mode the caller receives exactly what was stored
 * (key-sorted, redacted, JSON-clean), not the wrapped backend's original
 * object, so a recording run and a replay run are byte-identical.
 *
 * @throws Error when `mode` is `record` or `auto` and no `backend` is given
 */
export function createReplayBackend(options: ReplayBackendOptions = {}): ReplayBackend {
  const mode: ReplayMode = options.mode ?? 'replay';
  const wrapped = options.backend;
  if (mode !== 'replay' && !wrapped) {
    throw new Error(
      `createReplayBackend: mode '${mode}' needs a backend to record from (only 'replay' can run without one)`
    );
  }
  const store = options.store ?? createMemoryReplayStore();
  const metadata = options.metadata ?? wrapped?.metadata ?? DEFAULT_METADATA;
  const isSecret = buildSecretMatcher(options.secretKeys ?? []);
  const recordErrors = options.recordErrors ?? false;
  const onExhausted = options.onExhausted ?? 'throw';
  const chunkDelay = options.streamChunkDelayMs ?? 0;

  const stats = { replayed: 0, recorded: 0, misses: 0 };
  /** Per hash: how many calls have been claimed so far. */
  const cursors = new Map<string, number>();
  /**
   * Per hash: what this backend is writing (record / auto). `base` is what
   * the store already held (auto only); `live` holds new recordings by call
   * index, so the stored order is call order whatever order calls finish in.
   */
  const sessions = new Map<
    string,
    { readonly base: readonly ReplayRecording[]; readonly live: Map<number, ReplayRecording> }
  >();
  /** Serializes cursor claims so identical concurrent calls keep call order. */
  let claimTail: Promise<unknown> = Promise.resolve();
  /** Serializes store writes. */
  let writeTail: Promise<unknown> = Promise.resolve();

  const clean = (value: unknown, kind: ReplayKind, part: ReplayPart): JsonValue => {
    const namedMap =
      kind !== 'decide'
        ? undefined
        : part === 'request'
          ? 'questions'
          : part === 'response'
            ? 'answers'
            : undefined;
    const redacted = redactKeys(canonicalize(value), isSecret, namedMap);
    return options.redact ? canonicalize(options.redact(redacted, { kind, part })) : redacted;
  };

  const cleanError = (error: unknown, kind: ReplayKind): ReplaySerializedError =>
    clean(serializeError(error), kind, 'error') as unknown as ReplaySerializedError;

  // eslint-disable-next-line @typescript-eslint/require-await -- async so a throwing normalize hook rejects instead of throwing synchronously
  const normalize = async (kind: ReplayKind, request: unknown): Promise<JsonValue> => {
    const normalized = options.normalize
      ? options.normalize(request, { kind, defaultNormalize: defaultNormalizeRequest })
      : defaultNormalizeRequest(request);
    return clean(normalized, kind, 'request');
  };

  const hashOf = (kind: ReplayKind, normalized: JsonValue): Promise<string> =>
    sha256Hex(canonicalJson({ kind, request: normalized }));

  interface Claim {
    readonly kind: ReplayKind;
    readonly hash: string;
    readonly index: number;
    readonly request: JsonValue;
  }

  const claim = (kind: ReplayKind, request: unknown): Promise<Claim> => {
    const prepared = normalize(kind, request).then(async (normalized) => ({
      normalized,
      hash: await hashOf(kind, normalized),
    }));
    // Keep a failed preparation from surfacing as an unhandled rejection
    // before its turn in the queue; `claimed` still rejects with it.
    prepared.catch(() => undefined);
    const claimed = claimTail
      .then(() => prepared)
      .then(({ normalized, hash }) => {
        const index = cursors.get(hash) ?? 0;
        cursors.set(hash, index + 1);
        return { kind, hash, index, request: normalized };
      });
    claimTail = claimed.catch(() => undefined);
    return claimed;
  };

  /** The recording to replay for a claim, or `undefined` to go record it. */
  const lookup = async (call: Claim): Promise<ReplayRecording | undefined> => {
    if (mode === 'record') {
      return undefined;
    }
    // In auto mode the session's `base` is what the store held when this
    // backend started writing; recordings it appends are never looked up
    // again (call indexes only move forward).
    const sequence = sessions.get(call.hash)?.base ?? (await store.get(call.hash)) ?? [];
    let recording = sequence[call.index];
    if (!recording && mode === 'replay' && onExhausted === 'last') {
      recording = sequence[sequence.length - 1];
    }
    if (recording) {
      if (recording.kind !== call.kind) {
        throw new Error(
          `aimatey-testing replay: recording ${call.hash}[${call.index}] is of kind '${recording.kind}', expected '${call.kind}' (corrupt store?)`
        );
      }
      stats.replayed += 1;
      return recording;
    }
    if (mode === 'replay') {
      stats.misses += 1;
      throw new ReplayMissError({
        hash: call.hash,
        kind: call.kind,
        index: call.index,
        recorded: sequence.length,
        summary: summarizeReplayRequest(call.kind, call.request),
        request: call.request,
      });
    }
    return undefined;
  };

  const save = (call: Claim, outcome: Omit<ReplayRecording, 'kind' | 'request'>): Promise<void> => {
    const write = writeTail.then(async () => {
      let session = sessions.get(call.hash);
      if (!session) {
        session = {
          base: mode === 'auto' ? [...((await store.get(call.hash)) ?? [])] : [],
          live: new Map(),
        };
        sessions.set(call.hash, session);
      }
      session.live.set(call.index, { kind: call.kind, request: call.request, ...outcome });
      stats.recorded += 1;
      const ordered = [...session.live.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
      await store.set(call.hash, [...session.base, ...ordered]);
    });
    writeTail = write.catch(() => undefined);
    return write;
  };

  /**
   * A call that went to the wrapped backend but left nothing in the store
   * (it failed, or was aborted) gives its slot back, so the next identical
   * call is paired with the recording that will actually sit at that slot.
   */
  const release = (call: Claim): void => {
    if (cursors.get(call.hash) === call.index + 1) {
      cursors.set(call.hash, call.index);
    }
  };

  const revive = (error: ReplaySerializedError, call: Claim): unknown =>
    options.reviveError
      ? options.reviveError(error, { kind: call.kind, hash: call.hash })
      : new ReplayedError(error);

  /** Shared path for the three request -> response methods. */
  const unary = async <TRequest, TResponse>(
    kind: Exclude<ReplayKind, 'stream'>,
    request: TRequest,
    signal: AbortSignal | undefined,
    live: ((request: TRequest, signal?: AbortSignal) => Promise<TResponse>) | undefined
  ): Promise<TResponse> => {
    signal?.throwIfAborted();
    const call = await claim(kind, request);
    const recording = await lookup(call);
    if (recording) {
      signal?.throwIfAborted();
      if (recording.error) {
        throw revive(recording.error, call);
      }
      return copyOut<TResponse>(recording.response);
    }
    if (!live) {
      throw new Error(`createReplayBackend: the wrapped backend cannot record a '${kind}' request`);
    }
    let response: TResponse;
    try {
      response = await live(request, signal);
    } catch (error) {
      if (recordErrors && !isAbort(error, signal)) {
        await save(call, { error: cleanError(error, kind) });
      } else {
        release(call);
      }
      throw error;
    }
    const stored = clean(response, kind, 'response');
    await save(call, { response: stored });
    return copyOut<TResponse>(stored);
  };

  const streamImpl = async function* (
    request: IRChatRequest,
    signal: AbortSignal | undefined,
    live: ((request: IRChatRequest, signal?: AbortSignal) => IRChatStream) | undefined
  ): IRChatStream {
    signal?.throwIfAborted();
    const call = await claim('stream', request);
    const recording = await lookup(call);

    if (recording) {
      for (const chunk of recording.chunks ?? []) {
        if (chunkDelay > 0) {
          await pause(chunkDelay, signal);
        }
        signal?.throwIfAborted();
        yield copyOut<IRStreamChunk>(chunk);
      }
      if (recording.error) {
        throw revive(recording.error, call);
      }
      return;
    }

    if (!live) {
      throw new Error("createReplayBackend: the wrapped backend cannot record a 'stream' request");
    }
    const chunks: JsonValue[] = [];
    let settled = false;
    let saved = false;
    try {
      for await (const chunk of live(request, signal)) {
        const stored = clean(chunk, 'stream', 'chunk');
        chunks.push(stored);
        yield copyOut<IRStreamChunk>(stored);
      }
      settled = true;
      await save(call, { chunks });
      saved = true;
    } catch (error) {
      if (!settled) {
        settled = true;
        if (recordErrors && !isAbort(error, signal)) {
          await save(call, { chunks, error: cleanError(error, 'stream') });
          saved = true;
        }
      }
      throw error;
    } finally {
      // The consumer stopped reading early: keep what it saw, so a replay
      // that stops at the same point sees the same chunks.
      if (!settled && !signal?.aborted && chunks.length > 0) {
        await save(call, { chunks });
        saved = true;
      }
      if (!saved) {
        release(call);
      }
    }
  };

  // In replay mode nothing below holds a reference to a wrapped method.
  const liveOf = <K extends 'execute' | 'executeStream' | 'decide' | 'embed'>(
    method: K
  ): NonNullable<BackendAdapter[K]> | undefined => {
    if (mode === 'replay' || !wrapped) {
      return undefined;
    }
    const fn = wrapped[method];
    return typeof fn === 'function'
      ? ((fn as (...args: never[]) => unknown).bind(wrapped) as NonNullable<BackendAdapter[K]>)
      : undefined;
  };
  const has = (method: 'execute' | 'executeStream' | 'decide' | 'embed'): boolean =>
    wrapped ? typeof wrapped[method] === 'function' : true;

  const liveExecute = liveOf('execute');
  const liveStream = liveOf('executeStream');
  const liveDecide = liveOf('decide');
  const liveEmbed = liveOf('embed');
  const passthrough = mode !== 'replay' && wrapped ? wrapped : undefined;

  const backend: ReplayBackend = {
    metadata,
    mode,
    store,
    get stats(): ReplayStats {
      return { ...stats };
    },
    async hashRequest(kind, request) {
      return hashOf(kind, await normalize(kind, request));
    },
    reset() {
      cursors.clear();
      sessions.clear();
      stats.replayed = 0;
      stats.recorded = 0;
      stats.misses = 0;
    },
    healthCheck: () =>
      passthrough?.healthCheck ? passthrough.healthCheck() : Promise.resolve(true),
    ...(has('execute') && {
      execute: (request: IRChatRequest, signal?: AbortSignal) =>
        unary<IRChatRequest, IRChatResponse>('chat', request, signal, liveExecute),
    }),
    ...(has('executeStream') && {
      executeStream: (request: IRChatRequest, signal?: AbortSignal) =>
        streamImpl(request, signal, liveStream),
    }),
    ...(has('decide') && {
      decide: (request: IRDecisionRequest, signal?: AbortSignal) =>
        unary<IRDecisionRequest, IRDecisionResponse>('decide', request, signal, liveDecide),
    }),
    ...(has('embed') && {
      embed: (request: IREmbedRequest, signal?: AbortSignal) =>
        unary<IREmbedRequest, IREmbedResponse>('embed', request, signal, liveEmbed),
    }),
    ...(passthrough?.fromIR && { fromIR: passthrough.fromIR.bind(passthrough) }),
    ...(passthrough?.toIR && { toIR: passthrough.toIR.bind(passthrough) }),
    ...(passthrough?.cancel && { cancel: passthrough.cancel.bind(passthrough) }),
    ...(passthrough?.listModels && { listModels: passthrough.listModels.bind(passthrough) }),
    ...(passthrough?.estimateCost && { estimateCost: passthrough.estimateCost.bind(passthrough) }),
    ...(passthrough?.estimateEmbedCost && {
      estimateEmbedCost: passthrough.estimateEmbedCost.bind(passthrough),
    }),
    ...(passthrough?.estimateDecisionCost && {
      estimateDecisionCost: passthrough.estimateDecisionCost.bind(passthrough),
    }),
    ...(passthrough?.embedSource && { embedSource: passthrough.embedSource.bind(passthrough) }),
    ...(passthrough?.discoverCapabilities && {
      discoverCapabilities: passthrough.discoverCapabilities.bind(passthrough),
    }),
  };

  return backend;
}
