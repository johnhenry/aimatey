/**
 * The thinking of Claude in a tool loop on Bedrock (#498). It has to go back as it came.
 *
 * @see https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ReasoningContentBlock.html
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter, AWSBedrockBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  GenericFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import type { IRChatRequest, IRMessage, IRStreamChunk } from '@johnhenry/aimatey-types';

const CLAUDE = 'global.anthropic.claude-sonnet-5-6-v1:0';
const thought = (text: string, signature?: string) => ({
  reasoningContent: { reasoningText: { text, ...(signature && { signature }) } },
});
const redacted = { reasoningContent: { redactedContent: 'RU5DUllQVEVE' } };
const text = (value: string) => ({ text: value });
const call = (toolUseId: string) => ({
  toolUse: { toolUseId, name: 'time', input: { zone: toolUseId } },
});

/** What Bedrock answers. Each must come back unchanged. */
const answers: Array<[string, any[]]> = [
  ['before a call', [thought('Which zone?', 'SIG1'), call('a')]],
  ['without text, as with display omitted', [thought('', 'SIG1'), text('Let me see.'), call('a')]],
  ['alone, as when the token limit cut the answer', [thought('Hm', 'SIG1')]],
  ['before a plain text', [thought('Hm', 'SIG1'), text('Noon')]],
  ['redacted', [thought('Hm', 'SIG1'), redacted, call('a')]],
  [
    'between other blocks',
    [
      thought('One', 'SIG1'),
      text('First,'),
      thought('Two', 'SIG2'),
      text(' then.'),
      redacted,
      call('a'),
      call('b'),
    ],
  ],
];

/** The same blocks as the API of Anthropic has them. */
const asAnthropic = (block: any) =>
  block.toolUse
    ? {
        type: 'tool_use',
        id: block.toolUse.toolUseId,
        name: block.toolUse.name,
        input: block.toolUse.input,
      }
    : block.reasoningContent?.reasoningText
      ? {
          type: 'thinking',
          thinking: block.reasoningContent.reasoningText.text,
          signature: block.reasoningContent.reasoningText.signature,
        }
      : block.reasoningContent
        ? { type: 'redacted_thinking', data: block.reasoningContent.redactedContent }
        : { type: 'text', text: block.text };

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
const events = (content: any[]) => [
  { messageStart: { role: 'assistant' } },
  ...content.flatMap((block, contentBlockIndex) => {
    const delta = (value: object) => ({ contentBlockDelta: { contentBlockIndex, delta: value } });
    const reasoning = (reasoningContent: object) => delta({ reasoningContent });
    const stop = { contentBlockStop: { contentBlockIndex } };
    if (block.toolUse) {
      const { input, ...toolUse } = block.toolUse;
      return [
        { contentBlockStart: { contentBlockIndex, start: { toolUse } } },
        delta({ toolUse: { input: JSON.stringify(input) } }),
        stop,
      ];
    }
    if (block.text !== undefined) {
      return [delta({ text: block.text }), stop];
    }
    const { reasoningText, redactedContent } = block.reasoningContent;
    return redactedContent
      ? [reasoning({ redactedContent }), stop]
      : [
          ...(reasoningText.text.match(/./g) ?? ['']).map((part: string) =>
            reasoning({ text: part })
          ),
          ...(reasoningText.signature ? [reasoning({ signature: reasoningText.signature })] : []),
          stop,
        ];
  }),
  { messageStop: { stopReason: 'tool_use' } },
  { metadata: { usage } },
];

const bedrock = (content: any[]) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
    String(url).endsWith('-stream')
      ? new Response(
          events(content)
            .map((event) => `${JSON.stringify(event)}\n`)
            .join('')
        )
      : Response.json({
          output: { message: { role: 'assistant', content } },
          stopReason: 'tool_use',
          usage,
        })
  );
const sent = (fetch: ReturnType<typeof bedrock>) =>
  JSON.parse(String(fetch.mock.lastCall![1]!.body)) as any;

