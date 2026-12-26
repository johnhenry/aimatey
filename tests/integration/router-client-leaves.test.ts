/**
 * A client that leaves is not counted as a failure of the backend (#358): it
 * does not open the circuit breaker, and no other backend is asked.
 */

import {
  Agent,
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type RequestListener,
  type Server,
} from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { NodeHTTPListener } from '@johnhenry/aimatey-http';
import { createDisconnectSignal } from '@johnhenry/aimatey-http-core';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

const THRESHOLD = 3;
const servers: Server[] = [];

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A provider that is silent, closes the connection, or answers. */
async function provider() {
  const state = {
    mode: 'silent' as 'silent' | 'reset' | 'answer',
    requests: 0,
    asked: () => {},
    url: '',
  };
  state.url = await listen((req, res) => {
    state.requests++;
    let body = '';
    req.on('data', (part: Buffer) => (body += part.toString()));
    req.on('end', () => {
      if (state.mode === 'reset') req.socket.destroy();
      if (state.mode === 'answer') {
        const message = { role: 'assistant', content: 'Hello' };
        const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
        if ((JSON.parse(body) as { stream?: boolean }).stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          const choice = { index: 0, delta: message, finish_reason: 'stop' };
          res.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          const choice = { index: 0, message, finish_reason: 'stop' };
          res.end(JSON.stringify({ id: 'x', model: 'm', choices: [choice], usage }));
        }
      }
      state.asked();
    });
  });
  return state;
}

let a: Awaited<ReturnType<typeof provider>>;
let b: typeof a;
let router: Router;

beforeEach(async () => {
  a = await provider();
  b = await provider();
  router = new Router({
    defaultBackend: 'a',
    fallbackStrategy: 'sequential',
    enableCircuitBreaker: true,
    circuitBreakerThreshold: THRESHOLD,
  });
  router.register('a', new OpenAIBackendAdapter({ apiKey: 'k', baseURL: a.url }));
  router.register('b', new OpenAIBackendAdapter({ apiKey: 'k', baseURL: b.url }));
  router.setFallbackChain(['a', 'b']);
});

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

const breaker = (name: string) => router.getBackendInfo(name)!.circuitBreakerState;
const failures = (name: string) => router.getBackendStats(name)!.failedRequests;
const nextRequest = () => new Promise<void>((resolve) => (a.asked = resolve));
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'gpt-4o' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

async function run(stream: boolean, signal?: AbortSignal): Promise<string> {
  if (!stream) {
    return router.execute(request, signal).then(
      () => 'done',
      () => 'error'
    );
  }
  let last = '';
  for await (const chunk of router.executeStream(request, signal)) last = chunk.type;
  return last;
}

