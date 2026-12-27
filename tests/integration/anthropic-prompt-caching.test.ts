/** The `cache_control` marks and the cache usage of the Anthropic API (#497). */

import { afterEach, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter, OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, type AnthropicRequest } from '@johnhenry/aimatey-frontend';
import { calculateCost } from '@johnhenry/aimatey-middleware';
import type { IRChatRequest, IRMessage } from '@johnhenry/aimatey-types';

const mark = { type: 'ephemeral' };
const hour = { type: 'ephemeral', ttl: '1h' };
const usage = {
  input_tokens: 10,
  cache_read_input_tokens: 100,
  cache_creation_input_tokens: 50,
  cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 30 },
};
const backend = new AnthropicBackendAdapter({ apiKey: 'k' });

afterEach(() => vi.unstubAllGlobals());

function answer(body: object | string): () => any {
  let sent: any;
  vi.stubGlobal('fetch', async (_: unknown, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return typeof body === 'string'
      ? new Response(body, { headers: { 'content-type': 'text/event-stream' } })
      : Response.json(body);
  });
  return () => sent;
}
const message = {
  id: 'msg',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-6',
  content: [{ type: 'text', text: 'Hi' }],
  stop_reason: 'end_turn',
  usage: { ...usage, output_tokens: 5 },
};
const ir = (messages: IRMessage[], more: Partial<IRChatRequest> = {}): IRChatRequest => ({
  messages,
  metadata: { requestId: 'r', timestamp: 0 },
  ...more,
});
const marked = (text: string) => ({
  type: 'text' as const,
  text,
  providerMetadata: { anthropic: { cache_control: mark } },
});

const request: AnthropicRequest = {
  model: 'claude-sonnet-5-6',
  max_tokens: 9,
  cache_control: mark,
  system: [
    { type: 'text', text: 'Rules' },
    { type: 'text', text: 'Book', cache_control: hour },
  ],
  tools: [{ name: 'f', description: 'd', input_schema: { type: 'object' }, cache_control: mark }],
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'a', cache_control: mark },
        { type: 'image', source: { type: 'url', url: 'https://a.test/b' }, cache_control: mark },
        {
          type: 'document',
          source: { type: 'url', url: 'https://a.test/c' },
          context: 'x',
          cache_control: mark,
        },
        // Without a type in the IR
        {
          type: 'document',
          source: { type: 'text', media_type: 'text/plain', data: 'D' },
          cache_control: mark,
        } as never,
      ],
    },
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 't', name: 'f', input: {}, cache_control: mark }],
    },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 't',
          content: [{ type: 'text', text: 'r', cache_control: mark }],
          cache_control: hour,
        },
      ],
    },
  ],
};

it('all marks of a client reach the API in their places', async () => {
  const sent = answer(message);
  const bridge = new Bridge(new AnthropicFrontendAdapter(), backend);
  const response = await bridge.chat(request);
  expect(sent()).toMatchObject(request);
  expect(response.usage).toEqual({ ...usage, output_tokens: 5 });
});

it('another provider gets the text, and no marks', async () => {
  const sent = answer({ choices: [{ message: { content: 'Hi' }, finish_reason: 'stop' }] });
  const bridge = new Bridge(
    new AnthropicFrontendAdapter(),
    new OpenAIBackendAdapter({ apiKey: 'k' })
  );
  await bridge.chat(request);
  expect(JSON.stringify(sent())).not.toContain('cache_control');
  expect(JSON.stringify(sent())).toContain('Book');
});

it('promptTokens is all input', async () => {
  answer(message);
  const { usage: counted, metadata } = await backend.execute(ir([{ role: 'user', content: 'a' }]));
  const { input_tokens, ...details } = usage;
  expect(input_tokens).toBe(10);
  expect(counted).toEqual({
    promptTokens: 160,
    completionTokens: 5,
    totalTokens: 165,
    details,
  });
  expect(metadata.warnings).toBeUndefined();
});

