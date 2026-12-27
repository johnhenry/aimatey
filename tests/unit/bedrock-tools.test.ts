/**
 * Tools of Bedrock's Converse API (#491).
 * https://docs.aws.amazon.com/bedrock/latest/userguide/tool-use-inference-call.html
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AWSBedrockBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRChatRequest, IRMessage, IRStreamChunk } from '@johnhenry/aimatey-types';

const parameters = { type: 'object' as const, properties: { zone: { type: 'string' as const } } };
const tools = [{ name: 'time', description: 'Tells the time', parameters }];
const spec = { name: 'time', description: 'Tells the time', inputSchema: { json: parameters } };

const request = (overrides: Partial<IRChatRequest> = {}): IRChatRequest => ({
  messages: [{ role: 'user', content: 'What time is it?' }],
  tools,
  metadata: { requestId: 'r', timestamp: 0 },
  ...overrides,
});
const backend = () => new AWSBedrockBackendAdapter({ defaultModel: 'm' });

const toolUse = (toolUseId: string, input: object) => ({
  toolUse: { toolUseId, name: 'time', input },
});
const answer = (content: object[], stopReason = 'tool_use') => ({
  output: { message: { role: 'assistant', content } },
  stopReason,
  usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
});
const usage = { metadata: { usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } } };
const startCall = (contentBlockIndex: number, toolUseId: string) => ({
  contentBlockStart: { contentBlockIndex, start: { toolUse: { toolUseId, name: 'time' } } },
});
const input = (contentBlockIndex: number, text: string) => ({
  contentBlockDelta: { contentBlockIndex, delta: { toolUse: { input: text } } },
});
const text = (value: string) => ({
  contentBlockDelta: { contentBlockIndex: 0, delta: { text: value } },
});
const stop = (stopReason = 'tool_use') => ({ messageStop: { stopReason } });
const lines = (...events: object[]) =>
  new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(''));

const reply = (response: () => Response) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(response()));
const sent = (fetch: ReturnType<typeof reply>) =>
  JSON.parse(String(fetch.mock.lastCall![1]!.body)) as Record<string, any>;

async function stream(...events: object[]): Promise<IRStreamChunk[]> {
  reply(() => lines(...events));
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend().executeStream(request({ stream: true }))) chunks.push(chunk);
  return chunks;
}

afterEach(() => void vi.restoreAllMocks());

describe('the request', () => {
  it('has the tools', () => {
    expect(backend().metadata.capabilities.tools).toBe(true);
    expect(backend().fromIR(request()).toolConfig).toEqual({ tools: [{ toolSpec: spec }] });
    expect(backend().fromIR(request({ tools: [] })).toolConfig).toBeUndefined();
  });

  it('leaves out an empty description, which Bedrock refuses', () => {
    const { toolConfig } = backend().fromIR(
      request({ tools: [{ name: 'time', description: '', parameters }] })
    );
    expect(toolConfig!.tools[0]!.toolSpec).not.toHaveProperty('description');
  });

  it.each([
    ['auto' as const, { auto: {} }],
    ['required' as const, { any: {} }],
    [{ name: 'time' }, { tool: { name: 'time' } }],
  ])('has the choice %j', (toolChoice, expected) => {
    expect(backend().fromIR(request({ toolChoice })).toolConfig!.toolChoice).toEqual(expected);
  });
});

const conversation: IRMessage[] = [
  { role: 'user', content: 'What time is it?' },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: '' },
      { type: 'tool_use', id: 'a', name: 'time', input: { zone: 'UTC' } },
      { type: 'tool_use', id: 'b', name: 'time', input: { zone: 'X' } },
    ],
  },
  { role: 'tool', content: [{ type: 'tool_result', toolUseId: 'a', content: 'noon' }] },
  { role: 'user', content: 'Hurry' },
  {
    role: 'tool',
    content: [{ type: 'tool_result', toolUseId: 'b', content: 'no such zone', isError: true }],
  },
];

describe('the second turn', () => {
  it('has the results of all calls in one message, before the text', () => {
    expect(backend().fromIR(request({ messages: conversation })).messages).toEqual([
      { role: 'user', content: [{ text: 'What time is it?' }] },
      {
        role: 'assistant',
        content: [toolUse('a', { zone: 'UTC' }), toolUse('b', { zone: 'X' })],
      },
      {
        role: 'user',
        content: [
          { toolResult: { toolUseId: 'a', content: [{ text: 'noon' }] } },
          { toolResult: { toolUseId: 'b', content: [{ text: 'no such zone' }], status: 'error' } },
          { text: 'Hurry' },
        ],
      },
    ]);
  });

  it('has no blank text for a result without one', () => {
    const result: IRMessage = {
      role: 'tool',
      content: [{ type: 'tool_result', toolUseId: 'a', content: '' }],
    };
    const { messages } = backend().fromIR(
      request({ messages: [...conversation.slice(0, 2), result] })
    );
    expect(messages.at(-1)!.content).toEqual([{ toolResult: { toolUseId: 'a', content: [] } }]);
  });

  it.each([
    ['no tools', { tools: undefined }],
    ['the choice none', { toolChoice: 'none' as const }],
  ])('writes calls and results as text with %s', (_, overrides) => {
    const sentRequest = backend().fromIR(request({ messages: conversation, ...overrides }));
    expect(sentRequest.toolConfig).toBeUndefined();
    const body = JSON.stringify(sentRequest.messages);
    expect(body).not.toMatch(/toolUse|toolResult|tool_use|tool_result/);
    expect(body).toContain('[Result of time: noon]');
  });
});

describe('names and ids that AWS refuses (#506)', () => {
  const long = 'x'.repeat(70);
  const names = ['time', 'a.b', 'a_b', 'a/b', long, `${long}y`, 'größe', ''];
  const messages: IRMessage[] = [
    {
      role: 'assistant',
      content: names.map((name, i) => ({ type: 'tool_use', id: `call|${i}`, name, input: {} })),
    },
    {
      role: 'tool',
      content: names.map((_, i) => ({
        type: 'tool_result',
        toolUseId: `call|${i}`,
        content: `${i}`,
      })),
    },
  ];
  const all = request({
    tools: names.map((name) => ({ name, description: 'd', parameters })),
    toolChoice: { name: 'a/b' },
    messages,
  });

  it('sends others, the same ones everywhere', () => {
    const { toolConfig, messages: sentMessages } = backend().fromIR(all);
    const sentNames = toolConfig!.tools.map(({ toolSpec }) => toolSpec.name);
    expect(sentNames).toEqual([
      'time',
      'a_b_2',
      'a_b',
      'a_b_3',
      'x'.repeat(64),
      `${'x'.repeat(62)}_2`,
      'gr__e',
      '_',
    ]);
    expect(toolConfig!.toolChoice).toEqual({ tool: { name: 'a_b_3' } });
    const [calls, results] = sentMessages.map(({ content }) => content as any[]);
    expect(calls!.map(({ toolUse: { name } }) => name)).toEqual(sentNames);
    const ids = calls!.map(({ toolUse: { toolUseId } }) => toolUseId);
    expect(ids.slice(0, 2)).toEqual(['call_0', 'call_1']);
    expect(results!.map(({ toolResult: { toolUseId } }) => toolUseId)).toEqual(ids);
  });

  it('keeps ids apart, and the ones that AWS takes', () => {
    const ids = ['a|b', 'a_b', 'a.b:c-1', 'a b'];
    const { messages: sentMessages } = backend().fromIR(
      request({
        messages: [
          {
            role: 'assistant',
            content: ids.map((id) => ({ type: 'tool_use', id, name: 'time', input: {} })),
          },
        ],
      })
    );
    expect(sentMessages[0]!.content.map((block: any) => block.toolUse.toolUseId)).toEqual([
      'a_b_2',
      'a_b',
      'a.b:c-1',
      'a_b_3',
    ]);
  });

  it('gives the names of the client back, streamed too', async () => {
    const call = { toolUse: { toolUseId: 'n', name: 'a_b_2', input: {} } };
    reply(() => Response.json(answer([call])));
    expect((await backend().execute(all)).message.content).toMatchObject([{ name: 'a.b' }]);

    const start = {
      contentBlockStart: {
        contentBlockIndex: 0,
        start: { toolUse: { toolUseId: 'n', name: 'a_b_2' } },
      },
    };
    reply(() => lines(start, stop(), usage));
    const found: unknown[] = [];
    for await (const chunk of backend().executeStream(all)) {
      if (chunk.type === 'tool_use') found.push(chunk.name);
      if (chunk.type === 'done') found.push((chunk.message!.content as any[])[0].name);
    }
    expect(found).toEqual(['a.b', 'a.b']);
  });
});

describe('the warning for calls that are sent as text (#507)', () => {
  const warnings = async (overrides: Partial<IRChatRequest>) => {
    const asked = request({ messages: conversation, ...overrides });
    reply(() => Response.json(answer([{ text: 'Hi' }], 'end_turn')));
    const { metadata } = await backend().execute(asked);
    reply(() => lines(text('Hi'), stop('end_turn'), usage));
    for await (const chunk of backend().executeStream(asked)) {
      if (chunk.type === 'start') {
        expect(chunk.metadata.warnings ?? []).toEqual(metadata.warnings ?? []);
      }
    }
    return metadata.warnings ?? [];
  };

  it.each([
    ['no tools', { tools: undefined }],
    ['the choice none', { toolChoice: 'none' as const }],
  ])('is there with %s', async (_, overrides) => {
    expect(await warnings(overrides)).toMatchObject([
      {
        category: 'tool-unsupported',
        field: 'messages',
        message: expect.stringContaining('offers no tools'),
      },
    ]);
  });

  it.each([
    ['tools', {}],
    ['no calls', { tools: undefined, messages: conversation.slice(0, 1) }],
  ])('is not there with %s', async (_, overrides) => {
    expect(await warnings(overrides)).toEqual([]);
  });
});

describe('the answer', () => {
  it('has the calls', async () => {
    reply(() => Response.json(answer([{ text: 'Let me see.' }, toolUse('a', { zone: 'UTC' })])));
    expect(await backend().execute(request())).toMatchObject({
      finishReason: 'tool_calls',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Let me see.' },
          { type: 'tool_use', id: 'a', name: 'time', input: { zone: 'UTC' } },
        ],
      },
    });
  });

  it('has the calls of a stream', async () => {
    const chunks = await stream(
      { messageStart: { role: 'assistant' } },
      text('Let me see.'),
      { contentBlockStop: { contentBlockIndex: 0 } },
      startCall(1, 'a'),
      input(1, '{"zone":'),
      input(1, '"UTC"}'),
      { contentBlockStop: { contentBlockIndex: 1 } },
      startCall(2, 'b'),
      { contentBlockStop: { contentBlockIndex: 2 } },
      stop(),
      usage
    );
    expect(
      chunks.flatMap((c) => (c.type === 'tool_use' ? [[c.index, c.id, c.name, c.inputDelta]] : []))
    ).toEqual([
      [0, 'a', 'time', ''],
      [0, 'a', 'time', '{"zone":'],
      [0, 'a', 'time', '"UTC"}'],
      [1, 'b', 'time', ''],
    ]);
    expect(chunks.at(-1)).toMatchObject({
      type: 'done',
      finishReason: 'tool_calls',
      usage: { totalTokens: 3 },
      message: {
        content: [
          { type: 'text', text: 'Let me see.' },
          { type: 'tool_use', id: 'a', name: 'time', input: { zone: 'UTC' } },
          { type: 'tool_use', id: 'b', name: 'time', input: {} },
        ],
      },
    });
    expect(chunks.map(({ sequence }) => sequence)).toEqual(chunks.map((_, i) => i));
  });

  it('has no call whose input is cut', async () => {
    const cut = [text('Hi'), startCall(1, 'a'), input(1, '{"zone":')];
    expect((await stream(...cut, stop('max_tokens'), usage)).at(-1)).toMatchObject({
      type: 'done',
      finishReason: 'length',
      message: { content: 'Hi' },
    });
    for (const events of [[...cut, stop(), usage], cut]) {
      expect((await stream(...events)).at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'STREAM_INTERRUPTED' },
      });
    }
  });
});

it('many long ids that start the same stay different, in little time', () => {
  const ids = Array.from({ length: 20_000 }, (_, i) => `${'x'.repeat(64)}${i}`);
  const start = performance.now();
  const { messages } = backend().fromIR({
    messages: [
      {
        role: 'assistant',
        content: ids.map((id) => ({ type: 'tool_use', id, name: 'time', input: {} })),
      },
    ],
    tools,
    metadata: { requestId: 'r', timestamp: 0 },
  });
  expect(performance.now() - start).toBeLessThan(5000);
  const sentIds = messages[0]!.content.map((block: any) => block.toolUse.toolUseId);
  expect(new Set(sentIds).size).toBe(ids.length);
  expect(Math.max(...sentIds.map((id: string) => id.length))).toBe(64);
});

describe.each([
  ['a backend', () => backend()],
  ['the Router', () => new Router({ fallbackStrategy: 'none' }).register('bedrock', backend())],
])('a tool loop through %s', (_, create) => {
  it('works for an OpenAI client', async () => {
    const bridge = new Bridge(new OpenAIFrontendAdapter(), create());
    const messages: any[] = [{ role: 'user', content: 'What time is it?' }];
    const ask = () =>
      bridge.chat({
        model: 'm',
        messages,
        tools: [{ type: 'function', function: { ...tools[0]!, parameters: parameters as never } }],
      });

    reply(() => Response.json(answer([toolUse('a', { zone: 'UTC' })])));
    const { choices } = await ask();
    expect(choices[0]!.finish_reason).toBe('tool_calls');
    messages.push(choices[0]!.message, { role: 'tool', tool_call_id: 'a', content: 'noon' });

    const fetch = reply(() => Response.json(answer([{ text: 'It is noon' }], 'end_turn')));
    await ask();
    expect(sent(fetch).messages.slice(1)).toEqual([
      { role: 'assistant', content: [toolUse('a', { zone: 'UTC' })] },
      { role: 'user', content: [{ toolResult: { toolUseId: 'a', content: [{ text: 'noon' }] } }] },
    ]);
  });

  it('streams a call to an Anthropic client', async () => {
    const bridge = new Bridge(new AnthropicFrontendAdapter(), create());
    reply(() => lines(startCall(0, 'a'), input(0, '{"zone":"UTC"}'), stop(), usage));
    const events: any[] = [];
    for await (const event of bridge.chatStream({
      model: 'm',
      max_tokens: 9,
      stream: true,
      messages: [{ role: 'user', content: 'What time is it?' }],
      tools: [{ name: 'time', input_schema: parameters as never }],
    })) {
      events.push(event);
    }
    expect(events.find((e) => e.type === 'content_block_start').content_block).toMatchObject({
      type: 'tool_use',
      id: 'a',
      name: 'time',
    });
    expect(events.map((e) => e.delta?.partial_json ?? '').join('')).toBe('{"zone":"UTC"}');
    expect(events.find((e) => e.type === 'message_delta').delta.stop_reason).toBe('tool_use');
  });
});
