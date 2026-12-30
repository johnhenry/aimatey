#!/usr/bin/env node
/**
 * Aimatey Proxy Server
 *
 * HTTP proxy server that accepts provider-format requests (e.g., OpenAI)
 * and routes them through any ai-matey backend adapter.
 *
 * Usage:
 *   ai-matey proxy --backend ./backend.mjs --port 3000 --format openai
 *
 * This allows you to use ANY backend as a drop-in replacement for OpenAI/Anthropic/etc!
 *
 * @module cli/proxy
 */

import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { Bridge } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  GeminiFrontendAdapter,
  isOpenAIStreamError,
  MistralFrontendAdapter,
  OllamaFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import {
  createStreamFramer,
  detectStreamFraming,
  geminiModelFromURL,
  isGeminiStreamURL,
  requestWantsStream,
  streamHeaders,
  type StreamFraming,
} from '@johnhenry/aimatey-http-core';
import {
  ErrorCategory,
  resolveServedModel,
  type BackendAdapter,
  type FrontendAdapter,
  type IRChatRequest,
  type IRMessage,
  type IRStreamChunk,
} from '@johnhenry/aimatey-types';
import {
  allowsEveryOrigin,
  createRequestGuard,
  escapeControlCharacters,
  isAllowedOrigin,
  normalizeOrigins,
  supportsChat,
  supportsChatStream,
  supportsDecisions,
  type AllowedOrigins,
} from '@johnhenry/aimatey-utils';
import {
  AdapterError,
  ERROR_CODE_CATEGORIES,
  ErrorCode,
  maskIdentifiers,
  parseRetryAfter,
  ValidationError,
  decisiveFailure,
} from '@johnhenry/aimatey-errors';
import { loadBackend } from './utils/backend-loader.js';
import { success, error as errorLog, info } from './utils/output-formatter.js';
import {
  decisionDialectForPath,
  decisionErrorStatus,
  decisionErrorToWire,
  decisionEscalationHeaders,
  decisionResponseToWire,
  wireToDecisionRequest,
  DecisionWireError,
  type DecisionDialect,
} from './decisions.js';

// ============================================================================
// Types
// ============================================================================

interface ProxyOptions {
  backend: string;
  port?: number;
  format?: string;
  host?: string;
  help?: boolean;
  verbose?: boolean;
  corsOrigins: string[];
  allowedHosts: string[];
  providerTools: boolean;
}

/** Who may use the proxy, besides programs on this computer. */
export interface ProxyAccessOptions {
  /** Origins whose web pages may use the proxy, or `'*'` for every website. Default: none. */
  corsOrigins?: AllowedOrigins;
  /** Names, besides `localhost` and IP addresses, under which the proxy can be reached. */
  allowedHosts?: readonly string[];
  /** Whether clients may use the tools that the provider runs on the key. Default: `false`. */
  providerTools?: boolean;
}

// ============================================================================
// Request Parsing
// ============================================================================

/**
 * Read request body as JSON.
 */
async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }

  const body = Buffer.concat(chunks).toString('utf-8');
  try {
    return JSON.parse(body);
  } catch (error) {
    // The message quotes the body, and it is logged.
    throw invalidRequest(escapeControlCharacters((error as Error).message));
  }
}

/**
 * A signal that is aborted when the client disconnects before the response has ended, so
 * that the backend does not go on for nobody.
 */
function disconnectSignal(res: ServerResponse): AbortSignal {
  const controller = new AbortController();
  // Not there on a response without events (a mock).
  res.once?.('close', () => {
    if (!res.writableEnded) {
      controller.abort(new DOMException('The client disconnected', 'AbortError'));
    }
  });
  return controller.signal;
}

// ============================================================================
// Formats
// ============================================================================

