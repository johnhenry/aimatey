/**
 * Next.js Server Utilities
 *
 * Server-side utilities for Next.js App Router and API Routes.
 *
 * @module
 */

import type { Bridge } from '@johnhenry/aimatey-core';
import { decisiveFailure, maskIdentifiers, toUserMessage } from '@johnhenry/aimatey-errors';
import {
  checkServerBridge,
  createRequestGuard,
  escapeControlCharacters,
  linkSignals,
  type AllowedOrigins,
  type LinkedSignal,
} from '@johnhenry/aimatey-utils';

/**
 * Streaming response options.
 */
export interface StreamingResponseOptions {
  /** Response headers */
  headers?: Record<string, string>;
  /** Response status code */
  status?: number;
}

/**
 * A response body that sends the items of `stream`. When the client disconnects,
 * the runtime cancels the body: `link` is aborted and the iterator is closed.
 */
function toBody<T>(
  stream: AsyncIterable<T>,
  encode: (item: T) => string | Uint8Array,
  { end, link }: { end?: string; link?: LinkedSignal } = {}
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = stream[Symbol.asyncIterator]();
  let cancelled = false;

  /** Close the iterator, without waiting: a generator first finishes its current step. */
  const close = async (): Promise<void> => {
    try {
      await iterator.return?.();
    } catch {
      // Nobody is there to see it.
    }
  };

  return new ReadableStream({
    async start(controller) {
      try {
        for (;;) {
          const result = await iterator.next();
          if (cancelled) {
            return;
          }
          if (result.done) {
            break;
          }
          const item = encode(result.value);
          // Not `typeof item === 'string'`: JavaScript can yield `undefined`, which encodes to nothing
          controller.enqueue(item instanceof Uint8Array ? item : encoder.encode(item));
        }
        if (end) {
          controller.enqueue(encoder.encode(end));
        }
        controller.close();
      } catch (error) {
        if (!cancelled) {
          void close();
          controller.error(error);
        }
      } finally {
        link?.release();
      }
    },
    cancel() {
      cancelled = true;
      link?.abort(new DOMException('The client disconnected', 'AbortError'));
      void close();
    },
  });
}

/** Text and bytes as they are. The type asks for them, but JavaScript and an `any` do not. */
function textOrBytes(chunk: unknown): string | Uint8Array {
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (chunk instanceof ArrayBuffer) {
    return new Uint8Array(chunk);
  }
  if (typeof chunk === 'object') {
    const error = new TypeError(
      'createStreamingResponse() sends text and bytes as they are, but the stream has objects. ' +
        'Use createSSEResponse() for the stream of a Bridge.'
    );
    // The status is sent already, and not every runtime shows why a body broke off
    console.error(error);
    throw error;
  }
  return chunk as string;
}

/**
 * Create a streaming Response for Next.js App Router. It sends the chunks as they are, so they
 * have to be text or bytes: your own, or complete events of a `Bridge` whose frontend writes them
 * (`yieldsFramedEvents`, as `MistralFrontendAdapter`). The other frontends yield objects; use
 * {@link createSSEResponse} for them.
 *
 * When the client disconnects, the stream is closed. A stream that waits for a
 * provider at that moment only stops at once if it also gets `request.signal`.
 *
 * @param stream - Async iterable of texts or bytes, such as a file stream. At another object, the body breaks off with a `TypeError`
 * @param options - Response options
 * @returns Web Response with streaming body
 *
 * @example
 * ```typescript
 * // app/api/chat/route.ts
 * import { createStreamingResponse } from '@johnhenry/aimatey-react-nextjs/server';
 * import { Bridge } from '@johnhenry/aimatey-core';
 * import { toUserMessage } from '@johnhenry/aimatey-errors';
 * import { MistralFrontendAdapter } from '@johnhenry/aimatey-frontend';
 *
 * const bridge = new Bridge(new MistralFrontendAdapter(), backend);
 *
 * export async function POST(request: Request) {
 *
 *   // Without `describeError`, the client gets the text of the provider's error as it is
 *   const stream = bridge.chatStream(await request.json(), {
 *     signal: request.signal,
 *     describeError: (error) => {
 *       console.error(error);
 *       return toUserMessage(error);
 *     },
 *   });
 *   return createStreamingResponse(stream);
 * }
 * ```
 */
