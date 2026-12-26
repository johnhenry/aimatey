/**
 * Proxy server HTTP handler tests
 *
 * Covers `createHandler` in packages/cli/src/proxy.ts: CORS/OPTIONS
 * handling, method gating, the non-streaming request -> IR -> backend ->
 * provider-format response cycle (via the real frontend adapters), SSE
 * streaming, and the error paths (malformed body, backend failure,
 * unsupported format).
 *
 * The HTTP layer is exercised without a real socket: `createHandler`
 * returns a plain `(req, res) => Promise<void>` function, so we hand it
 * minimal IncomingMessage/ServerResponse doubles (same technique as
 * http-core-fixes.test.ts) and assert on what was written.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { createHandler } from '../../packages/cli/src/proxy.js';
import { FunctionBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import type { IRChatRequest, IRChatResponse, IRStreamChunk } from '@johnhenry/aimatey-types';

// ============================================================================
// Test Helpers
// ============================================================================

function createMockRequest(
  body: string,
  method = 'POST',
  headers: Record<string, string> = { host: 'localhost:3000' }
): IncomingMessage {
  const readable = Readable.from([Buffer.from(body, 'utf-8')]);
  return Object.assign(readable, { method, headers }) as unknown as IncomingMessage;
}

function createMockResponse() {
  const headers: Record<string, string> = {};
  const writes: string[] = [];
  let statusCode: number | undefined;

  const res = {
    setHeader: vi.fn((name: string, value: string) => {
      headers[name] = value;
    }),
    writeHead: vi.fn((code: number, hdrs?: Record<string, string>) => {
      statusCode = code;
      if (hdrs) Object.assign(headers, hdrs);
    }),
    write: vi.fn((chunk: string) => {
      writes.push(chunk);
      return true;
    }),
    end: vi.fn((chunk?: string) => {
      if (typeof chunk === 'string') writes.push(chunk);
    }),
  };

  return {
    res: res as unknown as ServerResponse,
    spies: res,
    getHeaders: () => headers,
    getBody: () => writes.join(''),
    getStatusCode: () => statusCode,
  };
}

function makeBackend(
  overrides: {
    execute?: FunctionBackendAdapter['execute'];
    executeStream?: (request: IRChatRequest) => AsyncIterable<IRStreamChunk>;
  } = {}
) {
  const execute =
    overrides.execute ??
    (async (request: IRChatRequest): Promise<IRChatResponse> => ({
      message: { role: 'assistant', content: 'Hello from backend' },
      finishReason: 'stop',
      usage: { promptTokens: 3, completionTokens: 4, totalTokens: 7 },
      metadata: {
        requestId: request.metadata.requestId,
        timestamp: 1_700_000_000_000,
        provenance: {},
      },
    }));

  return new FunctionBackendAdapter({
    execute,
    executeStream: overrides.executeStream,
    metadata: { name: 'test-backend' },
  });
}

// ============================================================================
// CORS / OPTIONS / Method Gating
// ============================================================================

describe('createHandler: CORS and method handling', () => {
  const APP = 'http://localhost:5173';
  const OTHER = 'https://other.example';
  const body = JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Hi' }] });

  /** The answer to a request, and how often the backend was called for it. */
  async function answer(
    headers: Record<string, string>,
    access?: Parameters<typeof createHandler>[3],
    method = 'POST'
  ) {
    const execute = vi.fn(makeBackend().execute.bind(makeBackend()));
    const handler = createHandler(makeBackend({ execute }), 'openai', false, access);
    const { res, getHeaders, getStatusCode, getBody } = createMockResponse();
    await handler(createMockRequest(body, method, headers), res);
    return {
      status: getStatusCode(),
      headers: getHeaders(),
      body: getBody(),
      calls: execute.mock.calls.length,
    };
  }

  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it('has no CORS headers by default', async () => {
    for (const method of ['POST', 'OPTIONS']) {
      const { status, headers } = await answer({ host: 'localhost:3000' }, undefined, method);
      expect(status).toBe(200);
      expect(Object.keys(headers).filter((name) => /^access-control/i.test(name))).toEqual([]);
    }
  });

  it.each([
    ['another website', { origin: OTHER, 'sec-fetch-site': 'cross-site' }],
    ['a simple request', { origin: OTHER, 'content-type': 'text/plain' }],
    ['another port', { origin: APP, 'sec-fetch-site': 'same-site' }],
    ['a file', { origin: 'null' }],
  ])('refuses a page: %s', async (_what, headers) => {
    for (const method of ['POST', 'OPTIONS']) {
      const refused = await answer({ host: 'localhost:3000', ...headers }, undefined, method);
      expect(refused).toMatchObject({ status: 403, calls: 0 });
      expect(refused.headers['Access-Control-Allow-Origin']).toBeUndefined();
    }
  });

  it('says which option to set', async () => {
    const { body: text } = await answer({ host: 'localhost:3000', origin: APP });
    expect(JSON.parse(text).error.message).toContain(`--cors-origin '${APP}'`);
    expect(console.error).toHaveBeenCalledOnce();
  });

  it('allows the pages of --cors-origin', async () => {
    const access = { corsOrigins: [APP] };
    const headers = { host: 'localhost:3000', origin: APP, 'sec-fetch-site': 'same-site' };
    const allowed = await answer(headers, access);
    expect(allowed).toMatchObject({ status: 200, calls: 1 });
    expect(allowed.headers).toMatchObject({ 'Access-Control-Allow-Origin': APP, Vary: 'Origin' });
    const asked = await answer(
      { ...headers, 'access-control-request-headers': 'authorization,x-own' },
      access,
      'OPTIONS'
    );
    expect(asked.headers['Access-Control-Allow-Headers']).toBe('authorization,x-own');
    expect(await answer({ ...headers, origin: OTHER }, access)).toMatchObject({ status: 403 });
    expect(await answer({ host: 'localhost:3000' }, access)).toMatchObject({ status: 200 });
  });

  it("allows every website with --cors-origin '*'", async () => {
    const { status, headers } = await answer(
      { host: 'localhost:3000', origin: OTHER },
      { corsOrigins: ['*'] }
    );
    expect(status).toBe(200);
    expect(headers['Access-Control-Allow-Origin']).toBe('*');
    expect(headers['Access-Control-Allow-Credentials']).toBeUndefined();
  });

  it.each(['localhost:3000', 'LOCALHOST', '127.0.0.1:3000', '[::1]:3000', '192.168.1.5:3000'])(
    'answers to the name %s',
    async (host) => {
      expect(await answer({ host })).toMatchObject({ status: 200, calls: 1 });
    }
  );

  it.each([
    'rebound.example:3000',
    'localhost.rebound.example',
    '127.0.0.1.rebound.example',
    '127.0.0.1@rebound.example',
    'proxy',
  ])('refuses the unknown name %s, also with --cors-origin', async (host) => {
    const headers = { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' };
    for (const access of [undefined, { corsOrigins: ['*'] }]) {
      expect(await answer(headers, access)).toMatchObject({ status: 403, calls: 0 });
    }
  });

  it('answers to the names of --allowed-host, and says so for others', async () => {
    expect(await answer({ host: 'proxy:3000' }, { allowedHosts: ['Proxy'] })).toMatchObject({
      status: 200,
    });
    const { body: text } = await answer({ host: 'proxy:3000' });
    expect(JSON.parse(text).error.message).toMatch(/--allowed-host 'proxy'$/);
  });

  it('rejects non-POST, non-OPTIONS methods with 405', async () => {
    const handler = createHandler(makeBackend(), 'openai', false);
    const req = createMockRequest('', 'GET');
    const { res, getStatusCode, getBody } = createMockResponse();

    await handler(req, res);

    expect(getStatusCode()).toBe(405);
    expect(JSON.parse(getBody())).toEqual({ error: 'Method not allowed' });
  });
});

