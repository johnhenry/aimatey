/** On a server, a client cannot set what is up to the owner of the key, for any provider. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI21BackendAdapter,
  AnthropicBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  GenericFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import {
  CoreHTTPHandler,
  type GenericRequest,
  type GenericResponse,
} from '@johnhenry/aimatey-http-core';
import type { BackendAdapter, FrontendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';
import { withoutProviderTools } from '@johnhenry/aimatey-utils';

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
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(answer));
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
  await bridge.chat(
    { model: 'm', max_tokens: 9, messages, inference_geo: 'global' } as never,
    { providerTools: false }
  );
  expect(JSON.parse(String(fetch.mock.lastCall![1]!.body)).inference_geo).toBe('us');
});