export function createStreamingResponse(
  stream: AsyncIterable<string | Uint8Array | ArrayBuffer> | ReadableStream<Uint8Array>,
  options: StreamingResponseOptions = {}
): Response {
  const { headers = {}, status = 200 } = options;

  const body =
    stream instanceof ReadableStream
      ? stream
      : toBody<string | Uint8Array | ArrayBuffer>(stream, textOrBytes);

  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...headers,
    },
  });
}

/**
 * Create a Server-Sent Events (SSE) response.
 *
 * When the client disconnects, the stream is closed, as in {@link createStreamingResponse}.
 * Use that one for the stream of a `Bridge` whose frontend yields complete events
 * (`yieldsFramedEvents`, as `MistralFrontendAdapter`): here they would be framed twice.
 *
 * @param stream - Async iterable of data objects
 * @param options - Response options
 * @returns Web Response with SSE body
 *
 * @example
 * ```typescript
 * // app/api/chat/route.ts
 * import { createSSEResponse } from '@johnhenry/aimatey-react-nextjs/server';
 * import { toUserMessage } from '@johnhenry/aimatey-errors';
 *
 * export async function POST(request: Request) {
 *   // Without `describeError`, the client gets the text of the provider's error as it is
 *   const stream = bridge.chatStream(await request.json(), {
 *     signal: request.signal,
 *     describeError: (error) => {
 *       console.error(error);
 *       return toUserMessage(error);
 *     },
 *   });
 *   return createSSEResponse(stream);
 * }
 * ```
 */
export function createSSEResponse<T>(
  stream: AsyncIterable<T>,
  options: StreamingResponseOptions = {}
): Response {
  return sseResponse(stream, options);
}

/** `framed`: the strings of the stream are complete events, the end included. */
interface SSEBodyOptions {
  link?: LinkedSignal;
  framed?: boolean;
}

function sseResponse<T>(
  stream: AsyncIterable<T>,
  { headers = {}, status = 200 }: StreamingResponseOptions = {},
  { link, framed = false }: SSEBodyOptions = {}
): Response {
  const body = toBody(
    stream,
    (data) => (framed && typeof data === 'string' ? data : `data: ${JSON.stringify(data)}\n\n`),
    { end: framed ? undefined : 'data: [DONE]\n\n', link }
  );

  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...headers,
    },
  });
}

/**
 * Options for creating a chat handler.
 */
export interface CreateChatHandlerOptions {
  /** Bridge instance or factory */
  bridge: Bridge | (() => Bridge | Promise<Bridge>);
  /** Request validation */
  validate?: (body: unknown) => boolean;
  /**
   * Changes the body of the client. Of the result, only `messages` (role and text), `model`,
   * `temperature`, `maxTokens` and `stream` count. For other fields, use `toRequest`.
   */
  transformRequest?: (body: ChatRequestBody) => ChatRequestBody;
  /**
   * Makes the whole request, in the format of the frontend of the bridge. It is needed for
   * frontends whose requests have no list of `messages` with a role and a text, such as those
   * for Gemini and `GenericFrontendAdapter`, and for fields such as `tools`. Not together with
   * `transformRequest`.
   *
   * The result is used as it is, so pick the fields one by one: `...body` passes everything
   * that the browser sends, `metadata` and `tools` included. Take the user from the session,
   * with the headers of `request`, and not from `body`. The body of `request` is already read.
   * Never return the client's `metadata` as it is, but set `principal` yourself: a cache gives
   * the answers for that name to whoever claims it.
   *
   * The answer is a stream unless `stream` is `false` in the result, or in `body` if the
   * result does not have it.
   *
   * @example
   * ```typescript
   * toRequest: ({ messages }) => ({
   *   model: 'the-model',
   *   contents: messages.map(({ role, content }) => ({
   *     role: role === 'assistant' ? 'model' : 'user',
   *     parts: [{ text: content }],
   *   })),
   * })
   * ```
   */
  toRequest?: (body: ChatRequestBody, request: Request) => object | Promise<object>;
  /**
   * Changes the text of the answer, whatever the frontend of the bridge is. It gets the text
   * of each chunk, or the whole text for a request with `stream: false`, and returns the new
   * one. Anything but a string, also a promise, fails the request.
   *
   * A chunk can end in the middle of a word, so a simple `text.replace(...)` is no safe
   * filter: a word that comes in two chunks passes. Tool calls and their arguments are not
   * changed. Middleware of the bridge, for example a cache or a log, gets the text from
   * before the change.
   */
  transformChunk?: (text: string) => string;
  /**
   * Makes the answer to an error. Without it, the browser gets a 500, or a 504 for a provider that
   * takes too long, with `error`, the message of the error, and `userMessage`, a fixed sentence for
   * its code, or a 400 for a request without messages. In the message, accounts, users, projects,
   * addresses in a private network and rests of keys are masked. The log or this function gets the
   * full error. For an error thrown by `toRequest`, `transformRequest`, `validate`,
   * `transformChunk` or the function that gives the bridge, `error` is a general text.
   *
   * If it returns nothing, for example because it only logs, the browser gets that answer too.
   *
   * It is also called for an error in a stream that has begun. Its answer is not used then: the
   * browser gets the error in the stream.
   */
  onError?: (error: Error) => Response | void | Promise<Response | void>;
  /**
   * Send only the fixed sentence of `userMessage` for an error, also in a stream. Use it when
   * people that you do not know use the app: masking goes by patterns, which never find
   * everything. @default false
   */
  onlyUserMessages?: boolean;
  /**
   * Origins whose pages may use the route, besides those of the app itself. Requests from
   * other pages are answered with 403. The handler does not send CORS headers: for a page
   * that has to read the answers, also set them, for example in `next.config.js`.
   */
  allowedOrigins?: AllowedOrigins;
  /**
   * Host names of the app, if it is only for your computer or your network; `[]` for one on
   * localhost. Requests under another name are answered with 403, see `allowedHosts` of the
   * HTTP handlers in `@johnhenry/aimatey-http`. Not checked by default.
   */
  allowedHosts?: readonly string[];
  /**
   * Let clients use what is up to the owner of the key: tools that the provider runs, such as web
   * search and code execution, files of the workspace, and fields that change the price or where
   * the data goes, such as `service_tier`, `store` and `inference_geo`. Without it they are left
   * out, with a warning in the IR; you can set them yourself in a middleware. Default: `false`.
   */
  providerTools?: boolean;
}

