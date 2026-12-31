/** On a server, a client cannot set what is up to the owner of the key, for any provider. */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI21BackendAdapter,
  AnthropicBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  GenericFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import { createWebSocketHandler } from '@johnhenry/aimatey-http/websocket';
import {
  CoreHTTPHandler,
  handleStreamingRequest,
  type GenericRequest,
  type GenericResponse,
} from '@johnhenry/aimatey-http-core';
import { createCachingMiddleware } from '@johnhenry/aimatey-middleware';
import { createChatAction, createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, FrontendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';
import { withoutProviderTools } from '@johnhenry/aimatey-utils';
import { createHandler } from '../../packages/cli/src/proxy.js';

const key = { apiKey: 'k' };
const messages = [{ role: 'user', content: 'q' }];
const answer = {
  id: '1',
  type: 'message',
  role: 'assistant',
  model: 'm',
  content: [{ type: 'text', text: 'ok' }],
  stop_reason: 'end_turn',
  choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
  usage: { input_tokens: 1, output_tokens: 1, prompt_tokens: 1, completion_tokens: 1 },
};
afterEach(() => vi.restoreAllMocks());

/** What the provider gets for `body`, and the fields with a warning. */
async function send(
  frontend: FrontendAdapter,
  backend: BackendAdapter,
  body: object,
  providerTools?: boolean
) {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(answer));
  const bridge = new Bridge(frontend, backend);
  let warned: unknown[] = [];
  bridge.use(async (context, next) => {
    warned = (context.request.metadata.warnings ?? []).map(({ field }) => field);
    return next();
  });
  const status = vi.fn();
  await new CoreHTTPHandler({ bridge, providerTools }).handle(
    { method: 'POST', url: '/', headers: {}, body } as unknown as GenericRequest,
    {
      status,
      header: () => {},
      send: () => {},
      stream: async () => {},
      isWritable: () => true,
    } as unknown as GenericResponse
  );
  expect(status).toHaveBeenLastCalledWith(200);
  return { sent: JSON.parse(String(fetch.mock.lastCall![1]!.body)), warned };
}

const ir = (custom: unknown, content: unknown = 'q') => ({
  messages: [{ role: 'user', content }],
  parameters: { model: 'm', custom },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
});

describe('a client that sends the IR', () => {
  const generic = () => new GenericFrontendAdapter();
  const openai = {
    web_search_options: {},
    store: true,
    metadata: { a: 'b' },
    service_tier: 'priority',
    prompt_cache_retention: '24h',
    n: 9,
  };

  it('OpenAI', async () => {
    const backend = new OpenAIBackendAdapter(key);
    const allowed = { reasoning_effort: 'low', verbosity: 'low' };
    const { sent, warned } = await send(
      generic(),
      backend,
      ir({ openai: { ...openai, ...allowed } })
    );
    expect(sent).toMatchObject(allowed);
    for (const name of Object.keys(openai)) {
      expect(sent).not.toHaveProperty(name);
      expect(warned).toContain(name);
    }
    expect((await send(generic(), backend, ir({ openai }), true)).sent).toMatchObject(openai);
  });

  it('OpenRouter', async () => {
    const backend = new OpenRouterBackendAdapter(key);
    const custom = { provider: { data_collection: 'allow' }, route: 'fallback' };
    const { sent, warned } = await send(
      generic(),
      backend,
      ir({ ...custom, transforms: ['middle-out'] })
    );
    expect(sent).toMatchObject({ transforms: ['middle-out'] });
    expect(sent).not.toHaveProperty('provider');
    expect(sent).not.toHaveProperty('route');
    expect(warned).toEqual(['custom.provider', 'custom.route']);
    expect((await send(generic(), backend, ir(custom), true)).sent).toMatchObject(custom);
  });

  it('AI21', async () => {
    const { sent } = await send(generic(), new AI21BackendAdapter(key), ir({ n: 9 }));
    expect(sent).not.toHaveProperty('n');
  });

  it('a `custom` of a wrong shape is left out', () => {
    for (const custom of [null, 'x', 7]) {
      const cleaned = withoutProviderTools(ir(custom) as unknown as IRChatRequest);
      expect(cleaned.parameters?.custom).toBeUndefined();
    }
    const list = { openai: [{ store: true }], anthropic: ['x'] };
    const cleaned = withoutProviderTools(ir(list) as unknown as IRChatRequest);
    expect(cleaned.parameters?.custom).toEqual({ openai: {}, anthropic: {} });
  });
});