const backend = () => new AWSBedrockBackendAdapter({ defaultModel: CLAUDE });
const question = { role: 'user' as const, content: 'What time is it?' };
const parameters = { type: 'object' as const, properties: {} };
const tools = [{ name: 'time', description: 'd', parameters }];
const request = (messages: IRMessage[], more: Partial<IRChatRequest> = {}): IRChatRequest => ({
  messages,
  tools,
  metadata: { requestId: 'r', timestamp: 0 },
  ...more,
});
/** What comes after an answer. */
const next = (content: any[]): IRMessage =>
  content.some((block) => block.toolUse)
    ? {
        role: 'tool',
        content: content.flatMap((block) =>
          block.toolUse
            ? [{ type: 'tool_result', toolUseId: block.toolUse.toolUseId, content: 'noon' }]
            : []
        ),
      }
    : question;

async function collect(stream: AsyncIterable<IRStreamChunk>): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

afterEach(() => void vi.restoreAllMocks());

describe('the setting of thinking', () => {
  const thinking = { type: 'adaptive', display: 'summarized' };
  const custom = { thinking };

  it.each([CLAUDE, 'arn:aws:bedrock:us-east-1:1:application-inference-profile/x'])(
    'goes to %s, streamed too',
    async (model) => {
      const fetch = bedrock([text('Noon')]);
      const bridge = new Bridge(new GenericFrontendAdapter(), backend());
      const more = { parameters: { model, custom } };
      const { metadata } = await bridge.chat(request([question], more));
      expect(sent(fetch).additionalModelRequestFields).toEqual({ thinking });
      expect(metadata.warnings ?? []).toEqual([]);
      await collect(bridge.chatStream(request([question], { ...more, stream: true })));
      expect(sent(fetch).additionalModelRequestFields).toEqual({ thinking });
    }
  );

  it.each([thinking, { type: 'disabled' }])('comes from an Anthropic client: %j', async (value) => {
    const fetch = bedrock([text('Noon')]);
    const cache_control = { type: 'ephemeral' as const };
    await new Bridge(new AnthropicFrontendAdapter(), backend()).chat({
      model: CLAUDE,
      max_tokens: 9,
      messages: [question],
      thinking: value,
      cache_control,
    });
    expect(sent(fetch).additionalModelRequestFields).toEqual({ thinking: value, cache_control });
  });

  it('does not go to another model, with a warning', async () => {
    const fetch = bedrock([text('Noon')]);
    const more = { parameters: { model: 'amazon.nova-pro-v1:0', custom } };
    const { metadata } = await backend().execute(request([question], more));
    expect(sent(fetch)).not.toHaveProperty('additionalModelRequestFields');
    expect(metadata.warnings).toMatchObject([{ field: 'parameters.custom.thinking' }]);
  });

  it('is not taken for a mark of the cache', async () => {
    bedrock([text('Noon')]);
    // This model has no automatic caching, so the mark is lost
    const model = 'anthropic.claude-opus-4-5-20251101-v1:0';
    const more = {
      parameters: { model, custom: { thinking, cache_control: { type: 'ephemeral' } } },
    };
    const { metadata } = await backend().execute(request([question], more));
    expect(metadata.warnings).toMatchObject([{ field: 'cache_control' }]);
  });
});

