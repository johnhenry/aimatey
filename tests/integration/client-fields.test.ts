/** What becomes of the fields of a client that the IR has no place for (#532). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  GroqBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { createCachingMiddleware } from '@johnhenry/aimatey-middleware';
import type { BackendAdapter, FrontendAdapter, IRWarning } from '@johnhenry/aimatey-types';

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
    body: JSON.parse(fetch.mock.calls[0]![1]!.body as string),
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
  };

  it('reaches Anthropic, with a warning for the rest', async () => {
    const { body, warned } = await send(frontend, new AnthropicBackendAdapter(key), request);
    const { messages: _, container: __, ...rest } = request;
    expect(body).toMatchObject(rest);
    expect(body).not.toHaveProperty('container');
    expect(warned).toEqual(['container']);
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
      'output_config',
      'service_tier',
      'tools.f.strict',
    ]);
  });

  it.each([
    ['any', { type: 'any' }, [], undefined, undefined],
    ['tool', { type: 'tool', name: 'web_search' }, request.tools, ['f'], undefined],
    ['auto', { type: 'auto' }, request.tools, ['f'], { type: 'auto' }],
  ])(
    'leaves out tools that Anthropic runs, with a warning: %s',
    async (_, tool_choice, others, names, choice) => {
      const { body, warned } = await send(frontend, new AnthropicBackendAdapter(key), {
        model: 'claude-sonnet-4-6',
        max_tokens: 9,
        messages,
        tools: [{ type: 'web_search_20250305', name: 'web_search' }, ...others],
        tool_choice,
      });
      expect(body.tools?.map(({ name }: { name: string }) => name)).toEqual(names);
      expect(body.tool_choice).toEqual(choice);
      expect(warned).toEqual(['tools.web_search']);
    }
  );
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
    format('a'),
    format('b'),
    format('b'),
  ]) {
    await target.chat({ model: 'm', messages, ...extra } as never);
  }
  expect(fetch).toHaveBeenCalledTimes(5);
});