/**
 * Chat request body structure.
 */
export interface ChatRequestBody {
  /** Chat messages */
  messages: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
  }>;
  /** Model to use */
  model?: string;
  /** Temperature */
  temperature?: number;
  /** Max tokens */
  maxTokens?: number;
  /** Stream response */
  stream?: boolean;
  /** Additional options */
  [key: string]: unknown;
}

/** The frontends that cannot read a list of `messages` with a role and a text. */
const OTHER_REQUESTS: readonly unknown[] = [
  'gemini-frontend',
  'ollama-generate-frontend',
  'chrome-ai-frontend',
];

/** A mistake in the options of a route: the client does not get the text. */
class ChatHandlerOptionsError extends Error {}

/** A request without messages: a 400, before a stream begins. */
class NoMessagesError extends Error {
  override readonly name = 'NoMessagesError';
  constructor() {
    super('The request has no messages');
  }
}

/** Whether `request`, in the format of the frontend, has no messages. */
async function isWithoutMessages(bridge: Bridge, request: object): Promise<boolean> {
  try {
    const ir = await (bridge as Partial<Bridge>).frontend?.toIR?.(request);
    return ir?.messages.length === 0;
  } catch {
    // The bridge says what is wrong with it
    return false;
  }
}

function checkFrontend(bridge: Bridge): void {
  // A bridge for a test can be without one
  const { name, provider } = (bridge as Partial<Bridge>).frontend?.metadata ?? {};
  // The name of a GenericFrontendAdapter is an option of it
  if (OTHER_REQUESTS.includes(name) || provider === 'Generic') {
    throw new ChatHandlerOptionsError(
      `createChatHandler() cannot make a request for '${name}' by itself: set the option \`toRequest\``
    );
  }
}

/** The text of an error for a client. When every backend failed, it is that of one of them. */
function maskedText(error: unknown): string {
  const { message } = (decisiveFailure(error) ?? {}) as { message?: unknown };
  return typeof message === 'string' ? maskIdentifiers(message) : 'Internal server error';
}

/** The fields that a client may set, under the names that the frontends read. */
function requestOf(bridge: Bridge, body: ChatRequestBody): object {
  const { messages, model, temperature, maxTokens } = body;
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new NoMessagesError();
  }
  const isOllama = (bridge as Partial<Bridge>).frontend?.metadata?.name === 'ollama-frontend';
  return {
    messages: messages.map(({ role, content }) => ({ role, content })),
    model,
    temperature,
    maxTokens,
    max_tokens: maxTokens,
    ...(isOllama ? { options: { temperature, num_predict: maxTokens } } : {}),
  };
}

