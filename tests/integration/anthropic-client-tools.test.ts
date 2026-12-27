/**
 * Tools that Anthropic defines and the client runs, such as bash (#554). Nothing is run here:
 * the server is a fake, and so are the results.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  type AnthropicRequest,
  type AnthropicStreamEvent,
} from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, IRWarning } from '@johnhenry/aimatey-types';
import { createChat } from '@johnhenry/aimatey-wrapper';

const key = { apiKey: 'k' };
const foreign = { ...key, baseURL: 'https://other.test/v1' };
const custom = (name: string) => ({
  name,
  description: 'd',
  input_schema: { type: 'object', properties: {} },
});
const bash = { type: 'bash_20250124', name: 'bash', cache_control: { type: 'ephemeral' as const } };
const computer = {
  type: 'computer_toolset_20260801',
  configs: { zoom: { enabled: false } },
};
const request: AnthropicRequest = {
  model: 'claude-sonnet-4-6',
  max_tokens: 9,
  messages: [{ role: 'user', content: 'Hi' }],
};
const calls = [
  { type: 'text', text: 'Let me look.' },
  { type: 'tool_use', id: 't1', name: 'screenshot', input: {}, toolset_name: 'computer' },
  { type: 'tool_use', id: 't2', name: 'bash', input: { command: 'ls' } },
];
const answer = {
  id: 'm',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-4-6',
  content: calls,
  stop_reason: 'tool_use',
  usage: { input_tokens: 1, output_tokens: 1 },
};
const events: AnthropicStreamEvent[] = [
  { type: 'message_start', message: { ...answer, content: [] } as never },
  ...calls.flatMap((block, index): AnthropicStreamEvent[] => [
    {
      type: 'content_block_start',
      index,
      content_block: (block.type === 'text'
        ? { ...block, text: '' }
        : { ...block, input: {} }) as never,
    },
    {
      type: 'content_block_delta',
      index,
      delta: (block.type === 'text'
        ? { type: 'text_delta', text: block.text }
        : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }) as never,
    },
    { type: 'content_block_stop', index },
  ]),
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } },
  { type: 'message_stop' },
];
afterEach(() => vi.restoreAllMocks());

function serve(value: object = answer) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(value));
}
const sentTo = (fetch: ReturnType<typeof serve>) =>
  JSON.parse(fetch.mock.lastCall![1]!.body as string);

/** The body for the provider, the answer for the client, and what the warnings are for. */
async function send(fields: Partial<AnthropicRequest>, backend: BackendAdapter, value?: object) {
  const fetch = serve(value);
  const bridge = new Bridge(new AnthropicFrontendAdapter(), backend);
  let warnings: readonly IRWarning[] = [];
  bridge.use(async (_, next) => {
    const response = await next();
    warnings = response.metadata.warnings ?? [];
    return response;
  });
  const response = await bridge.chat({ ...request, ...fields });
  return { body: sentTo(fetch), response, warned: warnings.map(({ field }) => field) };
}

