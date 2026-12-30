import { ErrorCode } from '@johnhenry/aimatey-types';

/**
 * The failure to go by when several backends failed, for example for an HTTP status.
 *
 * For an `ALL_BACKENDS_FAILED` error with `backendErrors` it is the last one that a retry can
 * help with, or else the last one, so it is retryable exactly when the whole error is. Every other
 * value is returned as it is.
 *
 * Reads the fields and not the class, as an error can be of another copy of this package.
 */
export function decisiveFailure(error: unknown): unknown {
  const seen = new Set<unknown>();
  let current = error;
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    const { code, backendErrors } = current as { code?: unknown; backendErrors?: unknown };
    if (
      code !== ErrorCode.ALL_BACKENDS_FAILED ||
      !Array.isArray(backendErrors) ||
      backendErrors.length === 0
    ) {
      break;
    }
    const failures = backendErrors as Array<{ isRetryable?: unknown } | null | undefined>;
    current = failures.filter((failure) => failure?.isRetryable === true).at(-1) ?? failures.at(-1);
  }
  return current;
}
