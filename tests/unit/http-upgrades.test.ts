/**
 * HTTP upgrade tests
 *
 * Covers the Prometheus metrics module, built-in health/metrics/embeddings
 * endpoints on CoreHTTPHandler, per-route rate limiting, and the WebSocket
 * streaming handler with a fake socket.
 */

import { EventEmitter } from 'node:events';
import { describe, it, expect, vi } from 'vitest';
import { NVIDIABackendAdapter } from '@johnhenry/aimatey-backend';
import {
  CoreHTTPHandler,
  formatPrometheus,
  collectBridgeMetrics,
  type GenericRequest,
  type GenericResponse,
} from '@johnhenry/aimatey-http-core';
import {
  attachWebSocketServer,
  createWebSocketHandler,
  isWebSocketRequestAllowed,
  type WebSocketLike,
} from '@johnhenry/aimatey-http/websocket';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import type {
  AdapterMetadata,
  BackendAdapter,
  IREmbedRequest,
  IREmbedResponse,
} from '@johnhenry/aimatey-types';

// ============================================================================
// Helpers
// ============================================================================

function makeRequest(overrides: Partial<GenericRequest> = {}): GenericRequest {
  return {
    method: 'GET',
    url: '/health',
    headers: {},
    body: null,
    ip: '127.0.0.1',
    ...overrides,
  };
}

interface CapturedResponse extends GenericResponse {
  statusCode: number;
  sent: unknown;
  headers: Record<string, string>;
}

function makeResponse(): CapturedResponse {
  const captured: CapturedResponse = {
    statusCode: 200,
    sent: undefined,
    headers: {},
    status(code) {
      captured.statusCode = code;
    },
    header(name, value) {
      captured.headers[name] = value;
    },
    send(data) {
      captured.sent = data;
    },
    stream: () => Promise.resolve(),
    isWritable: () => true,
  };
  return captured;
}

function makeBridge(backend?: BackendAdapter): Bridge {
  return new Bridge(
    new OpenAIFrontendAdapter(),
    backend ?? new MockBackendAdapter({ defaultResponse: 'ok' })
  );
}