/** The formats that clients of the proxy can speak. */
const FRONTENDS: Readonly<Record<string, new () => FrontendAdapter>> = {
  openai: OpenAIFrontendAdapter,
  anthropic: AnthropicFrontendAdapter,
  gemini: GeminiFrontendAdapter,
  ollama: OllamaFrontendAdapter,
  mistral: MistralFrontendAdapter,
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function invalidRequest(message: string): ValidationError {
  return new ValidationError({
    code: ErrorCode.INVALID_REQUEST,
    message,
    validationDetails: [],
    provenance: {},
  });
}

/** The body as the frontend adapter takes it. */
function requestOf(body: unknown, format: string, url: string): Record<string, unknown> {
  if (!isObject(body)) {
    throw invalidRequest('The request body must be a JSON object');
  }
  const list = format === 'gemini' ? 'contents' : 'messages';
  const messages = body[list];
  if (!Array.isArray(messages) || !messages.every(isObject)) {
    throw invalidRequest(`The request needs \`${list}\`, a list of objects`);
  }
  if (typeof (body.stream ?? false) !== 'boolean') {
    throw invalidRequest('`stream` must be true or false');
  }
  return {
    // Gemini has the model in the URL
    ...(format === 'gemini' && { model: geminiModelFromURL(url) }),
    // For these APIs, a parameter that is `null` is one that is not there
    ...Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null)),
  };
}

/** The parameters whose limits differ from provider to provider. */
const LIMITED = [
  'temperature',
  'topP',
  'topK',
  'maxTokens',
  'frequencyPenalty',
  'presencePenalty',
] as const;

const isEmpty = ({ content }: IRMessage): boolean => content.length === 0;

/**
 * A `Bridge` for one request. The proxy is not stricter than the provider: what `Bridge`
 * refuses, a number out of its limits or a message without text, goes around its check, and
 * the provider decides. A system message without text says nothing, and is left out.
 */
function bridgeFor(frontend: FrontendAdapter, backend: BackendAdapter): Bridge {
  let original: IRChatRequest | undefined;
  const checked: FrontendAdapter = Object.create(frontend, {
    toIR: {
      value: async (request: unknown): Promise<IRChatRequest> => {
        const ir = await frontend.toIR!(request);
        const messages = ir.messages.filter(
          (message) => message.role !== 'system' || !isEmpty(message)
        );
        original = { ...ir, messages };
        return {
          ...original,
          messages: messages.map((message) =>
            isEmpty(message) ? { ...message, content: '(empty)' } : message
          ),
          parameters: Object.fromEntries(
            Object.entries(ir.parameters ?? {}).filter(
              ([name, value]) =>
                typeof value !== 'number' || !(LIMITED as readonly string[]).includes(name)
            )
          ),
        };
      },
    },
  }) as FrontendAdapter;
  const restore = (context: { request: IRChatRequest }): void => {
    const { messages, parameters } = original!;
    context.request = {
      ...context.request,
      ...(messages.some(isEmpty) && {
        messages: messages.map((message) =>
          isEmpty(message) ? { ...message, content: '' } : message
        ),
      }),
      parameters: { ...parameters, ...context.request.parameters },
    };
  };
  /** Clients expect a model in the answer. Without one the frontends write the backend's name. */
  const named = (metadata: IRChatRequest['metadata']): IRChatRequest['metadata'] => {
    const { provenance, custom } = metadata ?? {};
    const model = custom?.model ?? original?.parameters?.model;
    return resolveServedModel(provenance) || typeof model !== 'string'
      ? metadata
      : { ...metadata, provenance: { ...provenance, servedModel: model } };
  };
  return new Bridge(checked, backend)
    .use(async (context, next) => {
      restore(context);
      const response = await next();
      return { ...response, metadata: named(response.metadata) };
    })
    .useStreaming(async (context, next) => {
      restore(context);
      const stream = await next();
      return (async function* () {
        for await (const chunk of stream) {
          yield chunk.type === 'start' ? { ...chunk, metadata: named(chunk.metadata) } : chunk;
        }
      })();
    });
}

