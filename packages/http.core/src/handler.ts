/**
 * Core HTTP Handler
 *
 * Framework-agnostic HTTP request handler that can be adapted to any framework.
 * Contains all the core logic for CORS, auth, rate limiting, routing, and streaming.
 *
 * @module
 */

import type { Bridge } from '@johnhenry/aimatey-core';
import type {
  GenericRequest,
  GenericResponse,
  CoreHandlerOptions,
  ParsedGenericRequest,
} from './types.js';
import { GenericRateLimiter } from './rate-limiter.js';
import { RouteMatcher, applyPathPrefix } from './route-matcher.js';
import { createHealthCheck, createReadinessCheck, createLivenessCheck } from './health.js';
import { createMetricsHandler } from './metrics.js';
import {
  checkServerBridge,
  createRequestGuard,
  irToOpenAIEmbedResponse,
  openaiEmbedRequestToIR,
  withoutPrincipal,
} from '@johnhenry/aimatey-utils';
import { corsHeaders, normalizeCORSOptions, preflightHeaders } from './cors.js';
import { maskIdentifiers, toUserMessage } from '@johnhenry/aimatey-errors';
import { detectProviderFormat, sanitizeErrorMessage } from './response-formatter.js';
import { detectStreamFraming, geminiModelFromURL, requestWantsStream } from './stream-framing.js';
import { getHTTPStatusCode } from './status-mapping.js';

/** For `onError` when the answer is sent already: it is told of the error, and can send nothing. */
const SENT_RESPONSE: GenericResponse = {
  status: () => {},
  header: () => {},
  send: () => {},
  stream: () => Promise.resolve(),
  isWritable: () => false,
  headersSent: true,
};

const pathOf = (url: string | undefined): string => (url || '').split('?')[0] ?? '';

/**
 * Core HTTP request handler (framework-agnostic)
 */
export class CoreHTTPHandler {
  private readonly bridge: Bridge;
  private readonly options: Required<
    Omit<
      CoreHandlerOptions,
      | 'validateAuth'
      | 'onError'
      | 'rateLimit'
      | 'routes'
      | 'cors'
      | 'allowedHosts'
      | 'health'
      | 'metrics'
      | 'embeddings'
    >
  > & {
    validateAuth?: CoreHandlerOptions['validateAuth'];
    onError?: CoreHandlerOptions['onError'];
    rateLimit?: CoreHandlerOptions['rateLimit'];
    routes?: CoreHandlerOptions['routes'];
    health?: CoreHandlerOptions['health'];
    metrics?: CoreHandlerOptions['metrics'];
    embeddings?: CoreHandlerOptions['embeddings'];
    corsOptions: ReturnType<typeof normalizeCORSOptions>;
  };
  private readonly rateLimiter: GenericRateLimiter | null;
  private readonly routeMatcher: RouteMatcher | null;
  private readonly routeRateLimiters = new Map<string, GenericRateLimiter>();
  private readonly healthHandlers: {
    full: (req: GenericRequest, res: GenericResponse) => Promise<void> | void;
    ready: (req: GenericRequest, res: GenericResponse) => Promise<void> | void;
    live: (req: GenericRequest, res: GenericResponse) => Promise<void> | void;
  } | null;
  private readonly metricsHandler: ((req: GenericRequest, res: GenericResponse) => void) | null;
  private readonly guard: ReturnType<typeof createRequestGuard>;

