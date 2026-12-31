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

/**
 * Whether the provider took too long, so that a server answers with 504: the code is
 * `PROVIDER_TIMEOUT`, or the provider itself answered with 504.
 *
 * Also for the `status` of the errors of SDKs, also inside the `INTERNAL_ERROR` that `Bridge` and
 * `Router` make of them, and for an error made from a chunk of a stream, which has the status in
 * `details`. Reads the fields and not the class, as `decisiveFailure()` does.
 */
export function isProviderTimeout(error: unknown): boolean {
  const { code, statusCode, status, details, cause } = (error ?? {}) as {
    code?: unknown;
    statusCode?: unknown;
    status?: unknown;
    details?: { statusCode?: unknown } | null;
    cause?: unknown;
  };
  // Some SDKs have the status as text
  if (
    code === ErrorCode.PROVIDER_TIMEOUT ||
    Number(statusCode ?? status ?? details?.statusCode) === 504
  ) {
    return true;
  }
  if (code !== ErrorCode.INTERNAL_ERROR || !cause || cause === error) {
    return false;
  }
  const { code: inner, statusCode: a, status: b } = cause as Record<string, unknown>;
  return inner === ErrorCode.PROVIDER_TIMEOUT || Number(a ?? b) === 504;
}