describe('the effort of an Anthropic client', () => {
  const PROFILE = 'arn:aws:bedrock:us-east-1:1:application-inference-profile/x';
  const schema = { type: 'object' as const, properties: { a: { type: 'string' as const } } };
  /** What is sent, plain and streamed, and the warnings. */
  async function send(model: string, output_config: object, more: object = {}) {
    const fetch = bedrock([text('{"a":"b"}')]);
    let warnings: any[] | undefined;
    const bridge = new Bridge(new AnthropicFrontendAdapter(), backend()).use(async (_, next) => {
      const response = await next();
      // Not those of the stream: the middleware adds one of its own there
      warnings ??= [...(response.metadata.warnings ?? [])];
      return response;
    });
    const body = { model, max_tokens: 9, messages: [question], output_config, ...more } as any;
    await bridge.chat(body);
    const plain = sent(fetch);
    for await (const event of bridge.chatStream({ ...body, stream: true })) {
      void event;
    }
    expect(sent(fetch)).toEqual(plain);
    return { body: plain, warnings: warnings! };
  }

  it.each([CLAUDE, PROFILE])('goes to %s, beside thinking', async (model) => {
    const thinking = { type: 'adaptive' };
    const { body, warnings } = await send(model, { effort: 'low' }, { thinking });
    expect(body.additionalModelRequestFields).toEqual({
      thinking,
      output_config: { effort: 'low' },
    });
    expect(warnings).toEqual([]);
  });

  it('goes without a schema, which is an instruction', async () => {
    const format = { type: 'json_schema', schema };
    const { body, warnings } = await send(CLAUDE, { effort: 'low', format });
    expect(body.additionalModelRequestFields).toEqual({ output_config: { effort: 'low' } });
    expect(warnings.map(({ field }) => field)).not.toContain('output_config');
    expect(await send(CLAUDE, { format }).then((one) => one.body)).not.toHaveProperty(
      'additionalModelRequestFields'
    );
  });

  it('goes without other fields, with a warning for them', async () => {
    const { body, warnings } = await send(CLAUDE, { effort: 'low', task_budget: { total: 1 } });
    expect(body.additionalModelRequestFields).toEqual({ output_config: { effort: 'low' } });
    expect(warnings).toMatchObject([{ field: 'output_config.task_budget' }]);
    const without = await send(CLAUDE, { task_budget: { total: 1 } });
    expect(without.body).not.toHaveProperty('additionalModelRequestFields');
    expect(without.warnings).toMatchObject([{ field: 'output_config' }]);
  });

  it('does not go to another model, with a warning', async () => {
    const { body, warnings } = await send('amazon.nova-pro-v1:0', { effort: 'low' });
    expect(JSON.stringify(body)).not.toMatch(/effort/);
    expect(warnings).toMatchObject([{ field: 'output_config' }]);
  });
});

describe.each(answers)('thinking %s', (_, content) => {
  it('goes back with the message of the IR, streamed too', async () => {
    const fetch = bedrock(content);
    const bridge = new Bridge(new GenericFrontendAdapter(), backend());
    const first = await bridge.chat(request([question]));
    const chunks = await collect(bridge.chatStream(request([question], { stream: true })));
    expect(chunks.map(({ sequence }) => sequence)).toEqual(chunks.map((__, i) => i));
    const last = chunks.at(-1)!;
    const streamed = last.type === 'done' ? last.message! : undefined;
    expect(streamed).toEqual(first.message);

    const { metadata } = await bridge.chat(request([question, first.message, next(content)]));
    expect(sent(fetch).messages[1]).toEqual({ role: 'assistant', content });
    expect(metadata.warnings ?? []).toEqual([]);
  });

  it('goes back with an Anthropic client, streamed too', async () => {
    const fetch = bedrock(content);
    const bridge = new Bridge(
      new AnthropicFrontendAdapter(),
      new Router({ fallbackStrategy: 'none' }).register('bedrock', backend())
    );
    const fields = {
      model: CLAUDE,
      max_tokens: 9,
      tools: [{ name: 'time', description: 'd', input_schema: parameters }],
    };
    const answer = await bridge.chat({ ...fields, messages: [question] });
    expect(answer.content).toEqual(content.map(asAnthropic));

    const blocks: any[] = [];
    for await (const event of bridge.chatStream({
      ...fields,
      stream: true,
      messages: [question],
    }) as AsyncIterable<any>) {
      if (event.type === 'content_block_start') {
        expect(event.index).toBe(blocks.length);
        blocks.push({ ...event.content_block, ...(event.content_block.input && { input: '' }) });
      } else if (event.type === 'content_block_delta') {
        const { type: __, ...delta } = event.delta;
        for (const [field, value] of Object.entries(delta)) {
          blocks[event.index][field === 'partial_json' ? 'input' : field] += value;
        }
      }
    }
    expect(
      blocks.map((block) => (block.input ? { ...block, input: JSON.parse(block.input) } : block))
    ).toEqual(content.map(asAnthropic));

    await bridge.chat({
      ...fields,
      messages: [question, { role: 'assistant', content: answer.content }, question],
    });
    expect(sent(fetch).messages[1]).toEqual({ role: 'assistant', content });
  });
});

