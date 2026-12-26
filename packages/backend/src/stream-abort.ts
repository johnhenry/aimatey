/**
 * Ends the request of a stream together with the stream.
 *
 * @module
 */

/**
 * A signal for one streaming request. It aborts when the caller's signal does,
 * and on `close()`, which an adapter calls when its generator ends for any
 * reason. That closes a connection that is still open: the consumer stopped,
 * even before the body was read, or the stream failed. Once the response has
 * been read to its end, it has no effect.
 *
 * Cancelling the body is not enough: there may be no reader yet, and Bun keeps
 * the connection open.
 */
export function linkRequest(caller?: AbortSignal): { signal: AbortSignal; close(): void } {
  const controller = new AbortController();
  return {
    signal: caller ? AbortSignal.any([caller, controller.signal]) : controller.signal,
    close: () => controller.abort(),
  };
}