// ============================================================================
// Non-streaming request -> IR -> backend -> provider-format response
// ============================================================================

describe('createHandler: non-streaming conversion cycle', () => {
  it('converts an OpenAI-format request through the backend and back to OpenAI format', async () => {
    const backend = makeBackend();
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest(
      JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] })
    );
    const { res, getStatusCode, getHeaders, getBody } = createMockResponse();

    await handler(req, res);

    expect(getStatusCode()).toBe(200);
    expect(getHeaders()['Content-Type']).toBe('application/json');

    const body = JSON.parse(getBody());
    expect(body.object).toBe('chat.completion');
    expect(body.model).toBe('test-backend'); // provenance.backend, no servedModel reported
    expect(body.choices[0].message.content).toBe('Hello from backend');
    expect(body.choices[0].finish_reason).toBe('stop');
    expect(body.usage).toEqual({ prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 });
  });

  it('converts the same backend response into Ollama format when format=ollama', async () => {
    const backend = makeBackend();
    const handler = createHandler(backend, 'ollama', false);
    const req = createMockRequest(
      JSON.stringify({ model: 'llama3.1', messages: [{ role: 'user', content: 'hi' }] })
    );
    const { res, getBody } = createMockResponse();

    await handler(req, res);

    const body = JSON.parse(getBody());
    // Ollama's non-chunked response shape nests the reply under `message`.
    expect(body.message.content).toBe('Hello from backend');
    expect(body.done).toBe(true);
  });

  it('passes the parsed request through to backend.execute as IR', async () => {
    const executeSpy = vi.fn(
      async (request: IRChatRequest): Promise<IRChatResponse> => ({
        message: { role: 'assistant', content: 'ok' },
        finishReason: 'stop',
        metadata: { requestId: request.metadata.requestId, timestamp: Date.now(), provenance: {} },
      })
    );
    const backend = makeBackend({ execute: executeSpy });
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest(
      JSON.stringify({
        model: 'gpt-4o',
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0.42,
      })
    );
    const { res } = createMockResponse();

    await handler(req, res);

    expect(executeSpy).toHaveBeenCalledTimes(1);
    const irRequestArg = executeSpy.mock.calls[0]![0];
    expect(irRequestArg.parameters?.temperature).toBe(0.42);
    expect(irRequestArg.parameters?.model).toBe('gpt-4o');
  });
});