it('an OpenAI client', async () => {
  const send1 = (store: boolean) =>
    send(new OpenAIFrontendAdapter(), new OpenAIBackendAdapter(key), {
      model: 'm',
      messages,
      service_tier: 'priority',
      store,
    });
  const { sent, warned } = await send1(true);
  expect(sent).not.toHaveProperty('service_tier');
  expect(sent).not.toHaveProperty('store');
  expect(warned).toEqual(['service_tier', 'store']);
  // It can ask for less
  expect((await send1(false)).sent).toMatchObject({ store: false });
});

it('an Anthropic client', async () => {
  const file = { type: 'document', source: { type: 'file', file_id: 'file_1' } };
  const nested = { type: 'document', source: { type: 'content', content: [file] } };
  const image = { type: 'image', source: { type: 'file', file_id: 'file_1' } };
  const request = {
    model: 'm',
    max_tokens: 9,
    inference_geo: 'global',
    service_tier: 'auto',
    messages: [{ role: 'user', content: [file, nested, image] }],
  };
  const backend = new AnthropicBackendAdapter(key);
  const { sent, warned } = await send(new AnthropicFrontendAdapter(), backend, request);
  expect(JSON.stringify(sent)).not.toMatch(/file_1|inference_geo|service_tier/);
  expect(warned).toEqual(expect.arrayContaining(['inference_geo', 'service_tier', 'content']));
  const all = await send(new AnthropicFrontendAdapter(), backend, request, true);
  expect(all.sent).toMatchObject(request);
});

it('a middleware of the operator can set these fields', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(answer));
  const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
  bridge.use((context, next) => {
    const { parameters } = context.request;
    context.request = {
      ...context.request,
      parameters: { ...parameters, custom: { anthropic: { inference_geo: 'us' } } },
    };
    return next();
  });
  await bridge.chat({ model: 'm', max_tokens: 9, messages, inference_geo: 'global' } as never, {
    providerTools: false,
  });
  expect(JSON.parse(String(fetch.mock.lastCall![1]!.body)).inference_geo).toBe('us');
});

describe('the backend of a router', () => {
  const model = (name: string, price: number, qualityScore: number) => ({
    id: name,
    name,
    capabilities: { qualityScore, pricing: { input: price, output: price } },
  });
  const backend = (name: string, price: number, qualityScore: number) =>
    ({
      metadata: {
        name,
        version: '1',
        provider: name,
        capabilities: { streaming: true, chat: true, systemMessageStrategy: 'in-messages' },
      },
      execute: async (request: IRChatRequest) => ({
        message: { role: 'assistant', content: name },
        finishReason: 'stop',
        metadata: request.metadata,
      }),
      async *executeStream() {
        yield { type: 'content', sequence: 0, delta: name };
        yield { type: 'done', sequence: 1, finishReason: 'stop' };
      },
      listModels: async () => ({ models: [model(name, price, qualityScore)] }),
    }) as unknown as BackendAdapter;
  const bridgeWith = (config: object) => {
    const router = new Router({ defaultBackend: 'cheap', ...config });
    router.register('cheap', backend('cheap', 0.0001, 10));
    router.register('good', backend('good', 0.05, 100));
    return new Bridge(new GenericFrontendAdapter(), router);
  };
  const request = (custom?: unknown) =>
    ({
      messages: [{ role: 'user', content: 'q' }],
      parameters: {},
      metadata: { requestId: 'r', timestamp: 1, provenance: {}, custom },
    }) as unknown as IRChatRequest;
  const answered = async (bridge: ReturnType<typeof bridgeWith>, custom: unknown, options = {}) => {
    const response = await bridge.chat(request(custom), options);
    let streamed = '';
    for await (const chunk of bridge.chatStream(request(custom), options)) {
      streamed += (chunk as { delta?: string }).delta ?? '';
    }
    expect(streamed).toBe(response.message.content);
    return response;
  };
  const byCost = { capabilityBasedRouting: true, optimization: 'cost' };
  const quality = { optimization: 'quality' };

  it.each([
    ['backend', {}, { backend: 'good' }],
    ['capabilityRequirements', byCost, { capabilityRequirements: quality }],
  ])('a client cannot pick it with `%s`', async (name, config, custom) => {
    const bridge = bridgeWith(config);
    const response = await answered(bridge, { ...custom, mine: 1 }, { providerTools: false });
    expect(response.message.content).toBe('cheap');
    expect(response.metadata.custom).toMatchObject({ mine: 1 });
    expect(response.metadata.warnings).toMatchObject([{ field: `metadata.custom.${name}` }]);
    expect((await answered(bridge, custom)).message.content).toBe('good');
  });

  it('the operator still can', async () => {
    const options = { providerTools: false, backend: 'good' };
    const response = await answered(bridgeWith({}), { backend: 'cheap' }, options);
    expect(response.message.content).toBe('good');
  });

  it('metadata of a wrong shape is left to the validation', async () => {
    for (const metadata of [null, 'x', { custom: null }, { custom: 'x' }]) {
      const odd = { ...request(), metadata } as unknown as IRChatRequest;
      const chat = (options?: object) =>
        bridgeWith({})
          .chat(odd, options)
          .then(
            () => 'answered',
            (error: Error) => error.message
          );
      expect(await chat({ providerTools: false })).toBe(await chat());
    }
  });
});