describe.each([true, false])('streaming: %s', (stream) => {
  it('clients of a server that leave do not open the circuit', async () => {
    const url = await listen(NodeHTTPListener(new Bridge(new OpenAIFrontendAdapter(), router)));
    const send = (onResponse: (res: IncomingMessage) => void) => {
      const client = httpRequest(
        `${url}/v1/chat/completions`,
        { method: 'POST', headers: { 'content-type': 'application/json' } },
        onResponse
      );
      client.on('error', () => {});
      client.end(JSON.stringify({ model: 'gpt-4o', stream, messages: request.messages }));
      return client;
    };
    for (let i = 0; i <= THRESHOLD; i++) {
      const asked = nextRequest();
      const client = send(() => {});
      await asked;
      client.destroy();
      await settle();
    }
    expect([breaker('a'), breaker('b')]).toEqual(['closed', 'closed']);
    expect([failures('a'), failures('b'), b.requests]).toEqual([0, 0, 0]);

    // The next client is served by the same backend.
    a.mode = 'answer';
    const answer = await new Promise<string>((resolve) =>
      send((res) => {
        let text = '';
        res.on('data', (part: Buffer) => (text += part.toString()));
        res.on('end', () => resolve(`${res.statusCode} ${text}`));
      })
    );
    expect(answer).toMatch(/^200 .*Hello/s);
    expect(b.requests).toBe(0);
  });

  it('the idle timeout of the server counts, so that waiting clients get the next backend', async () => {
    b.mode = 'answer';
    const bridge = new Bridge(new OpenAIFrontendAdapter(), router);
    const url = await listen(NodeHTTPListener(bridge, { timeout: 100 }));
    const answers: string[] = [];
    for (let i = 0; i < THRESHOLD + 2; i++) {
      answers.push(
        await fetch(`${url}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'gpt-4o', stream, messages: request.messages }),
        }).then(
          async (res) => ((await res.text()).includes('Hello') ? 'answer' : 'other'),
          () => 'closed'
        )
      );
      await settle();
    }
    expect([a.requests, b.requests]).toEqual([THRESHOLD, 2]);
    expect(breaker('a')).toBe('open');
    expect(answers).toEqual(['closed', 'closed', 'closed', 'answer', 'answer']);
  });

  it("an application's own signal does not open the circuit", async () => {
    for (let i = 0; i <= THRESHOLD; i++) {
      const controller = new AbortController();
      const asked = nextRequest();
      const result = run(stream, controller.signal);
      await asked;
      controller.abort(new Error('not needed any more'));
      await result;
    }
    expect([breaker('a'), breaker('b')]).toEqual(['closed', 'closed']);
    expect([failures('a'), failures('b'), b.requests]).toEqual([0, 0, 0]);
  });

  it('a deadline of the caller counts, but no other backend is asked', async () => {
    for (let i = 0; i < THRESHOLD; i++) {
      await run(stream, AbortSignal.timeout(30));
    }
    expect([breaker('a'), breaker('b')]).toEqual(['open', 'closed']);
    expect([failures('b'), b.requests]).toEqual([0, 0]);
  });

  it('a connection that the provider closes counts, and the next backend is asked', async () => {
    a.mode = 'reset';
    b.mode = 'answer';
    const { signal } = new AbortController();
    for (let i = 0; i < THRESHOLD; i++) {
      expect(await run(stream, signal)).toBe('done');
    }
    expect([breaker('a'), breaker('b')]).toEqual(['open', 'closed']);
    expect(b.requests).toBe(THRESHOLD);
  });
});

it('embed(): a cancelled request does not count, and no other backend is asked', async () => {
  for (let i = 0; i <= THRESHOLD; i++) {
    const controller = new AbortController();
    const asked = nextRequest();
    const result = router.embed({ input: 'hi' } as never, controller.signal).catch(() => {});
    await asked;
    controller.abort();
    await result;
  }
  expect([breaker('a'), failures('a'), b.requests]).toEqual(['closed', 0, 0]);
});

it('dispatchParallel(): only a backend that was too slow counts', async () => {
  b.mode = 'answer';
  await router.dispatchParallel(request, { backends: ['a', 'b'] });
  await settle();
  expect(failures('a')).toBe(0);
  await expect(
    router.dispatchParallel(request, { backends: ['a'], timeout: 30 })
  ).rejects.toThrow();
  expect(failures('a')).toBe(1);
});

it('leaves no listeners on a connection that is kept alive', async () => {
  a.mode = 'answer';
  const bridge = new Bridge(new OpenAIFrontendAdapter(), router);
  const counts: number[] = [];
  const sockets = new Set<unknown>();
  const handler = NodeHTTPListener(bridge);
  const url = await listen((req, res) => {
    sockets.add(req.socket);
    counts.push(req.socket.listenerCount('timeout'));
    void handler(req, res);
  });
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve, reject) => {
      const client = httpRequest(
        `${url}/v1/chat/completions`,
        { method: 'POST', agent, headers: { 'content-type': 'application/json' } },
        (res) => res.resume().on('end', resolve)
      );
      client.on('error', reject);
      client.end(JSON.stringify({ model: 'gpt-4o', messages: request.messages }));
    });
  }
  agent.destroy();
  expect(sockets.size).toBe(1);
  // The first request adds one listener, for all of them.
  expect(new Set(counts.slice(1)).size).toBe(1);
  expect(counts[1]! - counts[0]!).toBeLessThanOrEqual(1);
});

it('uses one listener for many requests at once on a connection, and aborts each of them', async () => {
  const warnings: Error[] = [];
  const onWarning = (warning: Error) => void warnings.push(warning);
  process.on('warning', onWarning);
  const COUNT = 20;
  const signals: AbortSignal[] = [];
  const listeners: number[] = [];
  const aborted = Promise.withResolvers<void>();
  const url = await listen((req, res) => {
    const before = req.socket.listenerCount('timeout');
    const signal = createDisconnectSignal(res)!;
    listeners.push(req.socket.listenerCount('timeout') - before);
    signals.push(signal);
    if (signals.length === COUNT) {
      signal.addEventListener('abort', () => aborted.resolve());
      req.socket.setTimeout(30);
    }
  });
  const client = connect(Number(new URL(url).port), '127.0.0.1');
  client.on('error', () => {});
  client.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'.repeat(COUNT));
  await aborted.promise;
  await settle();
  process.off('warning', onWarning);
  expect(listeners).toEqual([1, ...Array<number>(COUNT - 1).fill(0)]);
  expect(signals.map((signal) => (signal.reason as Error).name)).toEqual(
    Array<string>(COUNT).fill('TimeoutError')
  );
  expect(warnings.map((warning) => warning.name)).not.toContain('MaxListenersExceededWarning');
});

it('an application that handles the timeout itself keeps its response', async () => {
  const signals: AbortSignal[] = [];
  const url = await listen((req, res) => {
    signals.push(createDisconnectSignal(res)!);
    res.setTimeout(30, () => res.end('still here'));
    req.resume();
  });
  expect(await (await fetch(url)).text()).toBe('still here');
  await settle();
  expect(signals[0]!.aborted).toBe(false);
});

it('a bridge with retries stops waiting for the next try when the client leaves', async () => {
  a.mode = 'reset';
  const backend = new OpenAIBackendAdapter({ apiKey: 'k', baseURL: a.url });
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend, { retries: 3 });
  const controller = new AbortController();
  const asked = nextRequest();
  const result = bridge.chat({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] }, {
    signal: controller.signal,
  } as never);
  result.catch(() => {});
  await asked;
  await settle();
  const start = performance.now();
  controller.abort();
  await expect(result).rejects.toThrow();
  expect(performance.now() - start).toBeLessThan(500);
  expect(a.requests).toBe(1);
});

it('a bridge with retries does not repeat a cancelled request', async () => {
  const backend = new OpenAIBackendAdapter({ apiKey: 'k', baseURL: a.url });
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend, { retries: 2 });
  const controller = new AbortController();
  const asked = nextRequest();
  const result = bridge.chat({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] }, {
    signal: controller.signal,
  } as never);
  result.catch(() => {});
  await asked;
  const start = performance.now();
  controller.abort();
  await expect(result).rejects.toThrow();
  expect(performance.now() - start).toBeLessThan(500);
  expect(a.requests).toBe(1);
});
