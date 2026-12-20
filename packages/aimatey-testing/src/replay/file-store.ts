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

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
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

/** Per absolute path: the tail of the write queue shared by every store on that file. */
const writeQueues = new Map<string, Promise<unknown>>();
let tempCounter = 0;

async function readCassette(path: string): Promise<Map<string, readonly ReplayRecording[]>> {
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
}

/**
 * Create a store that reads and writes one cassette file.
 *
 * The file is read once, on first use; a missing file is an empty store.
 * Each `set()` re-reads the file, replaces that hash's sequence and rewrites
 * the whole file atomically (uniquely named temp file + rename), and
 * resolves once it is on disk. Writes to one file are serialized across
 * every store in the process, so two stores on the same path never lose
 * each other's recordings. Parent directories are created as needed, and
 * the path is resolved against the working directory when the store is
 * created.
 *
 * @throws (from `get`/`set`) when the file exists but is not a valid cassette
 */
export function createFileReplayStore(path: string): FileReplayStore {
  const absolute = resolve(path);
  let loaded: Promise<Map<string, readonly ReplayRecording[]>> | undefined;

  const load = (): Promise<Map<string, readonly ReplayRecording[]>> => {
    loaded ??= readCassette(absolute);
    return loaded;
  };

  return {
    path,
    async get(hash) {
      return (await load()).get(hash);
    },
    set(hash, recordings) {
      const tail = writeQueues.get(absolute) ?? Promise.resolve();
      const write = tail.then(async () => {
        const map = await readCassette(absolute);
        map.set(hash, [...recordings]);
        const text = serializeCassette({
          format: REPLAY_CASSETTE_FORMAT,
          version: REPLAY_CASSETTE_VERSION,
          recordings: Object.fromEntries(map),
        });
        await mkdir(dirname(absolute), { recursive: true });
        const temp = `${absolute}.${process.pid}.${++tempCounter}.tmp`;
        try {
          await writeFile(temp, text, 'utf-8');
          await rename(temp, absolute);
        } catch (error) {
          await rm(temp, { force: true });
          throw error;
        }
        loaded = Promise.resolve(map);
      });
      const next = write.catch(() => undefined);
      writeQueues.set(absolute, next);
      void next.then(() => {
        if (writeQueues.get(absolute) === next) {
          writeQueues.delete(absolute);
        }
      });
      return write;
    },
  };
}
