/**
 * WebSocket Streaming
 *
 * Transport-agnostic WebSocket handler for real-time AI chat. Zero-dependency
 * by design: instead of bundling a WebSocket implementation, it accepts any
 * socket satisfying the structural {@link WebSocketLike} interface — Node
 * `ws` sockets, `Deno.upgradeWebSocket` sockets, Bun sockets, or browser
 * WebSockets all qualify.
 *
 * Wire protocol (JSON text frames):
 * - client → server: `{ type: 'chat', id, request }`, `{ type: 'cancel', id }`
 * - server → client: `{ type: 'start' | 'chunk' | 'done' | 'error', id, ... }`
 *   plus periodic `{ type: 'ping' }` heartbeats
 *
 * @module
 */

import { maskIdentifiers } from '@johnhenry/aimatey-errors';
import type { Bridge } from '@johnhenry/aimatey-core';
import {
  checkServerBridge,
  createRequestGuard,
  checkRequestOrigin,
  isAllowedHost,
  normalizeHosts,
  normalizeOrigins,
  withoutPrincipal,
  type AllowedOrigins,
  type OriginRequest,
} from '@johnhenry/aimatey-utils';

/**
 * Structural WebSocket interface (satisfied by ws, Deno, Bun, browsers).
 */
export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** DOM-style listener registration. */
  addEventListener?(type: 'message' | 'close' | 'error', listener: (event: unknown) => void): void;
  /** Node ws-style listener registration. */
  on?(type: 'message' | 'close' | 'error', listener: (...args: unknown[]) => void): void;
}

/**
 * Client → server messages.
 */
export type WebSocketClientMessage =
  | { type: 'chat'; id: string; request: unknown }
  | { type: 'cancel'; id: string }
  | { type: 'pong' };

/**
 * Server → client messages.
 */
export type WebSocketServerMessage =
  | { type: 'start'; id: string }
  | { type: 'chunk'; id: string; chunk: unknown }
  | { type: 'done'; id: string }
  | { type: 'error'; id: string | null; error: { message: string; code?: string } }
  | { type: 'ping' };

/**
 * Options for the WebSocket handler.
 */
export interface WebSocketHandlerOptions {
  /**
   * Maximum concurrent streams per connection. A cancelled stream counts until it has ended,
   * because a backend can ignore the abort signal. A `chat` that needs its place waits for it,
   * and gets an `error` when the place is not free after 10 seconds. @default 5
   */
  maxConcurrentStreams?: number;

  /** Heartbeat interval in milliseconds (0 disables). @default 30000 */
  heartbeatMs?: number;

  /**
   * Origins whose pages may connect, besides those of the server itself. Browsers do not
   * apply CORS to WebSockets: without a check, every website that a user of the server
   * visits can connect, send prompts and read the answers.
   *
   * The handler needs the upgrade request for the check; see {@link createWebSocketHandler}.
   */
  allowedOrigins?: AllowedOrigins;

  /**
   * Host names of the server, for a server that is only for your computer or your network;
   * `[]` for one on localhost. A connection under another name is closed, see `allowedHosts`
   * of the HTTP handlers. Not checked by default.
   */
  allowedHosts?: readonly string[];

  /**
   * Let clients use what is up to the owner of the key: tools that the provider runs, such as web
   * search and code execution, files of the workspace, and fields that change the price or where
   * the data goes, such as `service_tier`, `store` and `inference_geo`. Without it they are left
   * out, with a warning in the IR; you can set them yourself in a middleware. Default: `false`.
   */
  providerTools?: boolean;

  /**
   * Error observability hook. It gets the full error of a chat, whose text for the client is
   * masked. Without it, these are logged with `console.error`, and refused connections with
   * `console.warn`.
   */
  onError?: (error: Error) => void;
}

/** How long a `chat` waits for the end of a cancelled stream. */
const PLACE_TIMEOUT_MS = 10_000;

/** The text of an error. `String()` throws for some values. */
function textOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'The request failed';
}

/**
 * Create a per-connection handler streaming chat over a WebSocket.
 *
 * @example
 * ```typescript
 * import { WebSocketServer } from 'ws';
 * import { createWebSocketHandler } from '@johnhenry/aimatey-http/websocket';
 *
 * const handleSocket = createWebSocketHandler(bridge);
 * new WebSocketServer({ port: 8080 }).on('connection', handleSocket);
 * ```
 *
 * `ws` passes the upgrade request as the second argument. The handler then closes the
 * connection of a page whose origin is not allowed, with the code 1008. Where the socket
 * comes without the request, as in Deno and Bun, pass it too, or check it before the
 * upgrade with {@link isWebSocketRequestAllowed}:
 *
 * @example
 * ```typescript
 * Deno.serve((request) => {
 *   if (!isWebSocketRequestAllowed(request, ['https://app.example.com'])) {
 *     return new Response('Origin not allowed', { status: 403 });
 *   }
 *   const { socket, response } = Deno.upgradeWebSocket(request);
 *   handleSocket(socket, request);
 *   return response;
 * });
 * ```
 */