/**
 * Create a chat API route handler for Next.js.
 *
 * When the client disconnects, the request to the provider is cancelled.
 *
 * @param options - Handler options
 * @returns Route handler function
 *
 * @example
 * ```typescript
 * // app/api/chat/route.ts
 * import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
 * import { Bridge } from '@johnhenry/aimatey-core';
 * import { OpenAIBackend } from '@johnhenry/aimatey-backend/openai';
 *
 * const bridge = new Bridge({
 *   backend: new OpenAIBackend({ apiKey: process.env.OPENAI_API_KEY }),
 * });
 *
 * export const POST = createChatHandler({ bridge });
 * ```
 */
export function createChatHandler(options: CreateChatHandlerOptions) {
  const {
    bridge: bridgeOrFactory,
    validate,
    transformRequest,
    toRequest,
    transformChunk,
    onError,
    onlyUserMessages = false,
    allowedOrigins,
    allowedHosts,
    providerTools = false,
  } = options;
  if (transformRequest && toRequest) {
    throw new ChatHandlerOptionsError(
      'createChatHandler() takes `transformRequest` or `toRequest`, not both'
    );
  }
  if (typeof bridgeOrFactory !== 'function') {
    checkServerBridge(bridgeOrFactory, providerTools === true);
    if (!toRequest) {
      checkFrontend(bridgeOrFactory);
    }
  }
  const guard = createRequestGuard({
    allowedOrigins,
    allowedHosts,
    originSetting: (origin) =>
      `set the option \`allowedOrigins: [${origin}]\` of createChatHandler()`,
    hostSetting: (host) => `set the option \`allowedHosts: [${host}]\` of createChatHandler()`,
  });

  const textFor = (error: Error): string =>
    onlyUserMessages ? toUserMessage(error) : maskedText(error);

  /** Tell the operator of an error in a stream that has begun. */
  const reportStreamError = (error: Error): void => {
    if (!onError) {
      console.error('Chat handler error:', error);
      return;
    }
    // In an async function, so that an error thrown at once is caught too
    void (async () => onError(error))().catch((handlerError: unknown) => {
      console.error('The onError function failed:', handlerError, 'It was called for:', error);
    });
  };

  return async function handler(request: Request): Promise<Response> {
    const { refused: error } = guard(request);
    if (error) {
      return new Response(JSON.stringify({ error }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Aborted when the client disconnects: the runtime aborts the request, or cancels the body.
    const link = linkSignals(request.signal);
    const { signal } = link;
    let streaming = false;
    // An error of a function from the options, say of a database, is not for the browser.
    let inOption = false;
    let transformFailure: { readonly error: unknown } | undefined;

    try {
      // Parse request body
      const body = (await request.json().catch((error: unknown) => {
        // The message quotes the body, and it is logged.
        throw error instanceof SyntaxError
          ? new SyntaxError(escapeControlCharacters(error.message))
          : error;
      })) as ChatRequestBody;

      // Validate if provided
      inOption = true;
      if (validate && !validate(body)) {
        return new Response(JSON.stringify({ error: 'Invalid request body' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Get bridge instance
      const bridge =
        typeof bridgeOrFactory === 'function' ? await bridgeOrFactory() : bridgeOrFactory;
      checkServerBridge(bridge, providerTools === true);

      let chatRequest: object;
      let { stream: wantsStream } = body;
      if (toRequest) {
        chatRequest = await toRequest(body, request);
        if (!chatRequest || typeof chatRequest !== 'object') {
          throw new ChatHandlerOptionsError(
            '`toRequest` of createChatHandler() returned no request'
          );
        }
        wantsStream = (chatRequest as { stream?: boolean }).stream ?? wantsStream;
        inOption = false;
        if (await isWithoutMessages(bridge, chatRequest)) {
          throw new NoMessagesError();
        }
      } else {
        checkFrontend(bridge);
        const processedBody = transformRequest ? transformRequest(body) : body;
        inOption = false;
        chatRequest = requestOf(bridge, processedBody);
        wantsStream = processedBody.stream;
      }
      inOption = false;

      const wantsText = wantsStream === false;
      const transformText =
        transformChunk &&
        ((text: string) => {
          try {
            return transformChunk(text);
          } catch (error) {
            transformFailure = { error };
            throw new Error('Internal server error');
          }
        });

      if (!wantsText) {
        // Streaming response
        const describeError = (caught: Error): string => {
          const error = transformFailure ? transformFailure.error : caught;
          reportStreamError(error instanceof Error ? error : new Error(String(error)));
          return transformFailure && !onlyUserMessages ? 'Internal server error' : textFor(caught);
        };
        const stream = bridge.chatStream(chatRequest, {
          signal,
          transformText,
          describeError,
          providerTools: providerTools === true,
        });

        const response = sseResponse(
          stream,
          {},
          { link, framed: bridge.frontend?.yieldsFramedEvents }
        );
        streaming = true;
        return response;
      } else {
        // Non-streaming response
        const response = await bridge.chat(chatRequest, {
          signal,
          transformText,
          providerTools: providerTools === true,
        });

        return new Response(JSON.stringify(response), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    } catch (caught) {
      const error = transformFailure ? transformFailure.error : caught;
      // Nobody reads the response any more, and the error is only the abort.
      if (request.signal.aborted) {
        return new Response(null, { status: 499 });
      }

      // `userMessage` is only for a text that is not a fixed one of this handler
      let userMessage: string | undefined;
      let message =
        error instanceof Error &&
        !(error instanceof ChatHandlerOptionsError) &&
        !inOption &&
        !transformFailure
          ? error.message
          : 'Internal server error';
      if (message !== 'Internal server error' && !(error instanceof NoMessagesError)) {
        message = textFor(error as Error);
        userMessage = toUserMessage(error);
      }
      if (onError) {
        try {
          const answer: unknown = await onError(
            error instanceof Error ? error : new Error(String(error))
          );
          // Not `instanceof`: a polyfill can have a class of its own
          if (answer && typeof answer === 'object' && 'status' in answer && 'headers' in answer) {
            return answer as Response;
          }
        } catch (handlerError) {
          // The client still gets the answer below, but `onError` can be there to hide the text.
          message = 'Internal server error';
          userMessage = undefined;
          console.error('The onError function failed:', handlerError);
          console.error('Chat handler error:', error);
        }
      } else {
        console.error('Chat handler error:', error);
      }
      const { code } = (inOption ? {} : (decisiveFailure(error) ?? {})) as { code?: unknown };
      const failed = code === 'PROVIDER_TIMEOUT' ? 504 : 500;
      return new Response(JSON.stringify({ error: message, userMessage }), {
        status: error instanceof NoMessagesError ? 400 : failed,
        headers: { 'Content-Type': 'application/json' },
      });
    } finally {
      // A stream releases it at its end.
      if (!streaming) {
        link.release();
      }
    }
  };
}

/**
 * Server action for chat completion.
 *
 * Next.js does not tell a server action that the client is gone, so the request to
 * the provider then goes on. Use {@link createChatHandler} if it has to stop.
 *
 * When it fails, it throws an `Error` with a text for the browser, in which identifiers of accounts
 * are masked, and logs the error itself with `console.error`.
 *
 * @example
 * ```typescript
 * // app/actions.ts
 * 'use server';
 *
 * import { createChatAction } from '@johnhenry/aimatey-react-nextjs/server';
 * import { bridge } from './bridge';
 *
 * export const chatAction = createChatAction({ bridge });
 *
 * // In component:
 * const result = await chatAction({ messages: [...] });
 * ```
 */
export function createChatAction(options: { bridge: Bridge | (() => Bridge | Promise<Bridge>) }) {
  return async function chatAction(body: ChatRequestBody) {
    let bridge: Bridge | undefined;
    try {
      const given = typeof options.bridge === 'function' ? await options.bridge() : options.bridge;
      checkServerBridge(given, false, false);
      bridge = given;
      return await bridge.chat(requestOf(bridge, body), { providerTools: false });
    } catch (error) {
      // Next.js has errors of its own with a `digest`, for example that of `redirect()`
      if (typeof error === 'object' && error !== null && 'digest' in error) {
        throw error;
      }
      console.error('Chat action error:', error);
      // Not as the `cause`: Next.js can send that to the browser too. An error of the function
      // `bridge`, say of a database, is not for the browser.
      throw new Error(bridge ? maskedText(error) : 'Internal server error');
    }
  };
}
