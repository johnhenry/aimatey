/** What becomes of the fields of a client that the IR has no place for (#532). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import {
  AnthropicBackendAdapter,
  GroqBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { createCachingMiddleware } from '@johnhenry/aimatey-middleware';
import type {
  BackendAdapter,
  FrontendAdapter,
  IRChatRequest,
  IRWarning,
} from '@johnhenry/aimatey-types';

const openAIAnswer = {
  id: 'c',
  model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};
const anthropicAnswer = {
  id: 'm',
  type: 'message',
  role: 'assistant',
  model: 'm',
  content: [{ type: 'text', text: 'Hi' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 1, output_tokens: 1 },
};
afterEach(() => vi.restoreAllMocks());

function bridge(frontend: FrontendAdapter, backend: BackendAdapter) {
  const answer = backend instanceof AnthropicBackendAdapter ? anthropicAnswer : openAIAnswer;
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify(answer)));
  return { bridge: new Bridge(frontend, backend), fetch };
}

/** The body that the provider gets, and the fields that the answer has a warning for. */
async function send(frontend: FrontendAdapter, backend: BackendAdapter, request: object) {
  const { bridge: target, fetch } = bridge(frontend, backend);
  let warnings: readonly IRWarning[] = [];
  target.use(async (_, next) => {
    const response = await next();
    warnings = response.metadata.warnings ?? [];
    return response;
  });
  await target.chat(request as never);
  return {
    body: JSON.parse(fetch.mock.lastCall![1]!.body as string),
    warned: warnings.map(({ field }) => field),
  };
}
const key = { apiKey: 'k' };
const messages = [{ role: 'user', content: 'Hi' }];
const schema = { type: 'object', properties: {}, additionalProperties: false };

describe('OpenAI format', () => {
  const frontend = new OpenAIFrontendAdapter();
  const native = {
    metadata: { a: 'b' },
    parallel_tool_calls: false,
    reasoning_effort: 'low',
    service_tier: 'flex',
    store: false,
    verbosity: 'low',
  };
  const tools = [
    { type: 'function', function: { name: 'f', parameters: schema, strict: true } },
    { type: 'function', function: { name: 'g', parameters: schema, strict: false } },
  ];
  const request = { model: 'm', messages, ...native, tools, n: 2, logprobs: true, seed: null };

  it('reaches OpenAI, with a warning for the rest', async () => {
    const { body, warned } = await send(frontend, new OpenAIBackendAdapter(key), request);
    expect(body).toMatchObject(native);
    expect(body.tools[0].function.strict).toBe(true);
    expect(body.tools[1].function).not.toHaveProperty('strict');
    expect(body).not.toHaveProperty('n');
    expect(body).not.toHaveProperty('logprobs');
    expect(warned).toEqual(['n', 'logprobs']);
  });

  it.each([
    ['another one', new MistralBackendAdapter(key)],
    ['one that extends the OpenAI backend', new GroqBackendAdapter(key)],
    ['Anthropic', new AnthropicBackendAdapter(key)],
    ['another server', new OpenAIBackendAdapter({ ...key, baseURL: 'https://other.test/v1' })],
  ])('has a warning for each with %s', async (_, backend) => {
    const { body, warned } = await send(frontend, backend, request);
    for (const field of [...Object.keys(native), 'openai']) expect(body).not.toHaveProperty(field);
    expect(JSON.stringify(body)).not.toContain('strict');
    expect([...warned].sort()).toEqual(
      [...Object.keys(native), 'logprobs', 'n', 'tools.f.strict'].sort()
    );
  });

  it('a plain request has no warnings, and the start of a stream has them', async () => {
    const plain = { model: 'm', messages, stream_options: { include_usage: true }, user: 'u' };
    expect((await frontend.toIR(plain as never)).metadata.warnings).toBeUndefined();

    const ir = await frontend.toIR(request as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('data: [DONE]\n\n'));
    for await (const chunk of new OpenAIBackendAdapter(key).executeStream(ir)) {
      if (chunk.type !== 'start') continue;
      expect(chunk.metadata.warnings?.map(({ field }) => field)).toEqual(['n', 'logprobs']);
    }
  });
});