  constructor(options: CoreHandlerOptions) {
    this.bridge = options.bridge;

    // Normalize options
    const corsOptions = normalizeCORSOptions(options.cors);

    // Apply path prefix to routes if provided
    let routes = options.routes;
    if (routes && options.pathPrefix) {
      routes = applyPathPrefix(routes, options.pathPrefix);
    }

    this.options = {
      bridge: this.bridge,
      corsOptions,
      validateAuth: options.validateAuth,
      onError: options.onError,
      answerFailedOnError: options.answerFailedOnError ?? false,
      headers: options.headers || {},
      timeout: options.timeout ?? 30000,
      pathPrefix: options.pathPrefix ?? '',
      rateLimit: options.rateLimit,
      routes,
      logging: options.logging ?? false,
      log: options.log ?? (() => {}), // no-op by default
      maxBodySize: options.maxBodySize ?? 10 * 1024 * 1024, // 10MB
      streaming: options.streaming ?? true,
      providerTools: options.providerTools === true,
      health: options.health,
      metrics: options.metrics,
      embeddings: options.embeddings,
    };

    for (const bridge of [this.bridge, ...(routes ?? []).map((route) => route.bridge)]) {
      checkServerBridge(bridge, this.options.providerTools);
    }

    this.guard = createRequestGuard({
      allowedHosts: options.allowedHosts,
      originSetting: (origin) =>
        `set the \`cors\` option of the handler: \`cors: { origin: [${origin}] }\``,
      hostSetting: (host) =>
        `set the \`allowedHosts\` option of the handler: \`allowedHosts: [${host}]\``,
      warn: this.options.logging ? this.options.log : undefined,
    });

    // Create rate limiter if configured
    this.rateLimiter = this.options.rateLimit
      ? new GenericRateLimiter(this.options.rateLimit)
      : null;

    // Create route matcher if routes configured
    this.routeMatcher = this.options.routes ? new RouteMatcher(this.options.routes) : null;

    // Per-route rate limiters (replace the global limiter for their route)
    for (const route of this.options.routes ?? []) {
      if (route.rateLimit) {
        this.routeRateLimiters.set(route.path, new GenericRateLimiter(route.rateLimit));
      }
    }

    // Built-in health endpoints
    if (this.options.health?.enabled) {
      const healthCheck = createHealthCheck(this.bridge);
      this.healthHandlers = {
        full: (req, res) => healthCheck.handle(req, res),
        ready: createReadinessCheck(this.bridge),
        live: createLivenessCheck(),
      };
    } else {
      this.healthHandlers = null;
    }

    // Built-in metrics endpoint
    this.metricsHandler = this.options.metrics?.enabled
      ? createMetricsHandler({ bridge: this.bridge, prefix: this.options.metrics.prefix })
      : null;
  }

  /**
   * Dispose of the handler and release resources.
   * Call this when the handler is no longer needed to prevent memory leaks.
   */
  dispose(): void {
    for (const limiter of this.routeRateLimiters.values()) {
      limiter.dispose();
    }
    this.routeRateLimiters.clear();
    if (this.rateLimiter) {
      this.rateLimiter.dispose();
    }
  }