describe('the decision routes of the proxy', () => {
  const extras = {
    provider: { data_collection: 'allow' },
    trace: { t: 1 },
    session_id: 's',
    keep_alive: -1,
  };
  const real = globalThis.fetch;
  const ask = async (options: object) => {
    let sent: unknown;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).startsWith('http://127.0.0.1')) {
        return real(url, init);
      }
      sent = JSON.parse(String(init!.body));
      return Response.json({ model: 'm', answers: { a: { type: 'noul', noul: 0.9 } } });
    });
    const backend = new OpenRouterBackendAdapter(key);
    const server = createServer(createHandler(backend, 'openai', false, options));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/v1/decisions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'm',
        state: 's',
        questions: { a: { type: 'noul', instructions: 'i' } },
        user: 'u',
        ...extras,
      }),
    });
    expect(response.status).toBe(200);
    await response.text();
    server.closeAllConnections();
    server.close();
    return sent;
  };

  it('leave out what is up to the owner of the key', async () => {
    const sent = await ask({});
    expect(sent).toMatchObject({ user: 'u' });
    for (const name of Object.keys(extras)) {
      expect(sent).not.toHaveProperty(name);
    }
    expect(await ask({ providerTools: true })).toMatchObject({ user: 'u', ...extras });
  });
});