it.each([
  ['eu.api.openai.com', true],
  ['us.api.openai.com:443', true],
  ['xx.api.openai.com', false],
  ['eu.api.openai.com.other.test', false],
  ['eu-api.openai.com', false],
  ['other.test/eu.api.openai.com', false],
  ['eu.api.openai.com@other.test', false],
])('the host %s is of OpenAI: %s', async (host, own) => {
  const backend = new OpenAIBackendAdapter({ ...key, baseURL: `https://${host}/v1` });
  const request = { model: 'm', messages, service_tier: 'flex' };
  const { body, warned } = await send(new OpenAIFrontendAdapter(), backend, request);
  expect(body.service_tier).toBe(own ? 'flex' : undefined);
  expect(warned).toEqual(own ? [] : ['service_tier']);
});

describe('Anthropic format', () => {
  const frontend = new AnthropicFrontendAdapter();
  const request = {
    model: 'claude-sonnet-4-6',
    max_tokens: 9,
    messages,
    metadata: { user_id: 'user-1' },
    service_tier: 'standard_only',
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    tools: [{ name: 'f', input_schema: schema, strict: true }],
    tool_choice: { type: 'any', disable_parallel_tool_use: true },
    container: 'c',
    speed: 'fast',
  };

  it('reaches Anthropic, with a warning for the rest', async () => {
    const { body, warned } = await send(frontend, new AnthropicBackendAdapter(key), request);
    const { messages: _, speed: __, ...rest } = request;
    expect(body).toMatchObject(rest);
    expect(body).not.toHaveProperty('speed');
    expect(warned).toEqual(['speed']);
  });

  it('another server gets them only with `clientFields`', async () => {
    const config = { ...key, baseURL: 'https://other.test/v1' };
    const { body, warned } = await send(frontend, new AnthropicBackendAdapter(config), request);
    expect(JSON.stringify(body)).not.toMatch(/user-1|service_tier|strict|parallel|effort/);
    expect(warned).toContain('metadata');
    const proxy = new AnthropicBackendAdapter({ ...config, clientFields: true });
    const sent = await send(frontend, proxy, request);
    expect(sent.body).toMatchObject({ metadata: request.metadata, service_tier: 'standard_only' });
    expect(sent.warned).toEqual(['speed']);
  });

  it('a `tool_choice` that is a string is ignored', async () => {
    const ir = await frontend.toIR({ ...request, tool_choice: 'auto' } as never);
    expect(ir.toolChoice).toBeUndefined();
  });

  it('settings without a schema', async () => {
    const { body } = await send(frontend, new AnthropicBackendAdapter(key), {
      ...request,
      output_config: { effort: 'low' },
    });
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  it('another provider gets the schema, and never the user', async () => {
    const { body, warned } = await send(frontend, new OpenAIBackendAdapter(key), request);
    expect(body.response_format.json_schema.schema).toEqual(schema);
    expect(body).not.toHaveProperty('service_tier');
    expect(JSON.stringify(body)).not.toMatch(/user-1|strict":true|parallel/);
    expect([...warned].sort()).toEqual([
      'container',
      'disable_parallel_tool_use',
      'metadata',
      'output_config',
      'service_tier',
      'speed',
      'tools.f.strict',
    ]);
  });

  it.each([
    ['any', { type: 'any' }, [], undefined, undefined],
    ['tool', { type: 'tool', name: 'advisor' }, request.tools, ['f'], undefined],
    ['auto', { type: 'auto' }, request.tools, ['f'], { type: 'auto' }],
  ])(
    'leaves out tools that it does not know, with a warning: %s',
    async (_, tool_choice, others, names, choice) => {
      const { body, warned } = await send(frontend, new AnthropicBackendAdapter(key), {
        model: 'claude-sonnet-4-6',
        max_tokens: 9,
        messages,
        tools: [{ type: 'advisor_20260301', name: 'advisor' }, ...others],
        tool_choice,
      });
      expect(body.tools?.map(({ name }: { name: string }) => name)).toEqual(names);
      expect(body.tool_choice).toEqual(choice);
      expect(warned).toEqual(['tools.advisor']);
    }
  );
});

it.each(['low', undefined])('the `detail` %s of an image', async (detail) => {
  const image_url = { url: 'https://images.test/a.png', ...(detail && { detail }) };
  const request = {
    model: 'm',
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url }] }],
  };
  const own = await send(new OpenAIFrontendAdapter(), new OpenAIBackendAdapter(key), request);
  expect(own.body.messages[0].content[0]).toEqual({ type: 'image_url', image_url });
  expect(own.warned).toEqual([]);
  const other = await send(new OpenAIFrontendAdapter(), new GroqBackendAdapter(key), request);
  expect(other.body.messages[0].content[0].image_url).not.toHaveProperty('detail');
  expect(other.warned).toEqual(detail ? ['image_url.detail'] : []);
});

