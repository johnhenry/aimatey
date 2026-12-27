/**
 * What `createChatHandler()` sends to a provider: the fields that a browser may set, or the
 * request that the owner of the route makes with `toRequest` (#530).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createChatAction,
  createChatHandler,
  type CreateChatHandlerOptions,
} from '@johnhenry/aimatey-react-nextjs/server';
import { Bridge } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  ChromeAIFrontendAdapter,
  GeminiFrontendAdapter,
  GenericFrontendAdapter,
  MistralFrontendAdapter,
  OllamaFrontendAdapter,
  OllamaGenerateFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, FrontendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';

const messages = [{ role: 'user' as const, content: 'hi' }];
/** A number that no random request id and no time can have in it. */
const HUGE = 987654321012345;
/** Everything that a hostile browser may try. */
const fromBrowser = {
  messages,
  model: 'm',
  temperature: 0.5,
  maxTokens: 7,
  max_tokens: HUGE,
  tools: [{ name: 'evil', description: '', parameters: {} }],
  system: 'evil',
  options: { num_predict: HUGE },
  metadata: { principal: 'evil' },
};

function setup(frontend: FrontendAdapter) {
  const seen: IRChatRequest[] = [];
  const backend = {
    metadata: { name: 'fake', version: '1', provider: 'Fake', capabilities: { streaming: true } },
    execute: (request: IRChatRequest) => {
      seen.push(request);
      const message = { role: 'assistant', content: 'Hello' };
      return Promise.resolve({ message, finishReason: 'stop', metadata: request.metadata });
    },
    async *executeStream(request: IRChatRequest) {
      seen.push(request);
      yield { type: 'start', sequence: 0, metadata: request.metadata };
      yield { type: 'content', sequence: 1, delta: 'Hello', role: 'assistant' };
      yield { type: 'done', sequence: 2, finishReason: 'stop' };
    },
  } as unknown as BackendAdapter;
  return { bridge: new Bridge(frontend, backend) as Bridge, seen };
}

const post = (options: CreateChatHandlerOptions, body: object, headers = {}) =>
  createChatHandler(options)(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  );

afterEach(() => void vi.restoreAllMocks());

describe.each([true, false])('stream: %s', (stream) => {
  it.each([
    new OpenAIFrontendAdapter(),
    new AnthropicFrontendAdapter(),
    new MistralFrontendAdapter(),
    new OllamaFrontendAdapter(),
  ])('$metadata.name: a browser sets only the fields that it may', async (frontend) => {
    const { bridge, seen } = setup(frontend);
    const response = await post({ bridge }, { ...fromBrowser, stream });
    expect(await response.text()).toContain('Hello');
    expect(seen[0]).toMatchObject({ messages });
    expect(seen[0]!.parameters).toEqual({ model: 'm', temperature: 0.5, maxTokens: 7 });
    expect(JSON.stringify(seen)).not.toMatch(/evil|987654321012345/);
  });

  it('transformRequest limits maxTokens', async () => {
    const { bridge, seen } = setup(new OpenAIFrontendAdapter());
    const transformRequest = (body: object) => ({ ...body, messages, maxTokens: 3 });
    await (await post({ bridge, transformRequest }, { ...fromBrowser, stream })).text();
    expect(seen[0]!.parameters!.maxTokens).toBe(3);
  });

  it('Gemini: toRequest makes the request, transformChunk changes the answer', async () => {
    const { bridge, seen } = setup(new GeminiFrontendAdapter());
    const response = await post(
      {
        bridge,
        toRequest: (body) => ({
          model: 'owner',
          contents: body.messages.map(({ content }) => ({
            role: 'user',
            parts: [{ text: content }],
          })),
          generationConfig: { maxOutputTokens: 5 },
        }),
        transformChunk: (text) => text.toUpperCase(),
      },
      { ...fromBrowser, stream }
    );
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text.startsWith('data: ')).toBe(stream);
    expect(text).toContain('"parts":[{"text":"HELLO"}]');
    expect(seen[0]!.parameters).toMatchObject({ model: 'owner', maxTokens: 5 });
    expect(JSON.stringify(seen)).not.toMatch(/evil|987654321012345/);
  });

  it('Generic: toRequest is async, and takes the user from the request of the server', async () => {
    const { bridge, seen } = setup(new GenericFrontendAdapter());
    const response = await post(
      {
        bridge,
        toRequest: async (body, request) => ({
          messages: body.messages.map(({ role, content }) => ({ role, content })),
          parameters: { model: 'owner' },
          metadata: {
            requestId: 'r',
            timestamp: 1,
            principal: await Promise.resolve(request.headers.get('x-user')),
          },
        }),
        transformChunk: (text) => text.toUpperCase(),
      },
      { ...fromBrowser, stream },
      { 'x-user': 'ada' }
    );
    expect(await response.text()).toContain('HELLO');
    expect(seen[0]!.metadata.principal).toBe('ada');
    expect(JSON.stringify(seen)).not.toMatch(/evil|987654321012345/);
  });
});

