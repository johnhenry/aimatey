/**
 * Streaming Handler
 *
 * Handles Server-Sent Events (SSE) streaming for HTTP responses.
 *
 * @module
 */

import type { ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Bridge } from '@johnhenry/aimatey-core';
import { maskIdentifiers } from '@johnhenry/aimatey-errors';
import { checkServerBridge, withoutPrincipal } from '@johnhenry/aimatey-utils';
import { sendSSEHeaders, sendSSEError } from './response-formatter.js';
import { createStreamFramer } from './stream-framing.js';
import type { CoreHandlerOptions } from './types.js';

/**
 * Handle streaming request. The client gets the text of an error with masked identifiers, and
 * `console.error` the full error.
 */
export async function handleStreamingRequest(
  bridge: Bridge,
  request: any,
  res: ServerResponse,
  format: 'openai' | 'anthropic' | 'generic' = 'generic',
  headers: Record<string, string> = {},
  options: Pick<CoreHandlerOptions, 'providerTools'> = {}
): Promise<void> {
  const framer = createStreamFramer(bridge.frontend?.yieldsFramedEvents ? 'framed' : format);

  let reported = false;

  // Send SSE headers
  sendSSEHeaders(res, headers);

  try {
    checkServerBridge(bridge, options.providerTools === true);

    // Get streaming response from bridge
    const stream = bridge.chatStream(withoutPrincipal(request), {
      signal: createDisconnectSignal(res),
      providerTools: options.providerTools === true,
      describeError: (error) => {
        reported = true;
        console.error('Streaming error:', error);
        return maskIdentifiers(error.message);
      },
    });

    // Stream chunks to client
    for await (const chunk of stream) {
      // Check if response is still writable
      if (!res.writable) {
        break;
      }

      res.write(framer.frame(chunk));
    }

    // `data: [DONE]` for OpenAI-style SSE, nothing for Anthropic
    const end = framer.end();
    if (end) {
      res.write(end);
    }
    res.end();
  } catch (error) {
    if (!reported) {
      console.error('Streaming error:', error);
    }
    // Send error in stream
    sendSSEError(res, error instanceof Error ? error : new Error(String(error)), format);
  }
}

/**
 * Create SSE keep-alive mechanism
 */
export class SSEKeepAlive {
  private intervalId: NodeJS.Timeout | null = null;

  /**
   * Start sending keep-alive pings
   */
  start(res: ServerResponse, intervalMs: number = 15000): void {
    this.intervalId = setInterval(() => {
      if (res.writable) {
        res.write(': ping\n\n');
      } else {
        this.stop();
      }
    }, intervalMs);
  }

  /**
   * Stop sending keep-alive pings
   */
  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}

/**
 * Handle client disconnect
 */
export function onClientDisconnect(res: ServerResponse, callback: () => void): void {
  res.on('close', callback);
  res.on('finish', callback);
  res.on('error', callback);
}

/** For each connection, what to do for its open responses when it times out. */
const timeoutCallbacks = new WeakMap<Socket, Set<() => void>>();

/**
 * Call `callback` when the connection times out, until the returned function is
 * called. One listener for all responses: a client that sends many requests at
 * once on a connection would otherwise cause a `MaxListenersExceededWarning`.
 */
function onSocketTimeout(socket: Socket, callback: () => void): () => void {
  let callbacks = timeoutCallbacks.get(socket);
  if (!callbacks) {
    const added = (callbacks = new Set());
    const listener = (): void => added.forEach((call) => call());
    // The listener stays as long as the connection, so that it is added only once.
    socket.on('timeout', listener);
    timeoutCallbacks.set(socket, callbacks);
  }
  const all = callbacks.add(callback);
  return () => void all.delete(callback);
}

/**
 * A signal that is aborted when the client disconnects before the response has
 * ended. Unlike {@link createAbortController}, it stays quiet after a response
 * that was sent completely. Undefined for a response without events (a mock).
 *
 * When Node.js closes the connection because it was idle for too long
 * (`server.setTimeout()`, `res.setTimeout()`), the client was still waiting. The
 * reason is then a `TimeoutError`, which a `Router` counts as a failure. On an
 * idle HTTP/2 connection Node.js lets open responses go on; when the application
 * closes the connection then, that counts as a cancel by the client.
 */
export function createDisconnectSignal(res: ServerResponse): AbortSignal | undefined {
  if (typeof res.once !== 'function') {
    return undefined;
  }
  const controller = new AbortController();
  // Not `res.on('timeout')`: with a listener there, Node.js leaves the connection open.
  const socket = res.req?.socket;
  const onTimeout = (): void => {
    // Not destroyed: the application handles the timeout, and the response goes on.
    if (socket.destroyed && !res.writableEnded) {
      controller.abort(new DOMException('The connection was idle for too long', 'TimeoutError'));
    }
  };
  let stopWaiting: (() => void) | undefined;
  const onClose = (): void => {
    stopWaiting?.();
    if (!res.writableEnded) {
      controller.abort(new DOMException('The client disconnected', 'AbortError'));
    }
  };
  if (res.closed) {
    onClose();
  } else {
    stopWaiting = socket && onSocketTimeout(socket, onTimeout);
    res.once('close', onClose);
  }
  return controller.signal;
}

/**
 * Break off a response whose stream failed. `res.end()` would tell the client that the
 * answer is complete; this closes the connection (HTTP/2: the stream) without an end, so
 * that reading the body fails.
 *
 * What was written before can get lost if the client has not taken it yet, for example a lot
 * of text on a slow connection, or if a middleware holds it back to compress it.
 *
 * @internal
 */
export async function breakResponse(res: ServerResponse): Promise<void> {
  // Node.js hands over what was written in the same turn only after it.
  await new Promise((resolve) => setImmediate(resolve));
  const { stream } = res as { stream?: { close?: (code: number) => void } };
  if (stream?.close) {
    stream.close(2); // INTERNAL_ERROR; `destroy()` sends NO_ERROR
  } else {
    res.destroy();
  }
}

/**
 * Check if response supports streaming
 */
export function supportsStreaming(res: ServerResponse): boolean {
  return typeof res.flushHeaders === 'function';
}

/**
 * Create streaming abort controller from response
 */
export function createAbortController(res: ServerResponse): AbortController {
  const controller = new AbortController();

  onClientDisconnect(res, () => {
    controller.abort();
  });

  return controller;
}