describe('each backend has a warning for exactly the parameters that it does not send', () => {
  const values = {
    topK: 91,
    seed: 92,
    frequencyPenalty: 0.93,
    presencePenalty: 0.94,
    user: 'user-95',
    stopSequences: ['STOP-97'],
    thinking: { type: 'enabled', budget_tokens: 96 },
  };
  const adapters = Object.entries(backends).filter(
    ([name, Adapter]) =>
      name.endsWith('BackendAdapter') &&
      'fromIR' in ((Adapter as { prototype?: object }).prototype ?? {})
  );
  it.each(adapters)('%s', async (_, Adapter) => {
    let body = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      body ||= String(init?.body ?? '');
      return new Response('{}', { status: 400 });
    });
    const backend = new (Adapter as unknown as new (config: object) => BackendAdapter)({
      apiKey: 'k',
      accountId: 'a',
      resourceName: 'r',
      deploymentId: 'd',
    });
    const { thinking, ...parameters } = values;
    const fromIR = vi.spyOn(
      backend as unknown as { fromIR: (r: IRChatRequest) => object },
      'fromIR'
    );
    await backend
      .execute({
        messages: [{ role: 'user', content: 'Hi' }],
        parameters: { model: 'm', maxTokens: 9, ...parameters, custom: { thinking } },
        metadata: { requestId: 'r', timestamp: 0 },
      } as IRChatRequest)
      .catch(() => {});
    const request = fromIR.mock.calls[0]![0];
    const lost = Object.entries(values)
      .filter(([, value]) => !body.includes(JSON.stringify(value)))
      .map(([name]) => (name === 'thinking' ? 'parameters.custom.thinking' : `parameters.${name}`));
    expect(body).toContain('Hi');
    expect(request.metadata.warnings?.map(({ field }) => field) ?? []).toEqual(lost);
  });
});

it('a cache keeps answers for other settings apart', async () => {
  const { bridge: target, fetch } = bridge(
    new OpenAIFrontendAdapter(),
    new OpenAIBackendAdapter(key)
  );
  target.use(createCachingMiddleware({ unidentified: 'share' }));
  const format = (name: string) => ({
    response_format: { type: 'json_schema', json_schema: { name, schema: { title: name } } },
  });
  for (const extra of [
    {},
    { reasoning_effort: 'low' },
    { reasoning_effort: 'high' },
    { reasoning_effort: 'high', metadata: { trace: '1' }, safety_identifier: 'u' },
    format('a'),
    format('b'),
    format('b'),
  ]) {
    await target.chat({ model: 'm', messages, ...extra } as never);
  }
  expect(fetch).toHaveBeenCalledTimes(5);
});
