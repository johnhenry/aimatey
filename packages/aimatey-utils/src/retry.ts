/**
 * How long to wait before another try. For the `retries` of a `Bridge`.
 *
 * @module
 */

/** Milliseconds before retry number `retry`, counted from 1: 1 s, 2 s, 4 s, 8 s, then 10 s each. */
export function retryDelay(retry: number): number {
  return Math.min(1000 * Math.pow(2, retry - 1), 10000);
}

/** Wait `ms` milliseconds, or until `signal` is aborted. It does not throw then. */
export function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener('abort', end, { once: true });
    if (signal?.aborted) {
      end();
    }
  });
}