export function createWebSocketHandler(
  bridge: Bridge,
  options: WebSocketHandlerOptions = {}
): (socket: WebSocketLike, request?: OriginRequest) => void {
  checkServerBridge(bridge, options.providerTools === true);
  const maxConcurrentStreams = options.maxConcurrentStreams ?? 5;
  const heartbeatMs = options.heartbeatMs ?? 30000;

  const { onError } = options;
  /** Call `onError`. An error in it must not end the process. */
  const report = (error: unknown): void => {
    const failed = (): void =>
      console.error('The onError function of the WebSocket handler failed');
    try {
      const done: unknown = onError?.(error instanceof Error ? error : new Error(textOf(error)));
      // Also of an async function, whose promise nobody waits for
      Promise.resolve(done).catch(failed);
    } catch {
      failed();
    }
  };
  const guard = createRequestGuard({
    allowedOrigins: options.allowedOrigins,
    allowedHosts: options.allowedHosts,
    originSetting: (origin) =>
      `set the option \`allowedOrigins: [${origin}]\` of the WebSocket handler`,
    hostSetting: (host) => `set the option \`allowedHosts: [${host}]\` of the WebSocket handler`,
    warn: onError && ((message) => report(new Error(message))),
  });

  return (socket: WebSocketLike, request?: OriginRequest): void => {
    // Something else than a request can be here, for example an index.
    if (request?.headers && guard(request).refused) {
      // The client can still send invalid frames. `ws` reports them as an `error` event, and
      // without a listener that ends the process.
      const ignore = (): void => {};
      if (socket.on) {
        socket.on('error', ignore);
      } else {
        socket.addEventListener?.('error', ignore);
      }
      try {
        socket.close(1008, 'Not allowed. The log of the server says what to set.');
      } catch {
        // The WebSocket of browsers allows only 1000 and 3000 to 4999 here.
        socket.close();
      }
      return;
    }

    const activeStreams = new Map<string | number, AbortController>();
    let closed = false;
    /** Streams that have not ended. A cancelled one counts: a backend can ignore the signal. */
    let running = 0;
    /** Wakes the requests that wait for the end of a cancelled stream. At most the limit. */
    const waiting = new Set<() => void>();
    const wake = (): void => {
      for (const resume of waiting) {
        resume();
      }
      waiting.clear();
    };

    const sendMessage = (message: WebSocketServerMessage): void => {
      try {
        socket.send(JSON.stringify(message));
      } catch (error) {
        report(error);
      }
    };

    let heartbeat: ReturnType<typeof setInterval> | undefined;
    if (heartbeatMs > 0) {
      heartbeat = setInterval(() => sendMessage({ type: 'ping' }), heartbeatMs);
      if (typeof heartbeat === 'object' && 'unref' in heartbeat) {
        heartbeat.unref();
      }
    }

    const cleanup = (): void => {
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
      }
      for (const controller of activeStreams.values()) {
        controller.abort();
      }
      activeStreams.clear();
      wake();
    };

    const runChat = async (id: string, request: unknown): Promise<void> => {
      if (activeStreams.has(id)) {
        // Not with this id: the client would take it for the end of the stream that runs.
        sendMessage({
          type: 'error',
          id: null,
          error: { message: 'A stream with this id is still running. Use another id' },
        });
        return;
      }
      if (activeStreams.size >= maxConcurrentStreams) {
        sendMessage({
          type: 'error',
          id,
          error: { message: `Too many concurrent streams (max ${maxConcurrentStreams})` },
        });
        return;
      }

      const controller = new AbortController();
      activeStreams.set(id, controller);
      if (running >= maxConcurrentStreams) {
        // Not for ever: a backend that ignores the signal may never end.
        let late = false;
        const timer = setTimeout(() => {
          late = true;
          wake();
        }, PLACE_TIMEOUT_MS);
        while (running >= maxConcurrentStreams && !controller.signal.aborted && !late) {
          await new Promise<void>((resolve) => waiting.add(resolve));
        }
        clearTimeout(timer);
      }
      if (controller.signal.aborted) {
        return;
      }
      if (running >= maxConcurrentStreams) {
        activeStreams.delete(id);
        sendMessage({
          type: 'error',
          id,
          error: {
            message: `Too many concurrent streams (max ${maxConcurrentStreams}): a cancelled stream has not ended yet`,
          },
        });
        return;
      }
      running++;
      sendMessage({ type: 'start', id });

      let reported = false;
      /** The text for the client. The full one goes to the operator. */
      const describe = (error: unknown): string => {
        if (!reported) {
          reported = true;
          if (onError) {
            report(error);
          } else {
            console.error('WebSocket chat error:', error);
          }
        }
        return maskIdentifiers(textOf(error));
      };

      try {
        const stream = bridge.chatStream(withoutPrincipal(request), {
          signal: controller.signal,
          providerTools: options.providerTools === true,
          describeError: describe,
        });
        for await (const chunk of stream) {
          if (controller.signal.aborted) {
            break;
          }
          sendMessage({ type: 'chunk', id, chunk });
        }
        if (!controller.signal.aborted) {
          sendMessage({ type: 'done', id });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          sendMessage({
            type: 'error',
            id,
            error: { message: describe(error) },
          });
        }
      } finally {
        // After a `cancel`, a new stream can have the id.
        if (activeStreams.get(id) === controller) {
          activeStreams.delete(id);
        }
        running--;
        wake();
      }
    };

    const answerMessage = (raw: unknown): void => {
      let parsed: unknown;
      try {
        const text =
          typeof raw === 'string'
            ? raw
            : raw instanceof Uint8Array
              ? new TextDecoder().decode(raw)
              : String(raw);
        parsed = JSON.parse(text);
      } catch {
        sendMessage({ type: 'error', id: null, error: { message: 'Malformed JSON message' } });
        return;
      }

      // JSON can be anything, also `null` and objects that `String()` cannot convert.
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('type' in parsed) ||
        typeof parsed.type !== 'string'
      ) {
        sendMessage({
          type: 'error',
          id: null,
          error: { message: "A message has to be an object with a string as 'type'" },
        });
        return;
      }
      const message = parsed as WebSocketClientMessage;

      switch (message.type) {
        case 'chat': {
          const id: unknown = message.id;
          // The type says string; a number has always worked too.
          const valid = (typeof id === 'string' && id !== '') || typeof id === 'number';
          if (!valid || message.request === undefined) {
            sendMessage({
              type: 'error',
              id: valid ? message.id : null,
              error: { message: "'chat' requires 'id' and 'request'" },
            });
            return;
          }
          void runChat(message.id, message.request);
          break;
        }

        case 'cancel':
          activeStreams.get(message.id)?.abort();
          activeStreams.delete(message.id);
          wake();
          break;

        case 'pong':
          break;

        default:
          sendMessage({
            type: 'error',
            id: null,
            error: {
              message: `Unknown message type: ${(message as { type: string }).type.slice(0, 100)}`,
            },
          });
      }
    };

    // An error in a listener of `ws` ends the process.
    const onMessage = (raw: unknown): void => {
      if (closed) {
        return;
      }
      try {
        answerMessage(raw);
      } catch (error) {
        report(error);
        sendMessage({ type: 'error', id: null, error: { message: 'Message failed' } });
      }
    };

    // Support both listener styles; extract data from DOM MessageEvent
    if (socket.on) {
      socket.on('message', (data) => onMessage(data));
      socket.on('close', cleanup);
      socket.on('error', cleanup);
    } else if (socket.addEventListener) {
      socket.addEventListener('message', (event) =>
        onMessage((event as { data?: unknown }).data ?? event)
      );
      socket.addEventListener('close', cleanup);
      socket.addEventListener('error', cleanup);
    }
  };
}

/**
 * Whether to accept the upgrade request of a WebSocket: it comes from a page of the server
 * itself, from one of `allowedOrigins`, or not from a web page. With `allowedHosts`, also
 * whether it was sent to one of these names, `localhost` or an IP address.
 */
export function isWebSocketRequestAllowed(
  request: OriginRequest,
  allowedOrigins?: AllowedOrigins,
  allowedHosts?: readonly string[]
): boolean {
  const hosts = normalizeHosts(allowedHosts);
  return (
    checkRequestOrigin(request, normalizeOrigins(allowedOrigins)).allowed &&
    (hosts === undefined || isAllowedHost(request, hosts))
  );
}

/**
 * Attach the handler to a `ws`-style server's connection event.
 */
export function attachWebSocketServer(
  server: {
    on(
      event: 'connection',
      listener: (socket: WebSocketLike, request?: OriginRequest) => void
    ): void;
  },
  bridge: Bridge,
  options?: WebSocketHandlerOptions
): void {
  server.on('connection', createWebSocketHandler(bridge, options));
}