it('also in a stream', async () => {
  const events = [
    { type: 'message_start', message: { ...message, usage: { ...usage, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ];
  answer(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  const bridge = new Bridge(new AnthropicFrontendAdapter(), backend);
  const seen: any[] = [];
  for await (const event of bridge.chatStream({ ...request, stream: true })) {
    seen.push(event);
  }
  expect(seen.find(({ type }) => type === 'message_delta').usage).toEqual({
    ...usage,
    output_tokens: 5,
  });
});

it('an answer without cache numbers has no details', () => {
  const { usage: counted } = backend.toIR(
    { ...message, usage: { input_tokens: 3, output_tokens: 4 } } as never,
    ir([]),
    0
  );
  expect(counted).toEqual({ promptTokens: 3, completionTokens: 4, totalTokens: 7 });
});

it('warns when a mark moves behind the results of tools, or is left out', async () => {
  const warningsOf = async (messages: IRMessage[]) => {
    answer(message);
    const { metadata } = await backend.execute(ir(messages));
    return (metadata.warnings ?? []).map(({ message: text }) => text);
  };
  const result = { type: 'tool_result' as const, toolUseId: 't', content: 'r' };
  const start: IRMessage[] = [
    { role: 'user', content: 'q' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'f', input: {} }] },
  ];
  expect(await warningsOf([...start, { role: 'user', content: [marked('a'), result] }])).toEqual([
    expect.stringContaining('1 cache_control mark(s) are now at another place'),
  ]);
  expect(await warningsOf([...start, { role: 'user', content: [result, marked('a')] }])).toEqual(
    []
  );
  // A mark inside the result goes with it
  const inside = { ...result, content: [marked('r')] };
  const text = { type: 'text' as const, text: 'a' };
  expect(await warningsOf([...start, { role: 'user', content: [text, inside] }])).toEqual([
    expect.stringContaining('1 cache_control mark(s) are now at another place'),
  ]);
  expect(await warningsOf([...start, { role: 'user', content: [inside, text] }])).toEqual([]);
  // The API refuses an empty text
  expect(await warningsOf([{ role: 'system', content: [marked('')] }, ...start])).toEqual([
    expect.stringContaining('1 cache_control mark(s) were not sent'),
  ]);
});

it('sends all system messages', () => {
  const user: IRMessage = { role: 'user', content: 'q' };
  const system = (content: IRMessage['content']): IRMessage => ({ role: 'system', content });
  const of = (...messages: IRMessage[]) => backend.fromIR(ir(messages)).system;
  expect(of(user)).toBeUndefined();
  expect(of(system('a'), user)).toBe('a');
  expect(of(system('a'), user, system('b'))).toBe('a\n\nb');
  expect(of(system('a'), system([marked('b')]), user)).toEqual([
    { type: 'text', text: 'a' },
    { type: 'text', text: 'b', cache_control: mark },
  ]);
});

it('thinking stays when only a mark moved', async () => {
  const thinking = { type: 'thinking', thinking: 'So', signature: 's' };
  const model = { parameters: { model: 'claude-opus-5-6' } };
  const sent = answer({ ...message, content: [thinking, ...message.content] });
  const first = await backend.execute(ir([{ role: 'user', content: [marked('q')] }], model));
  const next = await backend.execute(
    ir(
      [
        { role: 'user', content: [{ type: 'text', text: 'q' }] },
        first.message,
        { role: 'user', content: [marked('more')] },
      ],
      model
    )
  );
  expect(sent().messages[1].content[0]).toEqual(thinking);
  expect(next.metadata.warnings).toBeUndefined();
});

it.each([
  ['the same', { cache_control: 'a' }, true],
  ['another', { cache_control: 'b' }, false],
])('a field of a tool that is named cache_control is data: %s', async (_, input, stays) => {
  const thinking = { type: 'thinking', thinking: 'So', signature: 's' };
  const model = { parameters: { model: 'claude-opus-5-6' } };
  const history = (call: object): IRMessage[] => [
    { role: 'user', content: 'q' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'f', input: { ...call } }] },
    { role: 'user', content: [{ type: 'tool_result', toolUseId: 't', content: 'r' }] },
  ];
  const sent = answer({ ...message, content: [thinking, ...message.content] });
  const first = await backend.execute(ir(history({ cache_control: 'a' }), model));
  await backend.execute(
    ir([...history(input), first.message, { role: 'user', content: 'more' }], model)
  );
  expect(JSON.stringify(sent().messages).includes('"thinking"')).toBe(stays);
});

it('the cost reads the cache', () => {
  const { input_tokens: _, ...details } = usage;
  const tokens = { promptTokens: 160, completionTokens: 0, totalTokens: 160, details };
  const cost = (pricing: object, counted: object = tokens) =>
    calculateCost(counted as never, 'anthropic-backend', 'm', {
      models: [{ model: 'm', pricing: { inputCostPer1M: 1e6, outputCostPer1M: 0, ...pricing } }],
    }).inputCost;
  expect(cost({})).toBeCloseTo(10 + 100 + 20 * 1.25 + 30 * 2);
  expect(cost({ cachedInputCostPer1M: 1e5 })).toBeCloseTo(10 + 10 + 25 + 60);
  expect(cost({ cachedInputCostPer1M: 0, cacheWriteCostPer1M: 1e6 })).toBeCloseTo(60);
  expect(cost({}, { ...tokens, details: undefined })).toBeCloseTo(160);
});