function framingOf(frontend: FrontendAdapter, format: string, url: string): StreamFraming {
  if (frontend.yieldsFramedEvents) {
    return 'framed';
  }
  return format === 'gemini' && isGeminiStreamURL(url)
    ? detectStreamFraming(url)
    : (format as StreamFraming);
}

/** The status and the body of an error, as the API of the client's format has them. */
async function errorAnswer(
  thrown: unknown,
  frontend: FrontendAdapter
): Promise<{ status: number; body: unknown; retryAfter?: number }> {
  // `Bridge` wraps an error that is not an `AdapterError`, or is one of another copy of the package
  const { code: outer, cause } = thrown as { code?: string; cause?: unknown };
  // When every backend failed, the client gets one of the failures
  const error = decisiveFailure(outer === ErrorCode.INTERNAL_ERROR && cause ? cause : thrown);
  // `status` and `headers` are those of the errors of SDKs
  const {
    details,
    provenance,
    code: ownCode,
    ...own
  } = (error ?? {}) as Partial<AdapterError> & {
    retryAfter?: number;
    status?: unknown;
    headers?: unknown;
  };
  // A failed `fetch()` is a `TypeError` with the reason in `cause`
  const reason = ((error as Error | undefined)?.cause as { code?: unknown } | undefined)?.code;
  const isFetch = error instanceof TypeError && /fetch/i.test(error.message);
  // A stream that fails has the original error in `details`
  const code =
    [details?.errorCode, ownCode, reason].find((value) => typeof value === 'string') ??
    (isFetch ? ErrorCode.NETWORK_ERROR : ErrorCode.INTERNAL_ERROR);
  // Another code, for example that of a failed `fetch()`, is a provider that was not reached
  // Here nothing was sent yet, so a stream that broke is the same
  const category =
    code === ErrorCode.STREAM_INTERRUPTED
      ? ErrorCategory.NETWORK
      : (ERROR_CODE_CATEGORIES[code as ErrorCode] ?? ErrorCategory.NETWORK);
  const upstream = Number(own.statusCode ?? own.status ?? details?.statusCode);
  const status =
    upstream >= 400 && upstream <= 599
      ? upstream
      : code === ErrorCode.ADAPTER_CONVERSION_ERROR && provenance?.frontend
        ? 400
        : decisionErrorStatus({ code, category });

  const chunk: IRStreamChunk = {
    type: 'error',
    sequence: 0,
    error: {
      code: code === ErrorCode.ADAPTER_CONVERSION_ERROR ? ErrorCode.INVALID_REQUEST : code,
      message: maskIdentifiers(error instanceof Error ? error.message : String(error)),
      details: {
        statusCode: status,
        type:
          status === 429
            ? 'rate_limit_error'
            : status < 500
              ? 'invalid_request_error'
              : 'api_error',
      },
    },
  };
  // The frontends write an error only into streams, but its body is the same.
  let body: unknown;
  for await (const event of frontend.fromIRStream!(
    (async function* () {
      yield await Promise.resolve(chunk);
    })()
  )) {
    body = typeof event === 'string' ? JSON.parse(event.slice('data: '.length)) : event;
  }
  const retryAfter = own.retryAfter ?? details?.retryAfter ?? parseRetryAfter(own.headers);
  return { status, body, ...(typeof retryAfter === 'number' && { retryAfter }) };
}

// ============================================================================
// Request Handler
// ============================================================================

/**
 * Create request handler for the proxy server.
 */