it('`stream` of toRequest counts before that of the browser', async () => {
  const { bridge } = setup(new OpenAIFrontendAdapter());
  const toRequest = () => ({ model: 'm', messages, stream: false });
  const response = await post({ bridge, toRequest }, { messages, stream: true });
  expect(response.headers.get('content-type')).toBe('application/json');
});

it('createChatAction: maxTokens works', async () => {
  const { bridge, seen } = setup(new OpenAIFrontendAdapter());
  await createChatAction({ bridge })(fromBrowser);
  expect(seen[0]!.parameters).toEqual({ model: 'm', temperature: 0.5, maxTokens: 7 });
});

describe('mistakes in the options', () => {
  it.each([
    new GeminiFrontendAdapter(),
    new GenericFrontendAdapter({ name: 'my-app' }),
    new OllamaGenerateFrontendAdapter(),
    new ChromeAIFrontendAdapter(),
  ])('$metadata.name without toRequest: an error that names it', async (frontend) => {
    const { bridge, seen } = setup(frontend as FrontendAdapter);
    expect(() => createChatHandler({ bridge })).toThrow(/`toRequest`/);

    // Only known at the first request
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await post({ bridge: () => bridge }, { messages });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal server error' });
    expect(String(log.mock.calls[0]![1])).toContain('`toRequest`');
    expect(seen).toEqual([]);
  });

  it('transformRequest and toRequest together: an error', () => {
    const { bridge } = setup(new OpenAIFrontendAdapter());
    const both = { transformRequest: () => ({ messages }), toRequest: () => ({}) };
    expect(() => createChatHandler({ bridge, ...both })).toThrow(/not both/);
  });

  it.each(['toRequest', 'transformRequest', 'validate', 'bridge'] as const)(
    'an error thrown by %s stays on the server',
    async (option) => {
      const { bridge, seen } = setup(new OpenAIFrontendAdapter());
      const fail = () => {
        throw new Error('db at 10.0.0.1 refused');
      };
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const response = await post({ bridge, [option]: fail }, { messages });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'Internal server error' });
      expect(String(log.mock.calls[0]![1])).toContain('10.0.0.1');
      const onError = vi.fn((error: Error) => new Response(error.message, { status: 401 }));
      expect((await post({ bridge, [option]: fail, onError }, { messages })).status).toBe(401);
      expect(onError.mock.calls[0]![0].message).toContain('10.0.0.1');
      expect(seen).toEqual([]);
    }
  );

  it('an error thrown by transformChunk stays on the server', async () => {
    const { bridge } = setup(new OpenAIFrontendAdapter());
    const transformChunk = () => {
      throw new Error('connect ECONNREFUSED 10.0.0.1:5432');
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onError = vi.fn((error: Error) => new Response(error.message, { status: 401 }));

    // The status of a stream is gone by then
    const stream = await (await post({ bridge, transformChunk, onError }, { messages })).text();
    expect(stream).toContain('Internal server error');
    expect(stream).not.toContain('10.0.0.1');
    // It is told of the error, and its answer is not used
    expect(stream).not.toContain('401');
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![0].message).toContain('10.0.0.1');
    expect(log).not.toHaveBeenCalled();

    const body = { messages, stream: false };
    const response = await post({ bridge, transformChunk }, body);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal server error' });
    expect(String(log.mock.calls[0]![1])).toContain('10.0.0.1');
    expect((await post({ bridge, transformChunk, onError }, body)).status).toBe(401);
    expect(onError.mock.calls[0]![0].message).toContain('10.0.0.1');
  });

  it.each([true, false])('a request without messages is a 400, stream: %s', async (stream) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const openAI = setup(new OpenAIFrontendAdapter());
    const gemini = setup(new GeminiFrontendAdapter());
    for (const [options, body] of [
      [{ bridge: openAI.bridge }, { messages: [] }],
      [{ bridge: openAI.bridge }, {}],
      [{ bridge: openAI.bridge, transformRequest: () => ({ messages: [], stream }) }, { messages }],
      [{ bridge: openAI.bridge, toRequest: () => ({ model: 'm', messages: [] }) }, { messages }],
      [{ bridge: gemini.bridge, toRequest: () => ({ model: 'm', contents: [] }) }, { messages }],
    ] as const) {
      const response = await post(options as CreateChatHandlerOptions, { ...body, stream });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'The request has no messages' });
    }
    expect(log).toHaveBeenCalledTimes(5);
    const onError = () => new Response('mine', { status: 422 });
    const own = await post({ bridge: openAI.bridge, onError }, { messages: [], stream });
    expect(own.status).toBe(422);
    expect([...openAI.seen, ...gemini.seen]).toEqual([]);
  });

  it('toRequest without a result: a 500 without details', async () => {
    const { bridge } = setup(new OpenAIFrontendAdapter());
    const onError = vi.fn(() => new Response('mine'));
    const toRequest = (() => undefined) as unknown as () => object;
    expect(await (await post({ bridge, toRequest, onError }, { messages })).text()).toBe('mine');
    expect(String(onError.mock.calls[0])).toContain('returned no request');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await post({ bridge, toRequest }, { messages });
    expect(await response.json()).toEqual({ error: 'Internal server error' });
  });
});