describe('who the caller is', () => {
  const request = (metadata: object = {}) => ({
    messages: [{ role: 'user', content: 'q' }],
    parameters: { model: 'm', temperature: 0 },
    metadata: { requestId: 'r', timestamp: 1, ...metadata },
  });
  const cachedBridge = () => {
    const seen: IRChatRequest[] = [];
    const answer = (got: IRChatRequest) => {
      seen.push(got);
      return `answer ${seen.length}`;
    };
    const backend = {
      metadata: {
        name: 'b',
        version: '1',
        provider: 'b',
        capabilities: { streaming: true, chat: true, systemMessageStrategy: 'in-messages' },
      },
      execute: async (got: IRChatRequest) => ({
        message: { role: 'assistant', content: answer(got) },
        finishReason: 'stop',
        metadata: got.metadata,
      }),
      async *executeStream(got: IRChatRequest) {
        yield { type: 'content', sequence: 0, delta: answer(got) };
        yield { type: 'done', sequence: 1, finishReason: 'stop' };
      },
    } as unknown as BackendAdapter;
    const bridge = new Bridge(new GenericFrontendAdapter(), backend);
    bridge.use(createCachingMiddleware({}));
    return { bridge, seen };
  };
  const post = async (bridge: Bridge, body: unknown, options = {}) => {
    let sent = '';
    await new CoreHTTPHandler({ bridge, ...options }).handle(
      { method: 'POST', url: '/chat', headers: {}, body } as never,
      {
        status() {},
        header() {},
        send: (data: unknown) => (sent = JSON.stringify(data)),
        stream: async (chunks: AsyncIterable<unknown>) => {
          for await (const chunk of chunks) {
            sent += JSON.stringify(chunk);
          }
        },
        isWritable: () => true,
      } as never
    );
    return sent;
  };

  it.each([{}, { providerTools: true }])(
    'a client of the HTTP handler does not get the cached answer of another caller, %j',
    async (options) => {
      const { bridge, seen } = cachedBridge();
      const own = await bridge.chat(request() as never, { principal: 'alice' });
      expect(own.message.content).toBe('answer 1');
      expect(
        await post(bridge, request({ principal: 'alice', custom: { a: 1 } }), options)
      ).toContain('answer 2');
      expect(seen[1]!.metadata.principal).toBeUndefined();
      expect(seen[1]!.metadata.custom).toEqual({ a: 1 });
      await post(bridge, { ...request({ principal: 'alice' }), stream: true }, options);
      expect(seen[2]!.metadata.principal).toBeUndefined();

      // Own properties of these names, as `JSON.parse()` makes them
      const id = '"requestId":"r","timestamp":1';
      for (const more of [
        `"metadata":{${id},"__proto__":{"principal":"alice"}}`,
        `"metadata":{${id}},"__proto__":{"metadata":{"principal":"alice"}}`,
      ]) {
        const text = `{"messages":[{"role":"user","content":"q"}],"parameters":{"model":"m","temperature":0},${more}}`;
        expect(await post(bridge, JSON.parse(text), options)).not.toContain('answer 1"');
        expect(seen.at(-1)!.metadata.principal).toBeUndefined();
      }

      // An empty name of the server replaces that of the client, and nothing is cached
      const claim = request({ principal: 'alice' }) as never;
      const anonymous = await bridge.chat(claim, { principal: '' });
      expect(anonymous.message.content).not.toBe('answer 1');

      // The server still has its cache
      const again = await bridge.chat(request() as never, { principal: 'alice' });
      expect(again.message.content).toBe('answer 1');
    }
  );

  it('nor one of the WebSocket handler and of handleStreamingRequest()', async () => {
    const { bridge, seen } = cachedBridge();
    let receive: (event: unknown) => void = () => {};
    const done = new Promise<void>((resolve) => {
      createWebSocketHandler(bridge, { heartbeatMs: 0 })({
        send: (data) => JSON.parse(data).type === 'done' && resolve(),
        close() {},
        on: (type, listener) => {
          if (type === 'message') {
            receive = listener;
          }
        },
      });
    });
    const body = request({ principal: 'alice' });
    receive(JSON.stringify({ type: 'chat', id: '1', request: body }));
    await done;
    const response = { writable: true, setHeader() {}, writeHead() {}, write() {}, end() {} };
    await handleStreamingRequest(bridge, body, response as never);
    expect(seen.map(({ metadata }) => metadata.principal)).toEqual([undefined, undefined]);
  });

  it('`toRequest` can set it', async () => {
    const { bridge, seen } = cachedBridge();
    const handler = createChatHandler({
      bridge,
      toRequest: () => ({ ...request({ principal: 'alice' }), stream: false }),
    });
    const ask = () =>
      handler(new Request('http://localhost/', { method: 'POST', body: '{"messages":[]}' }));
    expect(await (await ask()).text()).toContain('answer 1');
    expect(await (await ask()).text()).toContain('answer 1');
    expect(seen).toHaveLength(1);
  });

  it('a bridge of an older version is refused', async () => {
    const { bridge } = cachedBridge();
    // The class of an older version: the same methods, without the getter
    const { checksClientFields: _new, ...older } = Object.getOwnPropertyDescriptors(
      Bridge.prototype
    );
    Object.setPrototypeOf(bridge, Object.create(Object.prototype, older));
    const text = /Update @johnhenry\/aimatey-core/;
    expect(() => new CoreHTTPHandler({ bridge })).toThrow(text);
    const { bridge: current } = cachedBridge();
    const routes = [{ path: '/a', bridge }];
    expect(() => new CoreHTTPHandler({ bridge: current, routes } as never)).toThrow(text);
    expect(() => createWebSocketHandler(bridge)).toThrow(text);
    expect(() => createChatHandler({ bridge, toRequest: () => ({}) })).toThrow(text);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let sent = '';
    const response = { writable: true, setHeader() {}, writeHead() {}, on() {} };
    const end = vi.fn();
    const write = (data: string) => (sent += data);
    await handleStreamingRequest(bridge, {}, { ...response, write, end } as never);
    expect(sent).toContain('Internal Server Error');
    expect(String(log.mock.calls[0]![1])).toMatch(text);
    expect(end).toHaveBeenCalledOnce();
    // The action has no such option, so its error does not name it
    log.mockClear();
    await expect(createChatAction({ bridge })({ messages: [] })).rejects.toThrow();
    expect(String(log.mock.calls[0]![1])).toMatch(/Update @johnhenry\/aimatey-core\.$/);
    expect(() => new CoreHTTPHandler({ bridge, providerTools: true })).not.toThrow();
  });
});