function embedBackend(): BackendAdapter {
  const metadata: AdapterMetadata = {
    name: 'embed-mock',
    version: '1.0.0',
    provider: 'Mock',
    capabilities: {
      streaming: false,
      multiModal: false,
      tools: false,
      embeddings: true,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: false,
    },
  };
  return {
    metadata,
    fromIR: (request) => request,
    toIR: () => {
      throw new Error('unused');
    },
    execute: () => {
      throw new Error('unused');
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock generator interface
    executeStream: async function* () {
      throw new Error('unused');
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock interface
    embed: async (request: IREmbedRequest): Promise<IREmbedResponse> => {
      const inputs = typeof request.input === 'string' ? [request.input] : request.input;
      return {
        embeddings: inputs.map((_, index) => ({ index, vector: [0.1, 0.2] })),
        model: request.parameters?.model ?? 'mock-embed',
        dimensions: 2,
        usage: { promptTokens: inputs.length, totalTokens: inputs.length },
        metadata: request.metadata,
      };
    },
  };
}

// ============================================================================
// Prometheus formatting
// ============================================================================

describe('formatPrometheus', () => {
  it('formats samples with headers and escaped labels', () => {
    const text = formatPrometheus([
      { name: 'x_total', type: 'counter', help: 'Total x', value: 3 },
      { name: 'x_total', type: 'counter', labels: { backend: 'a"b' }, value: 4 },
      { name: 'y_gauge', type: 'gauge', value: 1.5 },
    ]);

    expect(text).toContain('# HELP x_total Total x');
    expect(text).toContain('# TYPE x_total counter');
    expect(text).toContain('x_total 3');
    expect(text).toContain('x_total{backend="a\\"b"} 4');
    expect(text).toContain('y_gauge 1.5');
    // Header emitted once per metric name
    expect(text.match(/# TYPE x_total/g)).toHaveLength(1);
  });

  it('collects bridge counters', async () => {
    const bridge = makeBridge();
    await bridge.chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });

    const samples = collectBridgeMetrics(bridge);
    const total = samples.find((sample) => sample.name === 'ai_matey_requests_total');
    expect(total?.value).toBe(1);
  });
});

// ============================================================================
// Built-in endpoints
// ============================================================================

describe('CoreHTTPHandler built-in endpoints', () => {
  it('serves /health, /health/ready, and /health/live', async () => {
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(),
      health: { enabled: true },
    });

    for (const path of ['/health', '/health/ready', '/health/live']) {
      const res = makeResponse();
      await handler.handle(makeRequest({ url: path }), res);
      expect(res.statusCode, path).toBe(200);
      expect(res.sent, path).toBeDefined();
    }

    handler.dispose();
  });

  it('serves Prometheus metrics and honors auth', async () => {
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(),
      metrics: { enabled: true },
      validateAuth: (req) => req.headers.authorization === 'Bearer ok',
    });

    const denied = makeResponse();
    await handler.handle(makeRequest({ url: '/metrics' }), denied);
    expect(denied.statusCode).toBe(401);

    const allowed = makeResponse();
    await handler.handle(
      makeRequest({ url: '/metrics', headers: { authorization: 'Bearer ok' } }),
      allowed
    );
    expect(allowed.statusCode).toBe(200);
    expect(String(allowed.sent)).toContain('ai_matey_requests_total');

    handler.dispose();
  });

  it('serves OpenAI-format embeddings', async () => {
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(embedBackend()),
      embeddings: { enabled: true },
    });

    const res = makeResponse();
    await handler.handle(
      makeRequest({
        method: 'POST',
        url: '/v1/embeddings',
        body: { model: 'mock-embed', input: ['a', 'b'] },
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    const body = res.sent as { object: string; data: unknown[] };
    expect(body.object).toBe('list');
    expect(body.data).toHaveLength(2);

    handler.dispose();
  });

  it.each([
    ['query', 'nvidia/nemotron-3.5-embed-1b', 'query'],
    ['passage', 'nvidia/nemotron-3.5-embed-1b', 'passage'],
    [undefined, 'nvidia/nemotron-3.5-embed-1b', 'passage'],
    ['query', 'my-model', 'query'],
    ['something else', 'my-model', undefined],
  ])('sends input_type %s for %s to NVIDIA as %s (#643)', async (input_type, model, expected) => {
    const bodies: { input_type?: string }[] = [];
    vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body) as { input_type?: string });
      return Promise.resolve(Response.json({ data: [{ index: 0, embedding: [1] }] }));
    });
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(new NVIDIABackendAdapter({ apiKey: 'k' })),
      embeddings: { enabled: true },
    });
    try {
      const body = { model, input: 'q', input_type };
      const res = makeResponse();
      await handler.handle(makeRequest({ method: 'POST', url: '/v1/embeddings', body }), res);
      expect(res.statusCode).toBe(200);
      expect(bodies.map((sent) => sent.input_type)).toEqual([expected]);
    } finally {
      handler.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('tells in a header that a router used another backend (#649)', async () => {
    const down = embedBackend();
    down.embed = () => Promise.reject(new Error('down'));
    const router = new Router().register('down', down).register('up', embedBackend());
    const body = { model: 'm', input: 'q' };
    for (const [backend, expected] of [
      [router, 'model-substituted'],
      [embedBackend(), undefined],
    ] as const) {
      const handler = new CoreHTTPHandler({
        bridge: makeBridge(backend),
        embeddings: { enabled: true },
      });
      const res = makeResponse();
      await handler.handle(makeRequest({ method: 'POST', url: '/v1/embeddings', body }), res);
      expect(res.statusCode).toBe(200);
      expect(res.headers['X-Aimatey-Warning']).toBe(expected);
      handler.dispose();
    }
  });

  it.each([
    [0, 400],
    [null, 200],
  ])('dimensions %s in an embeddings request give the status %i (#652)', async (value, status) => {
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(embedBackend()),
      embeddings: { enabled: true },
    });
    const body = { model: 'm', input: 'q', dimensions: value };
    const res = makeResponse();
    await handler.handle(makeRequest({ method: 'POST', url: '/v1/embeddings', body }), res);
    expect(res.statusCode).toBe(status);
    handler.dispose();
  });

  it('rejects embeddings requests missing model/input', async () => {
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(embedBackend()),
      embeddings: { enabled: true },
    });

    const res = makeResponse();
    await handler.handle(
      makeRequest({ method: 'POST', url: '/v1/embeddings', body: { model: 'x' } }),
      res
    );
    expect(res.statusCode).toBe(400);

    handler.dispose();
  });
});