// ============================================================================
// SSE Streaming
// ============================================================================

describe('createHandler: streaming', () => {
  async function* twoChunkStream(): AsyncGenerator<IRStreamChunk> {
    yield { type: 'content', sequence: 0, delta: 'Hel' };
    yield { type: 'content', sequence: 1, delta: 'lo' };
    yield { type: 'done', sequence: 2, finishReason: 'stop' };
  }

  it('emits text/event-stream headers and SSE-framed content chunks ending in [DONE]', async () => {
    const backend = makeBackend({ executeStream: twoChunkStream });
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest(
      JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }], stream: true })
    );
    const { res, getHeaders, getBody, getStatusCode } = createMockResponse();

    await handler(req, res);

    expect(getStatusCode()).toBe(200);
    expect(getHeaders()['Content-Type']).toBe('text/event-stream');
    expect(getHeaders()['Cache-Control']).toBe('no-cache');
    expect(getHeaders().Connection).toBe('keep-alive');

    const events = getBody()
      .split('\n\n')
      .filter((s) => s.length > 0);

    // Two content chunks, one final ("done"-derived) chunk, then [DONE].
    expect(events).toHaveLength(4);
    expect(events[3]).toBe('data: [DONE]');

    const firstPayload = JSON.parse(events[0]!.replace(/^data: /, ''));
    expect(firstPayload.object).toBe('chat.completion.chunk');
    expect(firstPayload.choices[0].delta.content).toBe('Hel');

    const secondPayload = JSON.parse(events[1]!.replace(/^data: /, ''));
    expect(secondPayload.choices[0].delta.content).toBe('lo');

    const finalPayload = JSON.parse(events[2]!.replace(/^data: /, ''));
    expect(finalPayload.choices[0].delta).toEqual({});
    expect(finalPayload.choices[0].finish_reason).toBe('stop');
  });

  it('defaults finish_reason to "stop" when the done chunk omits it', async () => {
    async function* noReasonStream(): AsyncGenerator<IRStreamChunk> {
      yield { type: 'content', sequence: 0, delta: 'hi' };
      yield { type: 'done', sequence: 1 } as IRStreamChunk;
    }
    const backend = makeBackend({ executeStream: noReasonStream });
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest(JSON.stringify({ model: 'gpt-4o', messages: [], stream: true }));
    const { res, getBody } = createMockResponse();

    await handler(req, res);

    const events = getBody()
      .split('\n\n')
      .filter((s) => s.length > 0);
    const finalPayload = JSON.parse(events[1]!.replace(/^data: /, ''));
    expect(finalPayload.choices[0].finish_reason).toBe('stop');
  });

  it('streams an error chunk and ends the response on stream error', async () => {
    async function* errorStream(): AsyncGenerator<IRStreamChunk> {
      yield { type: 'content', sequence: 0, delta: 'partial' };
      yield {
        type: 'error',
        sequence: 1,
        error: { code: 'UPSTREAM_FAILURE', message: 'backend blew up' },
      };
    }
    const backend = makeBackend({ executeStream: errorStream });
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest(JSON.stringify({ model: 'gpt-4o', messages: [], stream: true }));
    const { res, getBody } = createMockResponse();

    await handler(req, res);

    const events = getBody()
      .split('\n\n')
      .filter((s) => s.length > 0);
    const errorPayload = JSON.parse(events[1]!.replace(/^data: /, ''));
    expect(errorPayload.error).toEqual({ code: 'UPSTREAM_FAILURE', message: 'backend blew up' });
  });
});

