/**
 * Hono HTTP Adapter
 *
 * Converts Hono Context to GenericRequest/GenericResponse
 *
 * @module
 */

import type { Context } from 'hono';
import type {
  GenericRequest,
  GenericResponse,
  GenericStreamOptions,
} from '@johnhenry/aimatey-http-core';
import type { ResponseUse } from '@johnhenry/aimatey-http-core';
import { watchResponse, type Touch } from '../watch-response.js';
import { createStreamFramer } from '@johnhenry/aimatey-http-core';
import { linkSignals, type LinkedSignal } from '@johnhenry/aimatey-utils';

/**
 * Adapter that converts Hono Context to GenericRequest
 */
export class HonoRequestAdapter implements GenericRequest {
  /** The parsed body, once {@link setBody} was called. */
  private parsed?: { body: any };

  constructor(private c: Context) {}

  get method(): string {
    return this.c.req.method || 'GET';
  }

  get url(): string {
    return this.c.req.url || '/';
  }

  get headers(): Record<string, string> {
    const headers: Record<string, string> = {};

    // Hono headers is a Headers object
    this.c.req.raw.headers.forEach((value: string, key: string) => {
      headers[key.toLowerCase()] = value;
    });

    return headers;
  }

  get body(): any {
    if (this.parsed) {
      return this.parsed.body;
    }
    // Applications for Hono 3 and 4 may have assigned the body to the context.
    // Without that, `c.body` is Hono's own method.
    const assigned: unknown = (this.c as any).body;
    return typeof assigned === 'function' ? null : (assigned ?? null);
  }

  /** Set the parsed body. Hono does not parse it by itself. */
  setBody(body: any): void {
    this.parsed = { body };
  }

  get params(): Record<string, string> | undefined {
    // Hono params are available via c.req.param()
    const params = this.c.req.param();
    return Object.keys(params).length > 0 ? params : undefined;
  }

  get query(): Record<string, string> | undefined {
    // Hono query is available via c.req.query()
    const query: Record<string, string> = {};
    const queryParams = this.c.req.query();

    for (const [key, value] of Object.entries(queryParams)) {
      if (value !== undefined) {
        query[key] = String(value);
      }
    }

    return Object.keys(query).length > 0 ? query : undefined;
  }

  get ip(): string | undefined {
    // Try to get IP from various headers
    const forwarded = this.c.req.header('x-forwarded-for');
    if (forwarded) {
      return forwarded.split(',')[0]?.trim();
    }

    const realIp = this.c.req.header('x-real-ip');
    if (realIp) {
      return realIp;
    }

    // Fallback to undefined as we can't access socket in all Hono runtimes
    return undefined;
  }

  /**
   * Get the underlying Hono context object
   */
  get raw(): Context {
    return this.c;
  }
}

/**
 * Adapter that converts GenericResponse methods to Hono Context
 */
export class HonoResponseAdapter implements GenericResponse {
  private _statusCode: number = 200;
  private readonly touch: Touch = {};
  private _headers: Map<string, string> = new Map();
  private _sent: boolean = false;

  /** Aborted when the server cancels the streamed body, because the client is gone. */
  private readonly link: LinkedSignal;
  readonly signal: AbortSignal;

  constructor(private c: Context) {
    this.link = linkSignals(c.req?.raw?.signal);
    this.signal = this.link.signal;
  }

  status(code: number): void {
    this.touch.status = code;
    if (!this._sent) {
      this._statusCode = code;
    }
  }

  header(name: string, value: string): void {
    if (!this._sent) {
      this._headers.set(name, value);
    }
  }

  getHeader(name: string): string | undefined {
    return this.responseHeaders(this._headers).get(name) ?? undefined;
  }

  send(data: any): void {
    if (this._sent) {
      return;
    }

    this._sent = true;
    this.link.release();

    const headers = this.responseHeaders(this._headers);

    // Handle empty string (e.g., for CORS preflight 204 responses)
    if (data === '') {
      // 204 No Content responses cannot have a body (not even empty string)
      // Use null for 204, empty string for other status codes
      this.respond(
        new Response(this._statusCode === 204 ? null : '', {
          status: this._statusCode,
          headers,
        })
      );
      return;
    }

    // Send JSON response
    headers.set('Content-Type', 'application/json');
    this.respond(
      new Response(JSON.stringify(data), {
        status: this._statusCode,
        headers,
      })
    );
  }

  stream(
    generator: AsyncGenerator<any, void, undefined>,
    options?: GenericStreamOptions
  ): Promise<void> {
    if (this._sent) {
      return Promise.resolve();
    }

    this._sent = true;

    const framer = createStreamFramer(options?.framing);
    const encoder = new TextEncoder();
    const { link, signal } = this;

    // Create the stream (SSE, JSON array or NDJSON, per the framing)
    const stream = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of generator) {
            if (signal.aborted) {
              break;
            }
            controller.enqueue(encoder.encode(framer.frame(chunk)));
          }

          if (signal.aborted) {
            controller.error(signal.reason);
            return;
          }

          // End the stream (`data: [DONE]` for OpenAI-style SSE)
          const end = framer.end();
          if (end) {
            controller.enqueue(encoder.encode(end));
          }

          controller.close();
        } catch (error) {
          // After a disconnect it is only the abort.
          if (!signal.aborted) {
            console.error('Streaming error:', error);
          }
          controller.error(error);
        } finally {
          link.release();
        }
      },
      cancel() {
        link.abort(new DOMException('The client disconnected', 'AbortError'));
      },
    });

    // Set SSE headers and return stream
    const own = new Map([
      ...this._headers,
      ['Content-Type', framer.contentType],
      ['Cache-Control', 'no-cache'],
      ['Connection', 'keep-alive'],
    ] as Array<[string, string]>);
    for (const [name, value] of own) {
      this.c.header(name, value);
    }

    const headers = this.responseHeaders(own);
    this.respond(new Response(stream, { status: this._statusCode, headers }));

    return Promise.resolve();
  }

  private respond(response: Response): void {
    // Hono adds the headers of an earlier `c.res` here. Its length is not that of this body.
    this.c.res = response;
    this.c.res.headers.delete('content-length');
  }

  /** The headers that the application set before the handler, and `own` over them. */
  private responseHeaders(own: Iterable<[string, string]>): Headers {
    // A new response has those of `c.res` and of `c.header()`. Up to Hono 4.0, `c.res`
    // does not have those of `c.header()`.
    const headers = new Headers(this.c.newResponse(null).headers);
    for (const [name, value] of own) {
      headers.set(name, value);
    }
    return headers;
  }

  watch(): () => ResponseUse {
    return watchResponse(this.touch, () => this._sent || this.c.finalized === true);
  }

  isWritable(): boolean {
    return !this._sent;
  }

  /**
   * Get the underlying Hono context object. Who takes it in `onError` answers with it: the
   * handler sends nothing then
   */
  get raw(): Context {
    this.touch.raw = true;
    return this.c;
  }
}
