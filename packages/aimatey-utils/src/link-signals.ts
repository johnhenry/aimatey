/**
 * One `AbortSignal` from several.
 *
 * @module
 */

/** The result of {@link linkSignals}. */
export interface LinkedSignal {
  /** Aborted when one of the sources is, with its reason, or by {@link LinkedSignal.abort}. */
  readonly signal: AbortSignal;
  /** Abort `signal` without a source. */
  readonly abort: (reason?: unknown) => void;
  /** Remove the listeners from the sources. Call it when the work has ended. */
  readonly release: () => void;
}

/**
 * Combine signals, like `AbortSignal.any()`, which some runtimes do not have (the
 * Edge runtime of Next.js when it runs locally).
 *
 * It listens to the sources until one aborts or until `release()`. A caller may use
 * one signal for many requests, so call `release()` when the work has ended.
 */
export function linkSignals(...sources: ReadonlyArray<AbortSignal | undefined>): LinkedSignal {
  const controller = new AbortController();
  const listeners = new Map<AbortSignal, () => void>();

  const release = (): void => {
    for (const [source, listener] of listeners) {
      source.removeEventListener('abort', listener);
    }
    listeners.clear();
  };
  const abort = (reason?: unknown): void => {
    release();
    controller.abort(reason);
  };

  const aborted = sources.find((source) => source?.aborted);
  if (aborted) {
    abort(aborted.reason);
  } else {
    for (const source of new Set(sources)) {
      if (source) {
        const listener = (): void => abort(source.reason);
        listeners.set(source, listener);
        source.addEventListener('abort', listener, { once: true });
      }
    }
  }

  return { signal: controller.signal, abort, release };
}