export function createHandler(
  backend: BackendAdapter,
  format: string,
  verbose: boolean,
  access: ProxyAccessOptions = {}
) {
  const corsOrigins = normalizeOrigins(access.corsOrigins);
  const guard = createRequestGuard({
    allowedOrigins: corsOrigins,
    allowedHosts: access.allowedHosts ?? [],
    originSetting: (origin) => `start the proxy with --cors-origin ${origin}`,
    hostSetting: (host) => `start the proxy with --allowed-host ${host}`,
    warn: (message) => console.error(message),
  });
  const chatEnabled = supportsChat(backend) && supportsChatStream(backend);
  const decisionsEnabled = supportsDecisions(backend);
  const Frontend = Object.hasOwn(FRONTENDS, format) ? FRONTENDS[format] : undefined;
  if (!Frontend) {
    throw new Error(
      `Unsupported format: ${format}. Supported: ${Object.keys(FRONTENDS).join(', ')}`
    );
  }
  const frontend = new Frontend();
  if (!chatEnabled && !decisionsEnabled) {
    throw new AdapterError({
      code: ErrorCode.UNSUPPORTED_FEATURE,
      message: `Backend '${backend.metadata.name}' supports neither chat nor decisions -- the proxy server needs a chat-capable backend (both execute and executeStream) or a decision backend (decide)`,
      isRetryable: false,
      provenance: { backend: backend.metadata.name },
    });
  }

  /** Serve a decision route: wire request -> IR -> `backend.decide()` -> wire response. */
  async function handleDecision(
    req: IncomingMessage,
    res: ServerResponse,
    dialect: DecisionDialect,
    signal: AbortSignal
  ): Promise<void> {
    const sendError = (status: number, message: string) => {
      // A second `writeHead()` throws, and nobody would catch it.
      if (res.headersSent) {
        res.end();
        return;
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(decisionErrorToWire(dialect, status, message)));
    };

    if (!decisionsEnabled) {
      sendError(404, `Backend '${backend.metadata.name}' does not support typed decisions`);
      return;
    }

    try {
      let body: unknown;
      try {
        body = await readBody(req);
      } catch {
        throw new DecisionWireError('Request body is not valid JSON');
      }
      if (verbose) {
        console.log(
          `[${new Date().toISOString()}] Decision request (${dialect}):`,
          JSON.stringify(body)
        );
      }
      const request = wireToDecisionRequest(body, dialect, {
        providerTools: access.providerTools === true,
      });
      const response = await backend.decide(request, signal);
      const answer = JSON.stringify(decisionResponseToWire(response, request, dialect));
      res.writeHead(200, {
        'Content-Type': 'application/json',
        ...decisionEscalationHeaders(response),
      });
      res.end(answer);
    } catch (err) {
      if (signal.aborted) {
        return; // Nobody waits for the answer.
      }
      const status = decisionErrorStatus(err);
      // When every backend failed, the client gets one of the failures
      const failure = decisiveFailure(err);
      const full = failure instanceof Error ? failure.message : String(failure);
      const message = maskIdentifiers(full);
      if (status >= 500 || message !== full || failure !== err) {
        console.error('Decision request error:', err);
      }
      sendError(status, message);
    }
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    if (corsOrigins && !allowsEveryOrigin(corsOrigins)) {
      res.setHeader('Vary', 'Origin');
    }
    const { origin, refused: message } = guard(req);
    if (message) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message, type: 'forbidden' } }));
      return;
    }

    // CORS headers
    if (origin && isAllowedOrigin(origin, corsOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', allowsEveryOrigin(corsOrigins) ? '*' : origin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        req.headers['access-control-request-headers'] ?? 'Content-Type, Authorization'
      );
    }

    // Handle OPTIONS
    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    // Only handle POST
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const url = req.url ?? '/';
    const pathname = url.split('?')[0] ?? '/';
    const signal = disconnectSignal(res);
    const dialect = decisionDialectForPath(pathname);
    if (dialect) {
      await handleDecision(req, res, dialect, signal);
      return;
    }

    if (!chatEnabled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            message: `Backend '${backend.metadata.name}' is decision-only: it serves POST /v1/systemone, /v1/decisions and /v1/evaluate, not chat (${pathname})`,
            type: 'not_found',
          },
        })
      );
      return;
    }

    try {
      // Read and parse request body
      const requestBody = await readBody(req);

      if (verbose) {
        console.log(`[${new Date().toISOString()}] Request:`, JSON.stringify(requestBody, null, 2));
      }

      const request = requestOf(requestBody, format, url);
      // Only these two can ask for a stream without `stream: true`
      const wantsStream =
        format === 'gemini' || format === 'ollama'
          ? requestWantsStream(url, request)
          : request.stream === true;

      const bridge = bridgeFor(frontend, backend);
      if (wantsStream) {
        const framing = framingOf(frontend, format, url);
        const framer = createStreamFramer(framing);
        const events = bridge.chatStream(request, {
          signal,
          providerTools: access.providerTools === true,
          throwBeforeFirstChunk: true,
          describeError: (error) => {
            console.error('Stream error:', error);
            return maskIdentifiers(error.message);
          },
        });
        // Before the headers: an error at the start still gets its own status
        let next = await events.next();
        res.writeHead(200, streamHeaders(framing));
        let failed = false;
        for (; !next.done && !signal.aborted; next = await events.next()) {
          res.write(framer.frame(next.value));
          failed = isOpenAIStreamError(next.value);
        }
        // No `[DONE]` after an error
        res.end(failed && framing === 'openai' ? '' : framer.end());
      } else {
        const response = await bridge.chat(request, {
          signal,
          providerTools: access.providerTools === true,
        });

        if (verbose) {
          console.log(`[${new Date().toISOString()}] Response:`, JSON.stringify(response, null, 2));
        }

        // Send response
        const answer = JSON.stringify(response);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(answer);
      }
    } catch (err) {
      if (signal.aborted) {
        return; // Nobody waits for the answer.
      }
      console.error('Request error:', err);

      // A second `writeHead()` throws, and nobody would catch it. Without an end, the client
      // sees that the answer is not complete.
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const { status, body, retryAfter } = await errorAnswer(err, frontend);
      res.writeHead(status, {
        'Content-Type': 'application/json',
        // In milliseconds here, in seconds there
        ...(retryAfter !== undefined && { 'Retry-After': String(Math.ceil(retryAfter / 1000)) }),
      });
      res.end(JSON.stringify(body));
    }
  };
}

