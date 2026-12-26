/**
 * Next.js Server Utilities
 *
 * Server-side utilities for Next.js App Router and API Routes.
 *
 * @module
 */

import type { Bridge } from '@johnhenry/aimatey-core';
import {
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
  encode: (item: T) => string,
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
          controller.enqueue(encoder.encode(encode(result.value)));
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

/**
 * Create a streaming Response for Next.js App Router.
 *
 * When the client disconnects, the stream is closed. A stream that waits for a
 * provider at that moment only stops at once if it also gets `request.signal`.
 *
 * @param stream - Async iterable of chunks
 * @param options - Response options
 * @returns Web Response with streaming body
 *
 * @example
 * ```typescript
 * // app/api/chat/route.ts
 * import { createStreamingResponse } from '@johnhenry/aimatey-react-nextjs/server';
 * import { Bridge } from '@johnhenry/aimatey-core';
 *
 * export async function POST(request: Request) {
 *   const { messages } = await request.json();
 *   const bridge = new Bridge({ backend, frontend });
 *
 *   const stream = bridge.chatStream({ messages }, { signal: request.signal });
 *   return createStreamingResponse(stream);
 * }
 * ```
 */
export function createStreamingResponse(
  stream: AsyncIterable<string> | ReadableStream<Uint8Array>,
  options: StreamingResponseOptions = {}
): Response {
  const { headers = {}, status = 200 } = options;

  const body = stream instanceof ReadableStream ? stream : toBody(stream, (chunk) => chunk);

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
 *
 * export async function POST(request: Request) {
 *   const stream = generateChatStream(request.signal);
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
  /** Transform request before processing */
  transformRequest?: (body: ChatRequestBody) => ChatRequestBody;
  /**
   * Transform response chunks. If the frontend yields complete events (`yieldsFramedEvents`,
   * as `MistralFrontendAdapter`), this gets the whole event and has to return one.
   */
  transformChunk?: (chunk: string) => string;
  /** Error handler */
  onError?: (error: Error) => Response | Promise<Response>;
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
    transformChunk,
    onError,
    allowedOrigins,
    allowedHosts,
  } = options;
  const guard = createRequestGuard({
    allowedOrigins,
    allowedHosts,
    originSetting: (origin) =>
      `set the option \`allowedOrigins: [${origin}]\` of createChatHandler()`,
    hostSetting: (host) => `set the option \`allowedHosts: [${host}]\` of createChatHandler()`,
  });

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

    try {
      // Parse request body
      const body = (await request.json().catch((error: unknown) => {
        // The message quotes the body, and it is logged.
        throw error instanceof SyntaxError
          ? new SyntaxError(escapeControlCharacters(error.message))
          : error;
      })) as ChatRequestBody;

      // Validate if provided
      if (validate && !validate(body)) {
        return new Response(JSON.stringify({ error: 'Invalid request body' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Get bridge instance
      const bridge =
        typeof bridgeOrFactory === 'function' ? await bridgeOrFactory() : bridgeOrFactory;

      // Transform request if provided
      const processedBody = transformRequest ? transformRequest(body) : body;

      // Check if streaming is requested
      const shouldStream = processedBody.stream !== false;

      if (shouldStream) {
        // Streaming response
        const stream = bridge.chatStream(
          {
            messages: processedBody.messages.map((m) => ({
              role: m.role,
              content: m.content,
            })),
            model: processedBody.model,
            temperature: processedBody.temperature,
            maxTokens: processedBody.maxTokens,
          },
          { signal }
        );

        // Transform chunks if needed
        const transformedStream = transformChunk
          ? transformStreamChunks(stream, transformChunk)
          : stream;

        const response = sseResponse(
          transformedStream,
          {},
          { link, framed: bridge.frontend?.yieldsFramedEvents }
        );
        streaming = true;
        return response;
      } else {
        // Non-streaming response
        const response = await bridge.chat(
          {
            messages: processedBody.messages.map((m) => ({
              role: m.role,
              content: m.content,
            })),
            model: processedBody.model,
            temperature: processedBody.temperature,
            maxTokens: processedBody.maxTokens,
          },
          { signal }
        );

        return new Response(JSON.stringify(response), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    } catch (error) {
      // Nobody reads the response any more, and the error is only the abort.
      if (request.signal.aborted) {
        return new Response(null, { status: 499 });
      }

      let message = error instanceof Error ? error.message : 'Internal server error';
      if (onError) {
        try {
          return await onError(error instanceof Error ? error : new Error(String(error)));
        } catch (handlerError) {
          // The client still gets the answer below, but `onError` can be there to hide the text.
          message = 'Internal server error';
          console.error('The onError function failed:', handlerError);
        }
      }

      console.error('Chat handler error:', error);
      return new Response(JSON.stringify({ error: message }), {
        status: 500,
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
 * Transform stream chunks with a custom transformation function.
 *
 * This internal async generator applies a transformation function to each chunk
 * in a stream. It handles both string chunks and object chunks with a 'content'
 * property, preserving the structure while transforming the text content.
 *
 * @param stream - Source async iterable of chunks (strings or objects)
 * @param transform - Transformation function to apply to each chunk's content
 * @yields Transformed chunks in their original format
 *
 * @example
 * ```typescript
 * // Used internally by createChatHandler to transform stream chunks
 * const transformedStream = transformStreamChunks(stream, (chunk) => {
 *   return chunk.toUpperCase(); // Example: convert to uppercase
 * });
 * ```
 */
async function* transformStreamChunks(
  stream: AsyncIterable<unknown>,
  transform: (chunk: string) => string
): AsyncIterable<unknown> {
  for await (const chunk of stream) {
    if (typeof chunk === 'string') {
      yield transform(chunk);
    } else if (
      chunk &&
      typeof chunk === 'object' &&
      'content' in chunk &&
      typeof (chunk as { content: string }).content === 'string'
    ) {
      yield {
        ...chunk,
        content: transform((chunk as { content: string }).content),
      };
    } else {
      yield chunk;
    }
  }
}

/**
 * Server action for chat completion.
 *
 * Next.js does not tell a server action that the client is gone, so the request to
 * the provider then goes on. Use {@link createChatHandler} if it has to stop.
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
    const bridge = typeof options.bridge === 'function' ? await options.bridge() : options.bridge;

    const response = await bridge.chat({
      messages: body.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      model: body.model,
      temperature: body.temperature,
      maxTokens: body.maxTokens,
    });

    return response;
  };
}