// ============================================================================
// Error Paths
// ============================================================================

describe('createHandler: error paths', () => {
  it('returns 500 with the error message when the backend rejects', async () => {
    const backend = makeBackend({
      execute: async () => {
        throw new Error('backend unavailable');
      },
    });
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest(
      JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] })
    );
    const { res, getStatusCode, getBody } = createMockResponse();

    await handler(req, res);

    expect(getStatusCode()).toBe(500);
    const body = JSON.parse(getBody());
    expect(body.error.message).toBe('backend unavailable');
    expect(body.error.type).toBe('internal_error');
  });

  it('returns 500 for a malformed (non-JSON) request body', async () => {
    const backend = makeBackend();
    const handler = createHandler(backend, 'openai', false);
    const req = createMockRequest('{not valid json');
    const { res, getStatusCode, getBody } = createMockResponse();

    await handler(req, res);

    expect(getStatusCode()).toBe(500);
    expect(JSON.parse(getBody()).error.type).toBe('internal_error');
  });

  it('returns 500 with "Unsupported format" for an unrecognized target format', async () => {
    const backend = makeBackend();
    const handler = createHandler(backend, 'not-a-real-format', false);
    const req = createMockRequest(JSON.stringify({ model: 'gpt-4o', messages: [] }));
    const { res, getStatusCode, getBody } = createMockResponse();

    await handler(req, res);

    expect(getStatusCode()).toBe(500);
    expect(JSON.parse(getBody()).error.message).toBe('Unsupported format: not-a-real-format');
  });
});