// ============================================================================
// CLI
// ============================================================================

function showHelp(): void {
  console.log(`
Aimatey Proxy Server

Start an HTTP proxy server that accepts provider-format requests
and routes them through any ai-matey backend adapter.

Usage:
  ai-matey proxy --backend <path> [options]

Options:
  --backend <path>         Backend module to load (required)
  --port <number>          Port to listen on (default: 3000)
  --host <host>            Host to bind to (default: localhost)
  --format <format>        Provider format to emulate (default: openai)
                           Supported: openai, anthropic, gemini, ollama, mistral
  --cors-origin <origin>   Let web pages of this origin use the proxy, for example
                           https://app.example.com or http://localhost:5173. Can be
                           repeated. '*' lets every website that you visit use it.
                           (default: no web pages)
  --allowed-host <name>    Another name under which the proxy is reached, for example
                           in a Docker network. Can be repeated. (default: localhost,
                           the value of --host and every IP address)
  --provider-tools         Let clients use the tools that the provider runs on your key,
                           such as web search and code execution, the files of your
                           workspace, and fields that change the price or where the data
                           goes, such as service_tier and store. (default: left out)
  --verbose, -v            Verbose logging
  --help, -h               Show this help

Decision routes (typed decisions, any format):
  POST /v1/systemone, /typesafe/v1/systemone   TypeSafe / Ollama shape
  POST /v1/decisions                           OpenRouter alpha shape
  POST /v1/evaluate                            Vercel AI Gateway shape ('boolean' for noul)
  These go to backend.decide() when the backend supports decisions; a
  decision-only backend serves them and answers chat paths with a 404.

Examples:
  # Start OpenAI-compatible proxy on port 3000
  ai-matey proxy --backend ./groq-backend.mjs --port 3000

  # Start Anthropic-compatible proxy
  ai-matey proxy --backend ./backend.mjs --format anthropic --port 3001

  # Use with OpenAI client library
  ai-matey proxy --backend ./backend.mjs --port 3000
  # Then in your code:
  # const openai = new OpenAI({ baseURL: 'http://localhost:3000' })

How It Works:
  1. Accepts HTTP requests in the specified provider format (e.g., OpenAI)
  2. Converts the request to Universal IR format
  3. Routes through your backend adapter
  4. Converts the response back to the provider format
  5. Returns to client

  This allows you to use ANY backend as a drop-in replacement for OpenAI,
  Anthropic, or other providers!
`);
}

