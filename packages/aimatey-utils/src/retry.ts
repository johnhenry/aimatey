/**
 * How long to wait before another try. For the `retries` of a `Bridge` and the retry middleware.
 *
 * @module
 */

import { ErrorCode } from '@johnhenry/aimatey-types';

/** The longest `retry-after`, in milliseconds, that a retry waits for. */
export const MAX_RETRY_AFTER = 60_000;

/**
 * The milliseconds that the provider asks to wait before another try (`retry-after`), or undefined.
 * When all backends of a router failed, the shortest wait of those that a retry can help with.
 *
 * Reads the fields and not the class, as an error can be of another copy of the errors package.
 */
export function retryAfterOf(error: unknown): number | undefined {
  const { code, backendErrors, retryAfter, details } = (error ?? {}) as {
    code?: unknown;
    backendErrors?: unknown;
    retryAfter?: unknown;
    details?: { retryAfter?: unknown } | null;
  };
  if (code === ErrorCode.ALL_BACKENDS_FAILED && Array.isArray(backendErrors)) {
    const waits = (backendErrors as ({ isRetryable?: unknown } | null | undefined)[])
      .filter((failure) => failure?.isRetryable === true)
      // One that asks for nothing can answer at once
      .map((failure) => retryAfterOf(failure) ?? 0);
    return waits.length > 0 ? Math.min(...waits) : undefined;
  }
  return [retryAfter, details?.retryAfter].find((wait): wait is number => Number.isFinite(wait));
}

/**
 * `delay`, or what the provider asks for if that is longer. If it asks for more than `max`, waiting
 * is no use, so it stays `delay`.
 */
export function withRetryAfter(delay: number, error: unknown, max: number): number {
  const asked = retryAfterOf(error) ?? 0;
  return asked > delay && asked <= max ? asked : delay;
}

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
