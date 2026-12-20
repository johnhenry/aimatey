/**
 * Record/replay backend: record real responses keyed on a stable hash of
 * the request, replay them offline.
 *
 * Exposed as the `@johnhenry/aimatey-testing/replay` subpath. Nothing
 * reachable from this entry may import a Node built-in or Vitest: it has to
 * load in a browser. The Node JSON-file store is the separate
 * `@johnhenry/aimatey-testing/replay/file-store` entry.
 *
 * @module
 */

export { canonicalize, canonicalJson, sha256Hex } from './canonical.js';

export {
  REPLAY_CASSETTE_FORMAT,
  REPLAY_CASSETTE_VERSION,
  createMemoryReplayStore,
  parseCassette,
  serializeCassette,
  type MemoryReplayStore,
  type ReplayCassette,
  type ReplayKind,
  type ReplayRecording,
  type ReplaySerializedError,
  type ReplayStore,
} from './store.js';

export {
  DEFAULT_SECRET_KEYS,
  REDACTED,
  ReplayMissError,
  ReplayedError,
  createReplayBackend,
  defaultNormalizeRequest,
  summarizeReplayRequest,
  type ReplayBackend,
  type ReplayBackendOptions,
  type ReplayMode,
  type ReplayNormalizeContext,
  type ReplayPart,
  type ReplayRedactContext,
  type ReplayStats,
} from './backend.js';