function parseArgs(args: string[]): ProxyOptions {
  const options: ProxyOptions = {
    backend: '',
    port: 3000,
    host: 'localhost',
    format: 'openai',
    verbose: false,
    corsOrigins: [],
    allowedHosts: [],
    providerTools: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--backend':
        options.backend = args[++i] || '';
        break;
      case '--port':
        options.port = parseInt(args[++i] || '3000', 10);
        break;
      case '--host':
        options.host = args[++i] || 'localhost';
        break;
      case '--format':
        options.format = args[++i] || 'openai';
        break;
      case '--cors-origin': {
        const origin = args[++i];
        if (origin) {
          options.corsOrigins.push(origin);
        }
        break;
      }
      case '--allowed-host': {
        const host = args[++i];
        if (host) {
          options.allowedHosts.push(host);
        }
        break;
      }
      case '--provider-tools':
        options.providerTools = true;
        break;
      case '--verbose':
      case '-v':
        options.verbose = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
    }
  }

  return options;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv);

  if (options.help) {
    showHelp();
    return;
  }

  if (!options.backend) {
    errorLog('Missing required option: --backend <path>');
    console.log('\nRun with --help for usage information');
    process.exit(1);
  }

  try {
    // Load backend
    info(`Loading backend from ${options.backend}...`);
    const backend = await loadBackend({ path: options.backend });

    success(`✓ Backend loaded: ${backend.metadata.name} (${backend.metadata.provider})`);

    // Create server
    const handler = createHandler(backend, options.format || 'openai', options.verbose || false, {
      corsOrigins: options.corsOrigins,
      allowedHosts: [...options.allowedHosts, ...(options.host ? [options.host] : [])],
      providerTools: options.providerTools,
    });
    const server = createServer((req, res) => {
      handler(req, res).catch((err: unknown) => {
        console.error('Request error:', err);
        res.destroy();
      });
    });

    // Start listening
    server.listen(options.port, options.host, () => {
      console.log('');
      success(`🚀 Proxy server started!`);
      console.log('');
      console.log(`  Format:  ${options.format}`);
      console.log(`  URL:     http://${options.host}:${options.port}`);
      console.log(`  Backend: ${backend.metadata.name}`);
      console.log('');
      console.log('  Press Ctrl+C to stop');
      console.log('');

      if (options.format === 'openai') {
        console.log('  Example usage with OpenAI client:');
        console.log('  ┌────────────────────────────────────────────┐');
        console.log(`  │ const openai = new OpenAI({               │`);
        console.log(`  │   baseURL: 'http://${options.host}:${options.port}',        │`);
        console.log(`  │   apiKey: 'any-value'                     │`);
        console.log(`  │ })                                        │`);
        console.log('  └────────────────────────────────────────────┘');
        console.log('');
      }
    });

    // Handle shutdown
    process.on('SIGINT', () => {
      console.log('\n\nShutting down...');
      server.close(() => {
        console.log('Server closed');
        process.exit(0);
      });
    });
  } catch (err) {
    errorLog(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
