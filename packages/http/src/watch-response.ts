import type { ServerResponse } from 'node:http';
import type { ResponseUse } from '@johnhenry/aimatey-http-core';

/** What an adapter notes about the use of its response object. */
export interface Touch {
  /** The status that was set with it */
  status?: number;
  /** Whether the response of the server was taken out of it */
  raw?: boolean;
}

/** What changes on a response of Node.js when somebody begins an answer, also one that starts later. */
function stateOf(
  res: ServerResponse,
  typeOf: () => unknown
): { status: number; type: unknown; listeners: number } {
  return {
    status: res.statusCode,
    type: typeOf(),
    // `stream.pipe(res)` and `sendFile()` add some
    listeners: (res.eventNames?.() ?? []).reduce((sum, name) => sum + res.listenerCount(name), 0),
  };
}

/**
 * Watch a response while `onError` runs. In doubt, it counts as touched: a second answer beside
 * one that has begun can end the process.
 *
 * @param answered Whether an answer was sent, as far as the server knows
 * @param res The response of Node.js, to notice code that uses it directly
 * @param typeOf The content type, for a server that keeps the headers of its own
 */
export function watchResponse(
  touch: Touch,
  answered: () => boolean,
  res?: ServerResponse,
  typeOf = (): unknown => res?.getHeader?.('content-type')
): () => ResponseUse {
  touch.raw = false;
  touch.status = undefined;
  const before = res && stateOf(res, typeOf);

  return () => {
    const { status, raw } = touch;
    const after = res && stateOf(res, typeOf);
    const touched =
      raw === true ||
      answered() ||
      // An answer without an error, such as a redirect, is one of its own
      (status !== undefined && status < 400) ||
      (before !== undefined &&
        after !== undefined &&
        (after.listeners !== before.listeners ||
          after.type !== before.type ||
          (after.status !== before.status && after.status !== status)));
    return { touched, status };
  };
}