  /**
   * Handle HTTP request
   */
  async handle(req: GenericRequest, res: GenericResponse): Promise<void> {
    try {
      // Before anything else: CORS headers, and no answer for pages of other websites
      if (!this.acceptOrigin(req, res)) {
        return;
      }

      // Check rate limit
      if (this.rateLimiter && res.isWritable()) {
        const isLimited = await this.rateLimiter.check(req, res);
        if (isLimited) {
          return; // Rate limiter already sent response
        }
      }

      // Built-in endpoints (health, metrics, embeddings) before route matching
      if (await this.handleBuiltinEndpoints(req, res)) {
        return;
      }

      // Validate authentication
      if (this.options.validateAuth) {
        const isAuthenticated = await this.options.validateAuth(req);
        if (!isAuthenticated) {
          const format = detectProviderFormat(req.url || '');
          res.status(401);
          res.send(this.formatErrorResponse(new Error('Unauthorized'), 401, format));
          return;
        }
      }

      // Gemini names the model in the URL (`models/{model}:generateContent`),
      // not in the body: carry it into the body for the Gemini frontend.
      let body = req.body;
      const geminiModel = geminiModelFromURL(req.url || '');
      if (
        geminiModel &&
        typeof body === 'object' &&
        body !== null &&
        !Array.isArray(body) &&
        body.model === undefined
      ) {
        body = { ...body, model: geminiModel };
      }

      // Parse request (create explicit object instead of spread to ensure all properties are copied)
      const parsedRequest: ParsedGenericRequest = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: withoutPrincipal(body),
        params: req.params,
        query: req.query,
        ip: req.ip,
        // `stream: true` in the body; Gemini streams by URL (`:streamGenerateContent`)
        // and Ollama's `/api/chat` and `/api/generate` stream unless `stream: false`.
        stream: requestWantsStream(req.url || '', req.body),
      };

      // Log request if enabled
      if (this.options.logging && this.options.log) {
        this.options.log(`${parsedRequest.method} ${parsedRequest.url}`, parsedRequest.body);
      }

      // Check if request body exists for POST/PUT/PATCH
      if (['POST', 'PUT', 'PATCH'].includes(parsedRequest.method) && !parsedRequest.body) {
        const format = detectProviderFormat(parsedRequest.url || '');
        res.status(400);
        res.send(this.formatErrorResponse(new Error('Request body is required'), 400, format));
        return;
      }

      // Match route if route matcher configured
      let activeBridge = this.bridge;

      if (this.routeMatcher) {
        const matchedRoute = this.routeMatcher.match(req);

        // Per-route rate limit replaces the global one for matched routes
        if (matchedRoute) {
          const routeLimiter = this.routeRateLimiters.get(matchedRoute.config.path);
          if (routeLimiter && res.isWritable()) {
            const isLimited = await routeLimiter.check(req, res);
            if (isLimited) {
              return;
            }
          }
        }

        if (!matchedRoute) {
          res.status(404);
          res.send({ error: 'Route not found' });
          return;
        }

        // Use route-specific bridge if provided
        if (matchedRoute.config.bridge) {
          activeBridge = matchedRoute.config.bridge;
        }
      }

      // Apply custom headers
      if (this.options.headers) {
        for (const [key, value] of Object.entries(this.options.headers)) {
          res.header(key, value);
        }
      }

      // Handle streaming or non-streaming request
      if (this.options.streaming && parsedRequest.stream) {
        // Handle streaming request
        const stream = activeBridge.chatStream(parsedRequest.body, {
          throwBeforeFirstChunk: true,
          signal: res.signal,
          providerTools: this.options.providerTools,
          describeError: (error) => {
            // Not after `res.stream()`: some adapters return before the body is sent
            void this.reportStreamError(error, req);
            return maskIdentifiers(error.message);
          },
        });

        // Wait for the first chunk before committing to a streamed 200: a
        // request that fails before anything was produced (rate limit, bad
        // key, unknown model) is answered like a non-streamed failure, with
        // its HTTP status and the API's error body, which SDKs raise as
        // their typed errors.
        const iterator = stream[Symbol.asyncIterator]();
        const first = await iterator.next();

        // Convert to async generator for generic response
        async function* convertStream() {
          if (first.done) {
            return;
          }
          yield first.value;
          yield* { [Symbol.asyncIterator]: () => iterator };
        }

        // Frame the stream as the requested API does: OpenAI SSE ending in
        // [DONE], Anthropic named events, Gemini SSE or JSON array, Ollama NDJSON.
        // A frontend that yields framed events has done this itself.
        await res.stream(convertStream(), {
          framing: activeBridge.frontend?.yieldsFramedEvents
            ? 'framed'
            : detectStreamFraming(parsedRequest.url || '', parsedRequest.query),
        });
      } else {
        // Handle non-streaming request
        const response = await activeBridge.chat(parsedRequest.body, {
          signal: res.signal,
          providerTools: this.options.providerTools,
        });

        // Send response
        res.status(200);
        res.send(response);
      }

      // Log response if enabled
      if (this.options.logging && this.options.log) {
        this.options.log(`${parsedRequest.method} ${parsedRequest.url} - 200 OK`);
      }
    } catch (error) {
      // Handle errors
      await this.handleError(error as Error, req, res);
    }
  }

  /**
   * Set the CORS headers, and answer a preflight request and a request from a page whose
   * origin is not allowed.
   *
   * @returns false when the request was answered
   */
  private acceptOrigin(req: GenericRequest, res: GenericResponse): boolean {
    const cors = this.options.corsOptions;
    // Adapters pass lower-case names, an application that calls this class can have others.
    const headers = Object.fromEntries(
      Object.entries(req.headers).map(([name, value]) => [name.toLowerCase(), value])
    );
    // Without the `cors` option, the application can have CORS of its own, and that decides.
    const allowed = cors
      ? cors.origin
      : (res.getHeader?.('access-control-allow-origin') ??
        Object.entries(this.options.headers).find(
          ([name]) => name.toLowerCase() === 'access-control-allow-origin'
        )?.[1]);
    const { origin, refused } = this.guard(
      { headers, url: req.url },
      this.isLinkToBuiltinPage(req, headers) ? '*' : allowed
    );

    if (refused) {
      res.status(403);
      res.send(
        this.formatErrorResponse(new Error(refused), 403, detectProviderFormat(req.url || ''))
      );
      return false;
    }

    if (!cors) {
      return true;
    }

    for (const [name, value] of corsHeaders(cors, origin, res.getHeader?.('vary'))) {
      res.header(name, value);
    }

    if (req.method === 'OPTIONS' && origin && headers['access-control-request-method']) {
      for (const [name, value] of preflightHeaders(
        cors,
        headers['access-control-request-headers']
      )) {
        res.header(name, value);
      }
      res.status(204);
      res.send('');
      return false;
    }

    return true;
  }

  /** Whether the user followed a link to a health or metrics page. */
  private isLinkToBuiltinPage(req: GenericRequest, headers: Record<string, unknown>): boolean {
    const path = pathOf(req.url);
    const health = this.options.health?.path ?? '/health';
    return (
      req.method === 'GET' &&
      headers['sec-fetch-mode'] === 'navigate' &&
      headers['sec-fetch-dest'] === 'document' &&
      ((this.healthHandlers !== null &&
        [health, `${health}/live`, `${health}/ready`].includes(path)) ||
        (this.metricsHandler !== null && path === (this.options.metrics?.path ?? '/metrics')))
    );
  }

  /**
   * Serve built-in health/metrics/embeddings endpoints.
   *
   * @returns true when the request was handled
   */
  private async handleBuiltinEndpoints(
    req: GenericRequest,
    res: GenericResponse
  ): Promise<boolean> {
    const path = pathOf(req.url);

    // Health endpoints (GET, unauthenticated by design: probes need access)
    if (this.healthHandlers && req.method === 'GET') {
      const base = this.options.health?.path ?? '/health';
      if (path === `${base}/live`) {
        await this.healthHandlers.live(req, res);
        return true;
      }
      if (path === `${base}/ready`) {
        await this.healthHandlers.ready(req, res);
        return true;
      }
      if (path === base) {
        await this.healthHandlers.full(req, res);
        return true;
      }
    }

    // Metrics endpoint (GET; auth honored by default when configured)
    if (this.metricsHandler && req.method === 'GET') {
      const metricsPath = this.options.metrics?.path ?? '/metrics';
      if (path === metricsPath) {
        const requireAuth = this.options.metrics?.auth ?? Boolean(this.options.validateAuth);
        if (requireAuth && this.options.validateAuth) {
          const isAuthenticated = await this.options.validateAuth(req);
          if (!isAuthenticated) {
            res.status(401);
            res.send({ error: { message: 'Unauthorized' } });
            return true;
          }
        }
        this.metricsHandler(req, res);
        return true;
      }
    }

    // OpenAI-compatible embeddings endpoint (POST)
    if (this.options.embeddings?.enabled && req.method === 'POST') {
      const embedPath = this.options.embeddings.path ?? '/v1/embeddings';
      if (path === embedPath) {
        if (this.options.validateAuth) {
          const isAuthenticated = await this.options.validateAuth(req);
          if (!isAuthenticated) {
            res.status(401);
            res.send({ error: { message: 'Unauthorized' } });
            return true;
          }
        }

        const body = req.body as { model?: string; input?: string | string[] } | null;
        if (body?.input === undefined || !body.model) {
          res.status(400);
          res.send({ error: { message: "'model' and 'input' are required" } });
          return true;
        }

        try {
          const irRequest = openaiEmbedRequestToIR({
            model: body.model,
            input: body.input,
            ...(body as Record<string, unknown>),
          });
          const irResponse = await this.bridge.embed(irRequest.input, {
            model: irRequest.parameters?.model,
            dimensions: irRequest.parameters?.dimensions,
            inputType: irRequest.parameters?.inputType,
            signal: res.signal,
          });
          res.status(200);
          res.header('Content-Type', 'application/json');
          // OpenAI's format has no place for a warning, and its clients ignore other headers
          if (irResponse.metadata.warnings?.some((w) => w.category === 'model-substituted')) {
            res.header('X-Aimatey-Warning', 'model-substituted');
          }
          res.send(irToOpenAIEmbedResponse(irResponse));
        } catch (error) {
          await this.handleError(error as Error, req, res);
        }
        return true;
      }
    }

    return false;
  }

  /** Tell the operator of an error that the client got in a stream, with another text. */
  private async reportStreamError(error: Error, req: GenericRequest): Promise<void> {
    const { logging, log, onError } = this.options;
    try {
      if (logging && log) {
        log(`Error in the stream: ${req.method} ${req.url}`, error);
      } else if (!onError) {
        console.error(`Error in the stream: ${req.method} ${req.url}`, error);
      }
      await onError?.(error, req, SENT_RESPONSE);
    } catch (handlerError) {
      console.error('Reporting an error failed:', handlerError, 'It was called for:', error);
    }
  }

  private async handleError(
    error: Error,
    req: GenericRequest,
    res: GenericResponse
  ): Promise<void> {
    // Log error if enabled
    if (this.options.logging && this.options.log) {
      this.options.log(`Error: ${req.method} ${req.url}`, error);
    }

    // The client is gone, and the error is usually the abort that followed.
    if (res.signal?.aborted) {
      return;
    }

    let described = error;
    let status: number | undefined;

    // Call error handler
    if (this.options.onError) {
      try {
        const look = res.watch?.();
        await this.options.onError(error, req, res);
        const use = look?.();
        if (!use || use.touched || res.signal?.aborted) {
          return;
        }
        // It only logs, or only sets a status. Then it can be there to hide the text of the error.
        if (use.status !== undefined) {
          if (use.status >= 300 && use.status < 400 && res.getHeader?.('location')) {
            // A redirect is complete without content
            res.send('');
            return;
          }
          // Any other status below 400 is none for an error
          status = use.status >= 400 ? use.status : undefined;
          described = new Error('');
        }
      } catch (handlerError) {
        if (!this.options.answerFailedOnError || res.headersSent) {
          throw handlerError;
        }
        // The client still gets an answer: the built-in one, unless `onError` has sent one.
        console.error('The onError function failed:', handlerError, 'It was called for:', error);
        if (!res.isWritable()) {
          return;
        }
        // `onError` can be there to hide the text of the error, so send only the one of the status.
        described = new Error('');
      }
    }

    // Use built-in error formatting
    const format = detectProviderFormat(req.url || '');
    // The shared mapper, not a private copy. handler.ts used to carry its
    // own, and the two disagreed about identical input -- a timeout was 408
    // here and 504 there, among others (#105).
    const statusCode = status ?? getHTTPStatusCode(error);

    // The client gets another text, so the full one has to be somewhere
    if (
      !this.options.onError &&
      !(this.options.logging && this.options.log) &&
      sanitizeErrorMessage(error, statusCode) !== error.message
    ) {
      console.error(`Error: ${req.method} ${req.url}`, error);
    }

    res.status(statusCode);
    res.send(this.formatErrorResponse(described, statusCode, format));
  }

  /**
   * Format error response in provider-specific format
   */
  private formatErrorResponse(
    error: Error,
    statusCode: number,
    format: 'openai' | 'anthropic' | 'generic'
  ): any {
    const message = sanitizeErrorMessage(error, statusCode);
    // `message` is developer-facing; `userMessage` is what a client displays.
    const userMessage = toUserMessage(error);

    if (format === 'openai') {
      return {
        error: {
          message,
          userMessage,
          type: 'server_error',
          code: statusCode >= 500 ? 'internal_server_error' : 'invalid_request_error',
        },
      };
    }

    if (format === 'anthropic') {
      return {
        type: 'error',
        error: {
          type: statusCode >= 500 ? 'api_error' : 'invalid_request_error',
          message,
          userMessage,
        },
      };
    }

    // Generic format
    return {
      error: message,
      userMessage,
      statusCode,
    };
  }
}