describe('thinking that no longer fits', () => {
  const [, content] = answers[1]!;
  const alone = answers[2]![1];

  it.each([
    ['the system prompt', { messages: [{ role: 'system', content: 'New' }] as IRMessage[] }],
    ['the tools', { tools: [{ ...tools[0]!, description: 'new' }] }],
    ['the schema', { responseFormat: { type: 'json_schema' as const, schema: parameters } }],
  ])('is left out after a change of %s, with a warning', async (__, { messages = [], ...more }) => {
    bedrock(content);
    const { message } = await backend().execute(request([question]));
    const history = [...messages, question, message, next(content)];
    const fetch = bedrock([text('{}')]);
    const { metadata } = await backend().execute(request(history, more as never));
    expect(sent(fetch).messages[1].content).toEqual(content.slice(1));
    expect(metadata.warnings).toContainEqual(
      expect.objectContaining({ category: 'content-redacted' })
    );
  });

  it.each<['none' | 'auto', 'none' | 'auto', any[]]>([
    ['none', 'auto', answers[3]![1]],
    ['auto', 'none', content],
  ])('is left out when toolChoice goes from %s to %s', async (made, then, answer) => {
    bedrock(answer);
    const { message } = await backend().execute(request([question], { toolChoice: made }));
    const fetch = bedrock([text('Noon')]);
    const history = [question, message, next(answer)];
    const { metadata } = await backend().execute(request(history, { toolChoice: then }));
    expect(JSON.stringify(sent(fetch))).not.toMatch(/reasoning/);
    expect(metadata.warnings).toContainEqual(
      expect.objectContaining({ category: 'content-redacted' })
    );
  });

  it('stays when no tools are offered both times', async () => {
    const plain = [thought('Hm', 'SIG1'), text('Noon')];
    bedrock(plain);
    const more = { toolChoice: 'none' as const };
    const call: IRMessage[] = [
      question,
      { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'time', input: {} }] },
      { role: 'tool', content: [{ type: 'tool_result', toolUseId: 'a', content: 'noon' }] },
    ];
    const { message } = await backend().execute(request(call, more));
    const { messages } = backend().fromIR(request([...call, message, question], more));
    expect(messages[3]).toEqual({ role: 'assistant', content: plain });
  });

  it('of an Anthropic client is left out before a call that is sent as text', async () => {
    const fetch = bedrock([text('Noon')]);
    const thinking = (signature: string) => ({
      type: 'thinking' as const,
      thinking: '',
      signature,
    });
    await new Bridge(new AnthropicFrontendAdapter(), backend()).chat({
      model: CLAUDE,
      max_tokens: 9,
      tools: [{ name: 'time', description: 'd', input_schema: parameters }],
      tool_choice: { type: 'none' },
      messages: [
        question,
        { role: 'assistant', content: [thinking('OLD'), { type: 'text', text: 'Hi' }] },
        question,
        {
          role: 'assistant',
          content: [thinking('OLD'), { type: 'tool_use', id: 'a', name: 'time', input: {} }],
        },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'noon' }] },
        { role: 'assistant', content: [thinking('NEW'), { type: 'text', text: 'Noon' }] },
        question,
      ],
    });
    expect(JSON.stringify(sent(fetch))).not.toContain('OLD');
    expect(sent(fetch).messages[5].content).toEqual([thought('', 'NEW'), text('Noon')]);
  });

  it('without a signature leaves no empty message', async () => {
    const fetch = bedrock([text('Noon')]);
    await new Bridge(new AnthropicFrontendAdapter(), backend()).chat({
      model: CLAUDE,
      max_tokens: 9,
      messages: [
        question,
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm', signature: '' }] },
        question,
      ],
    });
    expect(sent(fetch).messages).toEqual([
      { role: 'user', content: Array(2).fill(text(question.content)) },
    ]);
  });

  it('leaves no empty message', async () => {
    bedrock(alone);
    const { message } = await backend().execute(request([question]));
    const { messages } = backend().fromIR(
      request([{ role: 'system', content: 'New' }, question, message, question])
    );
    expect(messages).toEqual([{ role: 'user', content: Array(2).fill(text(question.content)) }]);
  });

  it('stays with the same schema', async () => {
    const more = { responseFormat: { type: 'json_schema' as const, schema: parameters } };
    const made = [thought('Hm', 'SIG1'), text('{"a":1}')];
    bedrock(made);
    const { message } = await backend().execute(request([question], more));
    expect(message.content).toBe('{"a":1}');
    expect(backend().fromIR(request([question, message, question], more)).messages[1]).toEqual({
      role: 'assistant',
      content: made,
    });
  });
});