describe('the Anthropic backend', () => {
  it.each([
    bash,
    { type: 'bash_20990101', name: 'bash' },
    { type: 'text_editor_20250728', name: 'str_replace_based_edit_tool', max_characters: 9 },
    { type: 'memory_20250818', name: 'memory' },
    { type: 'computer_20251124', name: 'computer', display_width_px: 9, display_height_px: 9 },
    computer,
    { type: 'browser_toolset_20260801' },
  ])('sends $type as it is', async (tool) => {
    const { body, warned } = await send({ tools: [tool] }, new AnthropicBackendAdapter(key));
    expect(body.tools).toEqual([tool]);
    expect(warned).toEqual([]);
  });

  it('keeps the order, and leaves out what Anthropic runs', async () => {
    const search = { type: 'web_search_20250305', name: 'web_search' };
    const tools = [search, bash, custom('a'), computer, custom('b')];
    const { body, warned } = await send({ tools }, new AnthropicBackendAdapter(key));
    expect(body.tools).toEqual([bash, custom('a'), computer, custom('b')]);
    expect(warned).toEqual(['tools.web_search']);
  });

  it.each([
    [{ type: 'tool' as const, name: 'bash' }, [bash, custom('a')]],
    [{ type: 'any' as const, disable_parallel_tool_use: true }, [bash]],
    [{ type: 'tool' as const, name: 'a' }, [bash, custom('a')]],
  ])('the choice %j', async (tool_choice, tools) => {
    const { body } = await send({ tools, tool_choice }, new AnthropicBackendAdapter(key));
    expect(body.tool_choice).toEqual(tool_choice);
  });

  it.each([
    ['web_search', [bash]],
    ['web_search', [bash, custom('a')]],
    ['screenshot', [computer]],
  ])('no choice of a tool that is not sent: %s', async (name, rest) => {
    const search = { type: 'web_search_20250305', name: 'web_search' };
    const { body } = await send(
      { tools: [search, ...rest], tool_choice: { type: 'tool', name } },
      new AnthropicBackendAdapter(key)
    );
    expect(body.tools).toEqual(rest);
    expect(body).not.toHaveProperty('tool_choice');
  });

  // The example of the docs
  it('middleware can remove them', async () => {
    const fetch = serve();
    const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
    bridge.use((context, next) => {
      const { parameters } = context.request;
      const { tools: _, ...anthropic } = (parameters?.custom?.anthropic ?? {}) as {
        tools?: unknown;
      };
      context.request = {
        ...context.request,
        tools: undefined,
        toolChoice: undefined,
        parameters: { ...parameters, custom: { ...parameters?.custom, anthropic } },
      };
      return next();
    });
    for (const tool_choice of [{ type: 'any' }, { type: 'tool', name: 'bash' }] as const) {
      await bridge.chat({
        ...request,
        tools: [bash, custom('a'), computer],
        tool_choice,
        inference_geo: 'eu',
      });
      expect(sentTo(fetch)).toMatchObject({ inference_geo: 'eu' });
      expect(sentTo(fetch)).not.toHaveProperty('tools');
      expect(sentTo(fetch)).not.toHaveProperty('tool_choice');
    }
  });

  it('gives the calls to the client, and takes the results', async () => {
    const backend = new AnthropicBackendAdapter(key);
    const { response } = await send({ tools: [computer, bash] }, backend);
    expect(response.content).toEqual(calls);
    const image = { type: 'base64' as const, media_type: 'image/png', data: 'AAAA' };
    const results = [
      {
        type: 'tool_result' as const,
        tool_use_id: 't1',
        content: [{ type: 'image' as const, source: image }],
        toolset_name: 'computer',
      },
      { type: 'tool_result' as const, tool_use_id: 't2', content: 'a.txt' },
    ];
    const messages: AnthropicRequest['messages'] = [
      ...request.messages,
      { role: 'assistant', content: response.content },
      { role: 'user', content: results },
    ];
    const { body } = await send({ tools: [computer, bash], messages }, backend);
    expect(body.messages.slice(1)).toEqual([
      { role: 'assistant', content: calls },
      { role: 'user', content: results },
    ]);
  });

  it('gives the calls to the client in a stream', async () => {
    const text = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response(text, { headers: { 'content-type': 'text/event-stream' } })
      );
    const backend = new AnthropicBackendAdapter(key);
    const bridge = new Bridge(new AnthropicFrontendAdapter(), backend);
    const starts: unknown[] = [];
    for await (const event of bridge.chatStream({
      ...request,
      tools: [computer, bash],
      stream: true,
    })) {
      if (event.type === 'content_block_start') starts.push(event.content_block);
    }
    expect(starts).toEqual([
      { type: 'text', text: '' },
      { ...calls[1], input: {} },
      { ...calls[2], input: {} },
    ]);
    expect(sentTo(fetch).tools).toEqual([computer, bash]);

    for await (const chunk of backend.executeStream({
      messages: [{ role: 'user', content: 'Hi' }],
      metadata: { requestId: 'r', timestamp: 0 },
    })) {
      if (chunk.type === 'done') {
        expect(chunk.message!.content).toMatchObject([
          { type: 'text' },
          { name: 'screenshot', providerMetadata: { anthropic: { toolset_name: 'computer' } } },
          { name: 'bash' },
        ]);
      }
    }
  });
});

