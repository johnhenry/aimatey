/**
 * Streaming Handler
 *
 * Handles Server-Sent Events (SSE) streaming for HTTP responses.
 *
 * @module
 */

import type { ServerResponse } from 'node:http';
import type { Bridge } from '@johnhenry/aimatey-core';
import {
  sendSSEHeaders,
  sendSSEChunk,
  sendSSEDone,
  sendSSEError,
  sendSSEEvent,
} from './response-formatter.js';

/**
 * Handle streaming request
 */
export async function handleStreamingRequest(
  bridge: Bridge,
  request: any,
  res: ServerResponse,
  format: 'openai' | 'anthropic' | 'generic' = 'generic',
  headers: Record<string, string> = {}
): Promise<void> {
  // Send SSE headers
  sendSSEHeaders(res, headers);

  try {
    // Get streaming response from bridge
    const stream = bridge.chatStream(request, { signal: createDisconnectSignal(res) });

    // Stream chunks to client
    for await (const chunk of stream) {
      // Check if response is still writable
      if (!res.writable) {
        break;
      }

      // Format and send chunk based on provider format
      if (format === 'anthropic') {
        // Anthropic uses named events
        sendAnthropicChunk(res, chunk);
      } else {
        // OpenAI and generic use data-only format
        sendSSEChunk(res, chunk);
      }
    }

    // Send done marker (OpenAI style)
    if (format === 'openai' || format === 'generic') {
      sendSSEDone(res);
    } else {
      // Anthropic doesn't use [DONE] marker, just end the stream
      res.end();
    }
  } catch (error) {
    // Send error in stream
    sendSSEError(res, error instanceof Error ? error : new Error(String(error)), format);
  }
}

/**
 * Send Anthropic-formatted SSE chunk
 */
function sendAnthropicChunk(res: ServerResponse, chunk: any): void {
  // Anthropic uses event types
  if (chunk.type) {
    sendSSEEvent(res, chunk.type, chunk);
  } else {
    sendSSEChunk(res, chunk);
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

/**
 * A signal that is aborted when the client disconnects before the response has
 * ended. Unlike {@link createAbortController}, it stays quiet after a response
 * that was sent completely. Undefined for a response without events (a mock).
 *
 * When Node.js closes the connection because it was idle for too long
 * (`server.setTimeout()`, `res.setTimeout()`), the client was still waiting. The
 * reason is then a `TimeoutError`, which a `Router` counts as a failure.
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
  const onClose = (): void => {
    // A connection that is kept alive serves more responses.
    socket?.removeListener('timeout', onTimeout);
    if (!res.writableEnded) {
      controller.abort(new DOMException('The client disconnected', 'AbortError'));
    }
  };
  if (res.closed) {
    onClose();
  } else {
    socket?.on('timeout', onTimeout);
    res.once('close', onClose);
  }
  return controller.signal;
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
