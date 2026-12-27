import type { StreamErrorChunk } from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode } from '@johnhenry/aimatey-errors';
import { errorToStreamChunk } from '@johnhenry/aimatey-utils';

const isTimeout = (error: unknown): boolean =>
  (error as { name?: unknown } | null | undefined)?.name === 'TimeoutError';

/** Whether the deadline of the caller, `AbortSignal.timeout()`, has passed. */
export const isExpired = (signal: AbortSignal | undefined): signal is AbortSignal =>
  signal?.aborted === true && isTimeout(signal.reason);

/**
 * Whether the caller has cancelled the request, for example because its own client has left. That
 * is nobody's failure. A deadline that the caller set is one: the backend was too slow for it.
 */
export const isCancelled = (signal: AbortSignal | undefined): boolean =>
  signal?.aborted === true && !isExpired(signal);

/** A `PROVIDER_TIMEOUT` for an error that only says that the time is over, else the error itself. */
export function classifyTimeout(error: unknown, signal: AbortSignal | undefined): unknown {
  return !(error instanceof AdapterError) && (isTimeout(error) || isExpired(signal))
    ? errorFromChunk(errorToStreamChunk(error, 0, { signal }))
    : error;
}

/** The error an IR `error` chunk stands for. */
export function errorFromChunk(chunk: StreamErrorChunk): AdapterError {
  const { code, message, details } = chunk.error;
  const known = Object.values(ErrorCode) as string[];
  const errorCode = [details?.errorCode, code].find(
    (value): value is ErrorCode => typeof value === 'string' && known.includes(value)
  );
  return new AdapterError({
    code: errorCode ?? ErrorCode.PROVIDER_ERROR,
    message,
    isRetryable: details?.retryable === true,
    details,
    provenance: {},
  });
}
