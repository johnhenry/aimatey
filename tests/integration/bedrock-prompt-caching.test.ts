/**
 * The marks of an Anthropic client for prompt caching, as `cachePoint` for Bedrock (#523).
 * https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AWSBedrockBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, type AnthropicRequest } from '@johnhenry/aimatey-frontend';
import type { IRUsage, IRWarning } from '@johnhenry/aimatey-types';

const CLAUDE = 'global.anthropic.claude-sonnet-5-v1:0';
const NOVA = 'us.amazon.nova-pro-v1:0';
const mark = { cache_control: { type: 'ephemeral' as const } };
const hour = { cache_control: { type: 'ephemeral' as const, ttl: '1h' as const } };
const point = { cachePoint: { type: 'default' } };
const hourPoint = { cachePoint: { type: 'default', ttl: '1h' } };
const text = (value: string, marked = {}) => ({ type: 'text' as const, text: value, ...marked });
const tool = (name: string, marked = {}) => ({
  name,
  description: 'd',
  input_schema: { type: 'object', properties: {} },
  ...marked,
});
const spec = (name: string) => ({
  toolSpec: {
    name,
    description: 'd',
    inputSchema: { json: { type: 'object', properties: {} } },
  },
});
const usage = {
  inputTokens: 5,
  outputTokens: 2,
  totalTokens: 1007,
  cacheReadInputTokens: 900,
  cacheWriteInputTokens: 100,
  cacheDetails: [{ inputTokens: 100, ttl: '1h' }],
};

afterEach(() => void vi.restoreAllMocks());

const reply = (answer: object = usage) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
    String(url).endsWith('-stream')
      ? new Response(
          [
            { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'Hi' } } },
            { messageStop: { stopReason: 'end_turn' } },
            { metadata: { usage: answer } },
          ]
            .map((event) => `${JSON.stringify(event)}\n`)
            .join('')
        )
      : Response.json({
          output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
          stopReason: 'end_turn',
          usage: answer,
        })
  );

async function send(fields: Partial<AnthropicRequest>, model = CLAUDE) {
  const fetch = reply();
  const bridge = new Bridge(new AnthropicFrontendAdapter(), new AWSBedrockBackendAdapter({}));
  let warnings: readonly IRWarning[] = [];
  let irUsage: IRUsage | undefined;
  bridge.use(async (_, next) => {
    const response = await next();
    warnings = response.metadata.warnings ?? [];
    irUsage = response.usage;
    return response;
  });
  const response = await bridge.chat({
    model,
    max_tokens: 9,
    messages: [{ role: 'user', content: 'Hi' }],
    ...fields,
  });
  const body = JSON.parse(fetch.mock.lastCall![1]!.body as string);
  return { body, response, warnings, irUsage };
}

describe('the marks', () => {
  it('become points after the tools, the texts of `system` and the blocks', async () => {
    const { body, warnings } = await send({
      tools: [tool('a', hour), tool('b')],
      system: [text('Rules', hour), text('More')],
      messages: [
        { role: 'user', content: [text('A long text', mark), text('Question')] },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't', name: 'a', input: {}, ...mark }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't', content: [text('Found', mark)] }],
        },
      ],
    });
    expect(body.toolConfig.tools).toEqual([spec('a'), hourPoint, spec('b')]);
    expect(body.system).toEqual([{ text: 'Rules' }, hourPoint, { text: 'More' }]);
    expect(body.messages.map(({ content }: any) => content)).toEqual([
      [{ text: 'A long text' }, point, { text: 'Question' }],
      [{ toolUse: { toolUseId: 't', name: 'a', input: {} } }, point],
      [{ toolResult: { toolUseId: 't', content: [{ text: 'Found' }] } }, point],
    ]);
    expect(warnings).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('cache_control');
  });

  it('stay with their blocks when results go first, with a warning', async () => {
    const { body, warnings } = await send({
      tools: [tool('a')],
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'a', input: {} }] },
        {
          role: 'user',
          content: [
            text('Before', mark),
            { type: 'tool_result', tool_use_id: 't', content: 'Found' },
          ],
        },
      ],
    });
    expect(body.messages[1].content).toEqual([
      { toolResult: { toolUseId: 't', content: [{ text: 'Found' }] } },
      { text: 'Before' },
      point,
    ]);
    expect(warnings).toMatchObject([
      { field: 'cache_control', message: expect.stringContaining('another place') },
    ]);
  });

  it('without any, nothing is new', async () => {
    const { body } = await send({ system: [text('One'), text('Two')], tools: [tool('a')] });
    expect(body.system).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/cachePoint|additionalModelRequestFields/);
  });

  it('of the whole request goes to Claude itself', async () => {
    const { body, warnings } = await send(mark);
    expect(body.additionalModelRequestFields).toEqual(mark);
    expect(warnings).toEqual([]);
    const old = await send(mark, 'anthropic.claude-opus-4-5-20251101-v1:0');
    expect(old.body).not.toHaveProperty('additionalModelRequestFields');
    expect(old.warnings).toMatchObject([{ field: 'cache_control' }]);
  });
});

describe('a model that takes fewer of them', () => {
  const all: Partial<AnthropicRequest> = {
    tools: [tool('a', mark)],
    system: [text('Rules', hour)],
    messages: [{ role: 'user', content: [text('Hi', mark)] }],
  };

  it('Nova: none for tools, and no hour', async () => {
    const { body, warnings } = await send(all, NOVA);
    expect(body.toolConfig.tools).toEqual([spec('a')]);
    expect(body.system).toEqual([{ text: 'Rules' }, point]);
    expect(body.messages[0].content).toEqual([{ text: 'Hi' }, point]);
    expect(warnings).toMatchObject([
      { category: 'parameter-unsupported', message: expect.stringMatching(/^1 cache_control/) },
      { category: 'parameter-normalized', message: expect.stringContaining('5 minutes') },
    ]);
  });

  it('Claude 4.1: no hour', async () => {
    const { body, warnings } = await send(all, 'us.anthropic.claude-opus-4-1-20250805-v1:0');
    expect(body.toolConfig.tools).toEqual([spec('a'), point]);
    expect(body.system).toEqual([{ text: 'Rules' }, point]);
    expect(warnings).toMatchObject([{ category: 'parameter-normalized' }]);
  });

  it.each(['meta.llama4-maverick-17b-instruct-v1:0', 'anthropic.claude-3-haiku-20240307-v1:0'])(
    '%s: none',
    async (model) => {
      const { body, warnings } = await send(all, model);
      expect(JSON.stringify(body)).not.toContain('cachePoint');
      expect(body.system).toEqual([{ text: 'Rules' }]);
      expect(warnings).toMatchObject([{ message: expect.stringMatching(/^3 cache_control/) }]);
    }
  );
});

describe('the usage', () => {
  const expected = {
    promptTokens: 1005,
    completionTokens: 2,
    totalTokens: 1007,
    details: {
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 100,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 },
    },
  };

  it('has all input, and the client gets the parts', async () => {
    const { irUsage, response } = await send({});
    expect(irUsage).toEqual(expected);
    expect(response.usage).toMatchObject({
      input_tokens: 5,
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 100,
      output_tokens: 2,
    });
  });

  it('is the same in a stream, which has the warnings too', async () => {
    reply();
    const ir = await new AnthropicFrontendAdapter().toIR({
      model: NOVA,
      max_tokens: 9,
      tools: [tool('a', mark)],
      messages: [{ role: 'user', content: 'Hi' }],
    });
    const chunks = [];
    for await (const chunk of new AWSBedrockBackendAdapter({}).executeStream(ir)) {
      chunks.push(chunk);
    }
    expect(chunks[0]).toMatchObject({ metadata: { warnings: [{ field: 'cache_control' }] } });
    expect(chunks.at(-1)).toMatchObject({ type: 'done', usage: expected });
  });

  it('without a cache is as before', async () => {
    reply({ inputTokens: 1, outputTokens: 2, totalTokens: 3 });
    const { usage: plain } = await new AWSBedrockBackendAdapter({}).execute({
      messages: [{ role: 'user', content: 'Hi' }],
      metadata: { requestId: 'r', timestamp: 0 },
    });
    expect(plain).toEqual({ promptTokens: 1, completionTokens: 2, totalTokens: 3 });
  });
});
