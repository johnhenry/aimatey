import type { IRChatStream, StreamErrorChunk } from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode, maskIdentifiers } from '@johnhenry/aimatey-errors';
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
    ? errorFromChunk(
        errorToStreamChunk(error, 0, { signal }),
        error instanceof Error ? error : undefined
      )
    : error;
}

/** The error an IR `error` chunk stands for. */
export function errorFromChunk(chunk: StreamErrorChunk, cause?: Error): AdapterError {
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
    cause,
  });
}

/** What a client may know of an error besides its text. The rest can have the provider's answer. */
const PUBLIC_DETAILS: ReadonlySet<string> = new Set([
  'errorCode',
  'code',
  'type',
  'statusCode',
  'retryable',
  'retryAfter',
  'requestId',
]);

/** `stream`, with the text for its errors from `describe`. See `RequestOptions.describeError`. */
export async function* describeErrors(
  stream: IRChatStream,
  describe: (error: Error) => string,
  signal: AbortSignal | undefined
): IRChatStream {
  const known = (details: Record<string, unknown> | undefined) =>
    details &&
    Object.fromEntries(
      Object.entries(details)
        .filter(([name]) => PUBLIC_DETAILS.has(name))
        // `code` and `type` are texts of the provider too
        .map(([name, value]) => [name, typeof value === 'string' ? maskIdentifiers(value) : value])
    );
  let described: string | undefined;
  try {
    for await (const chunk of stream) {
      if (chunk.type !== 'error' || isCancelled(signal)) {
        yield chunk;
        continue;
      }
      const { code, details } = chunk.error;
      yield {
        type: 'error',
        sequence: chunk.sequence,
        error: {
          code,
          message: (described = describe(errorFromChunk(chunk))),
          ...(details && { details: known(details) }),
        },
      };
    }
  } catch (thrown) {
    if (isCancelled(signal)) {
      throw thrown;
    }
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    // Some backends give an error as a chunk and throw it too
    const message = described ?? describe(error);
    // Without the cause and the stack, which have the full text
    throw error instanceof AdapterError
      ? new AdapterError({
          code: error.code,
          message,
          isRetryable: error.isRetryable,
          details: known(error.details),
          provenance: error.provenance,
        })
      : Object.assign(new Error(message), { name: error.name });
  }
}
