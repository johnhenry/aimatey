/**
 * Deno HTTP Adapter
 *
 * Converts Deno Request/Response to GenericRequest/GenericResponse
 *
 * @module
 */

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
 * Adapter that converts Deno Request to GenericRequest
 */
export class DenoRequestAdapter implements GenericRequest {
  private _body: any = null;

  constructor(
    private request: Request,
    private connInfo?: { remoteAddr?: { hostname?: string } }
  ) {}

  get method(): string {
    return this.request.method || 'GET';
  }

  get url(): string {
    return this.request.url || '/';
  }

  get headers(): Record<string, string> {
    const headers: Record<string, string> = {};

    this.request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    return headers;
  }

  get body(): any {
    // Return parsed body (must be set externally via setBody)
    return this._body;
  }

  get params(): Record<string, string> | undefined {
    // Params would need to be provided by routing layer
    return undefined;
  }

  get query(): Record<string, string> | undefined {
    // Parse query string from URL
    const url = new URL(this.request.url);
    const query: Record<string, string> = {};

    url.searchParams.forEach((value, key) => {
      query[key] = value;
    });

    return Object.keys(query).length > 0 ? query : undefined;
  }

  get ip(): string | undefined {
    // Try to get IP from connection info or headers
    if (this.connInfo?.remoteAddr?.hostname) {
      return this.connInfo.remoteAddr.hostname;
    }

    const forwarded = this.request.headers.get('x-forwarded-for');
    if (forwarded) {
      return forwarded.split(',')[0]?.trim();
    }

    const realIp = this.request.headers.get('x-real-ip');
    if (realIp) {
      return realIp;
    }

    return undefined;
  }

  /**
   * Set the parsed body (must be called before passing to handler)
   */
  setBody(body: any): void {
    this._body = body;
  }

  /**
   * Get the underlying Deno request object
   */
  get raw(): Request {
    return this.request;
  }
}

/**
 * Adapter that converts GenericResponse methods to Deno Response
 */
export class DenoResponseAdapter implements GenericResponse {
  private _statusCode: number = 200;
  private readonly touch: Touch = {};
  private _headers: Headers = new Headers();
  private _sent: boolean = false;
  private _response: Response | null = null;

  /** Aborted when the server cancels the streamed body, because the client is gone. */
  private readonly link: LinkedSignal;
  readonly signal: AbortSignal;

  /** @param request The signal of the request, which Deno aborts when the client disconnects */
  constructor(request?: AbortSignal) {
    this.link = linkSignals(request);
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
    return this._headers.get(name) ?? undefined;
  }

  send(data: any): void {
    if (this._sent) {
      return;
    }

    this._sent = true;
    this.link.release();

    // Clone headers to ensure they're properly set
    const headers = new Headers(this._headers);

    // Handle empty string (e.g., for CORS preflight 204 responses)
    if (data === '') {
      // 204 No Content responses cannot have a body (not even empty string)
      // Use null for 204, empty string for other status codes
      this._response = new Response(this._statusCode === 204 ? null : '', {
        status: this._statusCode,
        headers,
      });
      return;
    }

    // Create JSON response
    headers.set('Content-Type', 'application/json');
    this._response = new Response(JSON.stringify(data), {
      status: this._statusCode,
      headers,
    });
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

    // Set SSE headers
    this._headers.set('Content-Type', framer.contentType);
    this._headers.set('Cache-Control', 'no-cache');
    this._headers.set('Connection', 'keep-alive');

    this._response = new Response(stream, {
      status: this._statusCode,
      headers: this._headers,
    });

    return Promise.resolve();
  }

  watch(): () => ResponseUse {
    return watchResponse(this.touch, () => this._sent);
  }

  isWritable(): boolean {
    return !this._sent;
  }

  /**
   * Get the generated Response object
   */
  getResponse(): Response {
    if (!this._response) {
      // If no response was generated, create an error response
      return new Response('Internal Server Error', { status: 500 });
    }
    return this._response;
  }
}