describe('a loop of ours names the toolset in its results (#564)', () => {
  const final = { ...answer, content: [{ type: 'text', text: 'Done' }], stop_reason: 'end_turn' };
  const results = [
    { type: 'tool_result', tool_use_id: 't1', content: 'a cat', toolset_name: 'computer' },
    { type: 'tool_result', tool_use_id: 't2', content: 'failed', is_error: true },
  ];
  const serveCalls = () => serve(final).mockResolvedValueOnce(Response.json(answer));

  it('runTools()', async () => {
    const fetch = serveCalls();
    const tool = { description: 'd', parameters: { type: 'object' as const, properties: {} } };
    const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
    const run = await bridge.runTools({
      prompt: 'Look',
      tools: {
        screenshot: { ...tool, execute: () => 'a cat' },
        bash: {
          ...tool,
          execute: () => {
            throw new Error('failed');
          },
        },
      },
    });
    expect(run.text).toBe('Done');
    expect(sentTo(fetch).messages.at(-1).content).toEqual(results);
  });

  it('Chat', async () => {
    const fetch = serveCalls();
    const chat = createChat({
      backend: new AnthropicBackendAdapter(key),
      autoExecuteTools: true,
      onToolCall: async (name) =>
        name === 'bash' ? { content: 'failed', isError: true } : 'a cat',
    });
    expect((await chat.send('Look')).content).toBe('Done');
    expect(sentTo(fetch).messages.at(-1).content).toEqual(results);
  });
});

const openAIAnswer = {
  id: 'c',
  model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
};
const messages: AnthropicRequest['messages'] = [
  ...request.messages,
  { role: 'assistant', content: calls as never },
  {
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 't1', content: 'OK', toolset_name: 'computer' },
      { type: 'tool_result', tool_use_id: 't2', content: 'a.txt' },
    ],
  },
];

it.each([
  ['Anthropic format elsewhere', new AnthropicBackendAdapter(foreign), answer],
  ['OpenAI', new OpenAIBackendAdapter(key), openAIAnswer],
  ['Mistral', new MistralBackendAdapter(key), openAIAnswer],
  [
    'Gemini',
    new GeminiBackendAdapter(key),
    { candidates: [{ content: { parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }] },
  ],
  [
    'Bedrock',
    new AWSBedrockBackendAdapter({ ...key, region: 'us-east-1' }),
    {
      output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
      stopReason: 'end_turn',
    },
  ],
])('%s gets no such tool, and there is a warning', async (_, backend, value) => {
  const tools = [bash, custom('a'), computer];
  const tool_choice = { type: 'tool' as const, name: 'bash' };
  const { body, warned } = await send({ tools, tool_choice, messages }, backend, value);
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/bash_2|computer_toolset|toolset_name|tool_?choice/i);
  expect(text).toContain('"a"');
  expect(warned).toEqual(expect.arrayContaining(['tools.bash', 'tools.computer_toolset_20260801']));
});

it('another server gets them with `clientFields`', async () => {
  const backend = new AnthropicBackendAdapter({ ...foreign, clientFields: true });
  const { body, warned } = await send({ tools: [computer], messages }, backend);
  expect(body.tools).toEqual([computer]);
  expect(body.messages[1].content[1].toolset_name).toBe('computer');
  expect(warned).toEqual([]);
});

it('after a fallback the other provider gets none of it', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async () => new Response('{}', { status: 500 }))
    .mockImplementation(async () => Response.json(openAIAnswer));
  const router = new Router({
    routingStrategy: 'priority' as never,
    fallbackStrategy: 'sequential',
  });
  router.register('first', new AnthropicBackendAdapter(key));
  router.register('second', new OpenAIBackendAdapter(key));
  router.setFallbackChain(['first', 'second']);
  await new Bridge(new AnthropicFrontendAdapter(), router).chat({
    ...request,
    tools: [bash, custom('a')],
  });
  expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string).tools).toHaveLength(2);
  expect(sentTo(fetch).tools).toHaveLength(1);
});
