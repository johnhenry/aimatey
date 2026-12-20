/**
 * JSON-file store for the replay backend (Node only).
 *
 * One file per cassette, holding every recording of a suite:
 *
 * - a test suite maps to one reviewable artifact, so a re-record shows up as
 *   one diff instead of a directory of renamed hash files;
 * - the same file loads unchanged into `createMemoryReplayStore()`, which is
 *   how a browser run replays what Node recorded;
 * - serialization is deterministic (keys sorted at every level, two-space
 *   indent, trailing newline), so recording order never changes the bytes.
 *
 * Use several cassettes (one per suite) rather than one huge one: every
 * write rewrites the file.
 *
 * @module
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ReplayRecording, ReplayStore } from './store.js';
import {
  REPLAY_CASSETTE_FORMAT,
  REPLAY_CASSETTE_VERSION,
  parseCassette,
  serializeCassette,
} from './store.js';

/** A {@link ReplayStore} backed by one JSON cassette file. */
export interface FileReplayStore extends ReplayStore {
  /** The cassette file path. */
  readonly path: string;
}

/**
 * Create a store that reads and writes one cassette file.
 *
 * The file is read once, on first use; a missing file is an empty store.
 * Each `set()` rewrites the whole file atomically (temp file + rename) and
 * resolves once it is on disk. Parent directories are created as needed.
 *
 * @throws (from `get`/`set`) when the file exists but is not a valid cassette
 */
export function createFileReplayStore(path: string): FileReplayStore {
  let loaded: Promise<Map<string, readonly ReplayRecording[]>> | undefined;
  let writeTail: Promise<unknown> = Promise.resolve();

  const load = (): Promise<Map<string, readonly ReplayRecording[]>> => {
    loaded ??= (async () => {
      let text: string;
      try {
        text = await readFile(path, 'utf-8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return new Map();
        }
        throw error;
      }
      return new Map(Object.entries(parseCassette(text).recordings));
    })();
    return loaded;
  };

  return {
    path,
    async get(hash) {
      return (await load()).get(hash);
    },
    set(hash, recordings) {
      const write = writeTail.then(async () => {
        const map = await load();
        map.set(hash, [...recordings]);
        const text = serializeCassette({
          format: REPLAY_CASSETTE_FORMAT,
          version: REPLAY_CASSETTE_VERSION,
          recordings: Object.fromEntries(map),
        });
        await mkdir(dirname(path), { recursive: true });
        const temp = `${path}.${process.pid}.tmp`;
        await writeFile(temp, text, 'utf-8');
        await rename(temp, path);
      });
      writeTail = write.catch(() => undefined);
      return write;
    },
  };
}
