/**
 * The `timeout` of a `Bridge` and of a single call.
 *
 * @module
 */

import type { IRChatStream, IRStreamChunk } from '@johnhenry/aimatey-types';
import { AdapterError, ErrorCode } from '@johnhenry/aimatey-errors';
import { errorToStreamChunk, linkSignals } from '@johnhenry/aimatey-utils';

/** The longest delay of `setTimeout()`. A longer one ends at once. */
const MAX_DELAY = 2 ** 31 - 1;

/** The time limit of one call. */
export interface Deadline {
  /** For the backend: that of the caller, which the time limit aborts too. */
  readonly signal: AbortSignal | undefined;
  /** `work`, or a `PROVIDER_TIMEOUT` when it takes too long, also when it ignores the signal. */
  race<T>(work: Promise<T>): Promise<T>;
  /** The error of a call that failed with `error`: a `PROVIDER_TIMEOUT` if the time is over. */
  errorOf(error: Error | undefined): Error | undefined;
  /** `stream`, or an `error` chunk when its first chunk takes too long. */
  untilFirst(stream: IRChatStream): IRChatStream;
  /** Stop the timer. Call it when the call has ended. */
  release(): void;
}

/** `0`, `Infinity` and more than a timer can wait (about 24 days) are no limit. */
export function startDeadline(
  caller: AbortSignal | undefined,
  timeout: number | undefined
): Deadline {
  if (timeout === undefined || !(timeout > 0 && timeout <= MAX_DELAY)) {
    return {
      signal: caller,
      race: (work) => work,
      errorOf: (error) => error,
      untilFirst: (stream) => stream,
      release: () => {},
    };
  }

  const link = linkSignals(caller);
  const message = `No answer within ${timeout} ms`;
  let timeoutError: AdapterError | undefined;
  const createError = (cause: Error) =>
    new AdapterError({
      code: ErrorCode.PROVIDER_TIMEOUT,
      message,
      isRetryable: true,
      // For `getHTTPStatusCode()`: Gateway Timeout
      details: { httpStatus: 504 },
      cause,
      provenance: {},
    });
  let expire!: (error: AdapterError) => void;
  const expired = new Promise<never>((_, reject) => {
    expire = reject;
  });
  // It can expire while nothing waits for it
  expired.catch(() => {});
  const timer = setTimeout(() => {
    const cause = new DOMException(message, 'TimeoutError');
    // Before the backend fails with an error of its own for the signal
    expire((timeoutError = createError(cause)));
    link.abort(cause);
  }, timeout);
  const race = <T>(work: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      expired.catch(reject);
      work.then(resolve, reject);
    });

  return {
    signal: link.signal,
    race,
    // The time can pass between two tries, and then the last one has another error
    errorOf: (error) =>
      timeoutError && error && error !== timeoutError ? createError(error) : error,
    async *untilFirst(stream): IRChatStream {
      const iterator = stream[Symbol.asyncIterator]();
      let next: IteratorResult<IRStreamChunk, void>;
      try {
        next = await race(iterator.next());
      } catch (error) {
        if (!timeoutError) {
          throw error;
        }
        // Not awaited: it waits for the chunk that does not come
        iterator.return?.().catch(() => {});
        yield errorToStreamChunk(error, 0);
        return;
      }
      clearTimeout(timer);
      try {
        while (!next.done) {
          yield next.value;
          next = await iterator.next();
        }
      } finally {
        await iterator.return?.();
      }
    },
    release: () => {
      clearTimeout(timer);
      link.release();
    },
  };
}
