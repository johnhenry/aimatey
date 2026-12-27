import type { StreamErrorChunk } from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode } from '@johnhenry/aimatey-errors';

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
