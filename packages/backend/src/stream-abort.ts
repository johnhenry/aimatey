/**
 * Ends the request of a stream together with the stream, and a request that takes too long.
 *
 * @module
 */

import { linkSignals } from '@johnhenry/aimatey-utils';

/** The longest delay of `setTimeout()`. A longer one ends at once. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * A signal for one streaming request. It aborts when the caller's signal does,
 * and on `close()`, which an adapter calls when its generator ends for any
 * reason. That closes a connection that is still open: the consumer stopped,
 * even before the body was read, or the stream failed. Once the response has
 * been read to its end, it has no effect.
 *
 * Cancelling the body is not enough: there may be no reader yet, and Bun keeps
 * the connection open.
 *
 * With a `timeout`, it aborts after that many milliseconds too, with a `TimeoutError`, unless
 * `started()` or `close()` was called before. `0`, `Infinity` and more than a timer can wait
 * (about 24 days) are no limit.
 */
export function linkRequest(
  caller: AbortSignal | undefined,
  timeout: number | undefined
): {
  readonly signal: AbortSignal;
  /** The first event of the stream has come, so the time limit is met. */
  started(): void;
  close(): void;
} {
  const { signal, abort } = linkSignals(caller);
  const timer =
    timeout !== undefined && timeout > 0 && timeout <= MAX_DELAY
      ? setTimeout(
          () => abort(new DOMException(`No answer within ${timeout} ms`, 'TimeoutError')),
          timeout
        )
      : undefined;
  const started = (): void => clearTimeout(timer);
  signal.addEventListener('abort', started, { once: true });
  return {
    signal,
    started,
    close: () => {
      started();
      abort();
    },
  };
}