describe('createHandler over real HTTP', () => {
  it.each([
    [
      'a stream that fails in the middle',
      () =>
        makeBackend({
          async *executeStream() {
            yield { type: 'content', delta: 'Hel', sequence: 0 } as IRStreamChunk;
            throw new Error('mid stream');
          },
        }),
      { stream: true },
      {},
      200,
      /"content":"Hel"[^]*data: \{"error":\{"message":"mid stream"[^]*\n\n$/,
    ],
    [
      'an origin function that throws',
      makeBackend,
      {},
      { corsOrigins: (origin: string) => new URL(origin).hostname === 'good.example' },
      403,
      /forbidden/,
    ],
  ])('answers with %s', async (_what, backend, extra, access, status, text) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = createHandler(backend(), 'openai', false, access);
    const done: Promise<void>[] = [];
    const server = createServer((req, res) => {
      done.push(handler(req, res));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: status === 403 ? { origin: 'null' } : {},
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], ...extra }),
      });
      expect(response.status).toBe(status);
      expect(await response.text()).toMatch(text);
      // A handler that rejects would end the process of the proxy.
      await expect(Promise.all(done)).resolves.toBeDefined();
    } finally {
      server.close();
      vi.restoreAllMocks();
    }
  });

  it('does not log control characters of a body that is not JSON', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, getStatusCode } = createMockResponse();
    await createHandler(
      makeBackend(),
      'openai',
      false
    )(createMockRequest('\u001b[2J\nforged line'), res);
    expect(getStatusCode()).toBe(500);
    const logged = (error.mock.calls[0]![1] as Error).message;
    expect(logged).toContain('forged line');
    // eslint-disable-next-line no-control-regex
    expect(logged).not.toMatch(/[\u0000-\u001f]/);
    vi.restoreAllMocks();
  });
});

describe('createHandler when the client disconnects', () => {
  /** Never answers; rejects when it is aborted. */
  const untilAborted = (signal: AbortSignal | undefined) =>
    new Promise<never>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });

  function waitingBackend() {
    let started!: () => void;
    let stopped!: (reason: unknown) => void;
    const state = {
      started: new Promise<void>((resolve) => (started = resolve)),
      stopped: new Promise<unknown>((resolve) => (stopped = resolve)),
    };
    const wait = (_request: unknown, signal?: AbortSignal) => {
      started();
      return untilAborted(signal).catch((error: unknown) => {
        stopped(error);
        throw error;
      });
    };
    const backend = Object.assign(makeBackend(), {
      execute: wait,
      async *executeStream(request: unknown, signal?: AbortSignal) {
        yield { type: 'content', delta: 'Hel', sequence: 0 } as IRStreamChunk;
        await wait(request, signal);
      },
      decide: wait,
    });
    Object.assign(backend.metadata.capabilities, { decisions: true });
    return { backend, ...state };
  }

  it.each([
    ['chat', '/v1/chat/completions', { messages: [{ role: 'user', content: 'Hi' }] }],
    [
      'a stream',
      '/v1/chat/completions',
      { messages: [{ role: 'user', content: 'Hi' }], stream: true },
    ],
    [
      'a decision',
      '/v1/systemone',
      { state: 'x', questions: { q: { type: 'noul', instructions: 'yes?' } } },
    ],
  ])('stops the backend and logs nothing (%s)', async (_what, path, body) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { backend, started, stopped } = waitingBackend();
    const handler = createHandler(backend, 'openai', false);
    let handled: Promise<void> | undefined;
    const server = createServer((req, res) => {
      handled = handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const client = new AbortController();
      const response = fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        signal: client.signal,
      }).then((r) => r.text());
      const ended = response.catch((e: unknown) => e);
      await Promise.race([started, ended.then((e) => Promise.reject(new Error(String(e))))]);
      client.abort();
      expect(await stopped).toMatchObject({ name: 'AbortError' });
      await handled;
      expect(error).not.toHaveBeenCalled();
    } finally {
      server.close();
      vi.restoreAllMocks();
    }
  });

  it('does not abort a request that was answered', async () => {
    let signal: AbortSignal | undefined;
    const backend = makeBackend();
    const execute = backend.execute.bind(backend);
    backend.execute = (request, s) => {
      signal = s;
      return execute(request, s);
    };
    const handler = createHandler(backend, 'openai', false);
    const server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { connection: 'close' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }] }),
      });
      expect(response.status).toBe(200);
      await response.text();
      await new Promise((resolve) => server.close(resolve));
      expect(signal?.aborted).toBe(false);
    } finally {
      server.close();
    }
  });
});