// ============================================================================
// Per-route rate limiting
// ============================================================================

describe('per-route rate limiting', () => {
  it('applies the route limit instead of the global one', async () => {
    const handler = new CoreHTTPHandler({
      bridge: makeBridge(),
      rateLimit: { max: 100 },
      routes: [
        {
          path: '/v1/chat/completions',
          frontend: new OpenAIFrontendAdapter(),
          rateLimit: { max: 1 },
        },
      ],
    });

    const request = () =>
      makeRequest({
        method: 'POST',
        url: '/v1/chat/completions',
        body: { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
      });

    const first = makeResponse();
    await handler.handle(request(), first);
    expect(first.statusCode).toBe(200);

    const second = makeResponse();
    await handler.handle(request(), second);
    expect(second.statusCode).toBe(429);

    handler.dispose();
  });
});

// ============================================================================
// WebSocket handler
// ============================================================================

interface FakeSocket extends WebSocketLike {
  emit(type: 'message' | 'close' | 'error', data?: unknown): void;
  outbox: Array<{ type: string; [key: string]: unknown }>;
}

function makeFakeSocket(): FakeSocket {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const outbox: FakeSocket['outbox'] = [];
  return {
    outbox,
    send(data: string) {
      outbox.push(JSON.parse(data) as FakeSocket['outbox'][number]);
    },
    close: vi.fn(),
    on(type, listener) {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
    emit(type, data) {
      for (const listener of listeners.get(type) ?? []) {
        listener(data);
      }
    },
  };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('createWebSocketHandler', () => {
  it('streams chat over the socket protocol', async () => {
    const bridge = makeBridge(new MockBackendAdapter({ defaultResponse: 'streamed reply' }));
    const socket = makeFakeSocket();

    createWebSocketHandler(bridge, { heartbeatMs: 0 })(socket);

    socket.emit(
      'message',
      JSON.stringify({
        type: 'chat',
        id: 'req-1',
        request: { model: 'm', messages: [{ role: 'user', content: 'hi' }], stream: true },
      })
    );
    await settle();

    const types = socket.outbox.map((message) => message.type);
    expect(types[0]).toBe('start');
    expect(types).toContain('chunk');
    expect(types[types.length - 1]).toBe('done');
    expect(
      socket.outbox.every((message) => message.type === 'ping' || message.id === 'req-1')
    ).toBe(true);
  });

  it('rejects malformed JSON', async () => {
    const socket = makeFakeSocket();
    createWebSocketHandler(makeBridge(), { heartbeatMs: 0 })(socket);

    socket.emit('message', 'not json{');
    await settle();

    expect(socket.outbox[0]).toMatchObject({ type: 'error', id: null });
  });

  it('enforces the concurrent stream limit', async () => {
    const slowBackend = new MockBackendAdapter({ defaultResponse: 'slow' });
    const originalStream = slowBackend.executeStream.bind(slowBackend);
    slowBackend.executeStream = async function* (request, signal) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      yield* originalStream(request, signal);
    };

    const socket = makeFakeSocket();
    createWebSocketHandler(makeBridge(slowBackend), {
      heartbeatMs: 0,
      maxConcurrentStreams: 1,
    })(socket);

    const chat = (id: string) =>
      socket.emit(
        'message',
        JSON.stringify({
          type: 'chat',
          id,
          request: { model: 'm', messages: [{ role: 'user', content: 'hi' }], stream: true },
        })
      );

    chat('a');
    await new Promise((resolve) => setTimeout(resolve, 5));
    chat('b');
    await settle();

    expect(socket.outbox.some((message) => message.type === 'error' && message.id === 'b')).toBe(
      true
    );
  });
});

describe('WebSocket connections of web pages', () => {
  const chat = {
    type: 'chat',
    id: '1',
    request: { model: 'm', messages: [{ role: 'user', content: 'Hi' }], stream: true },
  };
  const APP = 'https://app.example.com';
  const upgrade = (origin?: string, extra = {}) => ({
    headers: { host: 'localhost:8080', ...(origin && { origin }), ...extra },
  });

  /** Connect like `ws` does, and send a request. */
  async function connect(request: unknown, options = {}) {
    let connection: ((socket: WebSocketLike, request?: never) => void) | undefined;
    attachWebSocketServer({ on: (_event, listener) => (connection = listener) }, makeBridge(), {
      heartbeatMs: 0,
      ...options,
    });
    const socket = makeFakeSocket();
    connection!(socket, request as never);
    socket.emit('message', JSON.stringify(chat));
    await settle();
    return socket;
  }

  it.each([
    ['another website', upgrade('https://other.example'), {}],
    ['another port', upgrade('http://localhost:5173'), {}],
    ['a file', upgrade('null'), {}],
    [
      'a website that is not in the list',
      upgrade('https://other.example'),
      { allowedOrigins: [APP] },
    ],
  ])('refuses %s', async (_what, request, options) => {
    const onError = vi.fn();
    const socket = await connect(request, { onError, ...options });
    expect(socket.outbox).toEqual([]);
    expect(socket.close).toHaveBeenCalledWith(1008, expect.any(String));
    expect(onError).toHaveBeenCalledOnce();
    expect(String(onError.mock.calls[0]![0])).toContain('does not accept');
  });

  it.each([
    ['a program', upgrade(), {}],
    ['a page of the server', upgrade('http://localhost:8080'), {}],
    ['an allowed origin', upgrade(APP), { allowedOrigins: [APP] }],
    ['every website', upgrade('https://other.example'), { allowedOrigins: '*' }],
    ['a caller that does not pass the request', undefined, {}],
    ['a caller that passes something else', 0, {}],
  ])('accepts %s', async (_what, request, options) => {
    const socket = await connect(request, options);
    expect(socket.outbox.at(-1)?.type).toBe('done');
    expect(socket.close).not.toHaveBeenCalled();
  });

  // `ws` reports an invalid frame as an error, and an `error` event without a listener throws.
  it.each(['on', 'addEventListener'] as const)(
    'survives a bad frame on a connection that it refused (%s)',
    (style) => {
      const emitter = new EventEmitter();
      const socket = { send: vi.fn(), close: vi.fn(), [style]: emitter.on.bind(emitter) };
      socket.close.mockImplementation(() => emitter.emit('error', new Error('Invalid frame')));
      createWebSocketHandler(makeBridge(), { heartbeatMs: 0, onError: () => {} })(
        socket as WebSocketLike,
        upgrade('https://other.example')
      );
      expect(socket.close).toHaveBeenCalledOnce();
      expect(() => emitter.emit('error', new Error('Invalid frame'))).not.toThrow();
    }
  );

  describe('streams with an id', () => {
    const say = (socket: FakeSocket, message: object) =>
      socket.emit('message', JSON.stringify(message));

    /** A bridge whose streams run until they are stopped. */
    function endless() {
      const count = { running: 0, most: 0 };
      const chatStream = async function* (_request: unknown, options: { signal: AbortSignal }) {
        count.most = Math.max(count.most, ++count.running);
        try {
          while (!options.signal.aborted) {
            yield {};
            await new Promise((resolve) => setTimeout(resolve, 1));
          }
        } finally {
          count.running--;
        }
      };
      const socket = makeFakeSocket();
      createWebSocketHandler({ chatStream } as never, { heartbeatMs: 0, maxConcurrentStreams: 5 })(
        socket
      );
      return { count, socket };
    }

    it.each([
      ['the same id', () => 'a', 1],
      ['other ids', (i: number) => `id-${i}`, 5],
    ])('keeps the limit with %s, and stops all at the close', async (_what, id, most) => {
      const { count, socket } = endless();
      for (let i = 0; i < 50; i++) {
        say(socket, { ...chat, id: id(i) });
      }
      await settle();
      expect(count).toEqual({ running: most, most });
      socket.emit('close');
      say(socket, chat);
      await settle();
      expect(count.running).toBe(0);
    });

    it('refuses an id in use without an error for the stream that runs', async () => {
      const { socket } = endless();
      say(socket, { ...chat, id: 'a' });
      say(socket, { ...chat, id: 'a' });
      expect(socket.outbox.find((message) => message.type === 'error')).toMatchObject({
        id: null,
        error: { message: expect.stringContaining('still running') as string },
      });
      socket.emit('close');
    });

    it('keeps the limit with a backend that ignores the cancel', async () => {
      const ends: (() => void)[] = [];
      const count = { running: 0, most: 0, started: 0 };
      const chatStream = async function* () {
        count.started++;
        count.most = Math.max(count.most, ++count.running);
        await new Promise<void>((resolve) => ends.push(resolve));
        count.running--;
        yield {};
      };
      const socket = makeFakeSocket();
      createWebSocketHandler({ chatStream } as never, { heartbeatMs: 0, maxConcurrentStreams: 2 })(
        socket
      );
      for (let i = 0; i < 20; i++) {
        say(socket, { ...chat, id: `id-${i}` });
        say(socket, { type: 'cancel', id: `id-${i}` });
      }
      await settle();
      expect(count).toEqual({ running: 2, most: 2, started: 2 });

      // A new one waits for a place, and does not get an error.
      say(socket, { ...chat, id: 'new' });
      await settle();
      expect(count.started).toBe(2);
      expect(socket.outbox.filter((message) => message.type === 'error')).toEqual([]);
      ends[0]!();
      await settle();
      expect(count).toEqual({ running: 2, most: 2, started: 3 });
      expect(socket.outbox).toContainEqual({ type: 'start', id: 'new' });

      // One that waits when the connection closes does not start.
      say(socket, { ...chat, id: 'late' });
      socket.emit('close');
      ends.forEach((end) => end());
      await settle();
      expect(count.started).toBe(3);
    });

    it('answers with an error when a cancelled stream never ends', async () => {
      vi.useFakeTimers();
      try {
        const ends: (() => void)[] = [];
        const chatStream = vi.fn(async function* () {
          await new Promise<void>((resolve) => ends.push(resolve));
          yield {};
        });
        const socket = makeFakeSocket();
        createWebSocketHandler({ chatStream } as never, {
          heartbeatMs: 0,
          maxConcurrentStreams: 1,
        })(socket);
        const about = (id: string) =>
          socket.outbox.filter((message) => (message as { id?: string }).id === id);
        say(socket, { ...chat, id: 'a' });
        say(socket, { type: 'cancel', id: 'a' });
        say(socket, { ...chat, id: 'b' });
        await vi.advanceTimersByTimeAsync(9_999);
        expect(about('b')).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        const refused = {
          type: 'error',
          id: 'b',
          error: { message: expect.stringContaining('a cancelled stream has not ended yet') },
        };
        expect(about('b')).toEqual([refused]);

        // Its place among the waiting ones is free: the next one waits, with the same id too.
        say(socket, { ...chat, id: 'b' });
        await vi.advanceTimersByTimeAsync(5_000);
        expect(about('b')).toEqual([refused]);
        expect(chatStream).toHaveBeenCalledTimes(1);
        ends[0]!();
        await vi.advanceTimersByTimeAsync(0);
        expect(about('b')).toEqual([refused, { type: 'start', id: 'b' }]);
        // The timer of the wait is gone.
        await vi.advanceTimersByTimeAsync(20_000);
        expect(about('b')).toHaveLength(2);
        expect(vi.getTimerCount()).toBe(0);
        socket.emit('close');
      } finally {
        vi.useRealTimers();
      }
    });

    it('starts at once after a cancel when the limit is 1', async () => {
      const chatStream = vi.fn(async function* (
        _request: unknown,
        options: { signal: AbortSignal }
      ) {
        yield {};
        await new Promise((resolve) => options.signal.addEventListener('abort', resolve));
      });
      const socket = makeFakeSocket();
      createWebSocketHandler({ chatStream } as never, { heartbeatMs: 0, maxConcurrentStreams: 1 })(
        socket
      );
      say(socket, { ...chat, id: 'a' });
      await settle();
      say(socket, { type: 'cancel', id: 'a' });
      say(socket, { ...chat, id: 'a' });
      await settle();
      expect(chatStream).toHaveBeenCalledTimes(2);
      expect(socket.outbox.filter((message) => message.type === 'error')).toEqual([]);
      socket.emit('close');
    });

    it('can use an id again after a cancel, and stops the new stream too', async () => {
      const { count, socket } = endless();
      say(socket, { ...chat, id: 'a' });
      say(socket, { type: 'cancel', id: 'a' });
      say(socket, { ...chat, id: 'a' });
      await settle();
      expect(count.running).toBe(1);
      say(socket, { ...chat, id: 'a' });
      await settle();
      expect(count.running).toBe(1);
      socket.emit('close');
      await settle();
      expect(count.running).toBe(0);
    });
  });

  it('closes a socket that does not allow the code 1008', () => {
    const close = vi.fn((code?: number) => {
      if (code !== undefined) throw new DOMException('Bad code', 'InvalidAccessError');
    });
    const socket = { send: vi.fn(), close, addEventListener: vi.fn() };
    createWebSocketHandler(makeBridge(), { heartbeatMs: 0, onError: () => {} })(
      socket,
      upgrade('https://other.example')
    );
    expect(close).toHaveBeenLastCalledWith();
  });

  it('answers a message that is null with an error', async () => {
    const socket = await connect(upgrade());
    expect(() => socket.emit('message', 'null')).not.toThrow();
    expect(socket.outbox.at(-1)?.type).toBe('error');
  });

  it('logs once for an origin what to set, without onError', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const handle = createWebSocketHandler(makeBridge(), { heartbeatMs: 0 });
    handle(makeFakeSocket(), upgrade(APP));
    handle(makeFakeSocket(), upgrade(APP));
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain(`allowedOrigins: ['${APP}']`);
    warn.mockRestore();
  });

  it('checks the name of the server with allowedHosts', async () => {
    const rebound = { headers: { host: 'rebound.example', origin: 'http://rebound.example' } };
    const options = { allowedHosts: [], onError: vi.fn() };
    expect((await connect(rebound, options)).close).toHaveBeenCalledOnce();
    expect((await connect(upgrade('http://localhost:8080'), options)).close).not.toHaveBeenCalled();
    expect(isWebSocketRequestAllowed(rebound)).toBe(true);
    expect(isWebSocketRequestAllowed(rebound, undefined, [])).toBe(false);
  });

  it('has a check for before the upgrade', () => {
    const request = new Request('http://localhost:8080', { headers: { origin: APP } });
    expect(isWebSocketRequestAllowed(request)).toBe(false);
    expect(isWebSocketRequestAllowed(request, [APP])).toBe(true);
  });

  it('gives a close reason that fits in a close frame', async () => {
    const socket = await connect(upgrade(APP));
    const [, reason] = vi.mocked(socket.close).mock.calls[0]!;
    expect(Buffer.byteLength(reason!)).toBeLessThanOrEqual(123);
  });
});