describe('others', () => {
  const [, content] = answers.at(-1)!;

  it('the Anthropic backend goes on with a conversation, and the reverse', async () => {
    bedrock(content);
    const { message } = await backend().execute(request([question]));
    const more = { parameters: { model: 'claude-sonnet-5-6' } };
    const { messages } = new AnthropicBackendAdapter({ apiKey: 'k' }).fromIR(
      request([question, message, next(content)], more)
    );
    expect(messages[1]!.content).toEqual(content.map(asAnthropic));

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-6',
        content: content.map(asAnthropic),
        stop_reason: 'tool_use',
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    );
    const answer = await new AnthropicBackendAdapter({ apiKey: 'k' }).execute(
      request([question], more)
    );
    expect(
      backend().fromIR(request([question, answer.message, next(content)])).messages[1]!.content
    ).toEqual(content);
  });

  it.each<[string, IRMessage, string]>([
    [
      'an image by URL',
      {
        role: 'user',
        content: [{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }],
      },
      'time',
    ],
    ['a long name of a tool', question, 'time'.repeat(20)],
  ])('%s, which the two get differently, ends it', async (_, asked, name) => {
    const more = { parameters: { model: 'claude-sonnet-5-6' }, tools: [{ ...tools[0]!, name }] };
    const claude = new AnthropicBackendAdapter({ apiKey: 'k' });
    const made = [thought('Hm', 'SIG1'), text('Noon')];
    bedrock(made);
    const ofBedrock = await backend().execute(request([asked], { tools: more.tools }));
    const history = (message: IRMessage) => [asked, message, question];
    expect(JSON.stringify(claude.fromIR(request(history(ofBedrock.message), more)))).not.toContain(
      'SIG'
    );
    expect(
      backend().fromIR(request(history(ofBedrock.message), { tools: more.tools })).messages[1]
    ).toEqual({ role: 'assistant', content: made });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-6',
        content: made.map(asAnthropic),
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    );
    const ofClaude = await claude.execute(request([asked], more));
    expect(
      JSON.stringify(backend().fromIR(request(history(ofClaude.message), { tools: more.tools })))
    ).not.toContain('SIG');
    expect(JSON.stringify(claude.fromIR(request(history(ofClaude.message), more)))).toContain(
      'SIG'
    );
  });

  it('another model gets none of it', async () => {
    bedrock(content);
    const { message } = await backend().execute(request([question]));
    const body = backend().fromIR(
      request([question, message, next(content)], { parameters: { model: 'amazon.nova-pro-v1:0' } })
    );
    expect(JSON.stringify(body)).not.toMatch(/reasoning|SIG/);
  });

  it('the reasoning of another model stays out, as it has no signature', async () => {
    bedrock([thought('Hm'), text('Noon')]);
    for (const model of [
      'us.deepseek.r1-v1:0',
      'arn:aws:bedrock:us-east-1:1:application-inference-profile/x',
    ]) {
      const more = { parameters: { model } };
      const { message } = await backend().execute(request([question], more));
      expect(message).toEqual({ role: 'assistant', content: 'Noon' });
      const chunks = await collect(backend().executeStream(request([question], more)));
      expect(chunks.at(-1)).toMatchObject({ type: 'done', message });
      expect((chunks.at(-1) as any).message.metadata).toBeUndefined();
    }
  });

  it('an OpenAI client sees nothing of it', async () => {
    bedrock(content);
    const bridge = new Bridge(new OpenAIFrontendAdapter(), backend());
    const openai = { model: CLAUDE, messages: [question] };
    expect(JSON.stringify((await bridge.chat(openai)).choices)).not.toMatch(/SIG|RU5D/);
    for await (const chunk of bridge.chatStream({ ...openai, stream: true })) {
      expect(JSON.stringify(chunk)).not.toMatch(/SIG|RU5D|thinking/);
    }
  });
});
