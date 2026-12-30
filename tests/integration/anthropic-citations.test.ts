/**
 * The citations of an answer of Claude reach an Anthropic client, and go back with the history
 * (#575). https://platform.claude.com/docs/en/build-with-claude/citations
 */

import { afterEach, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter, OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  OpenAIFrontendAdapter,
  type AnthropicRequest,
  type AnthropicStreamEvent,
} from '@johnhenry/aimatey-frontend';
import type { IRStreamChunk } from '@johnhenry/aimatey-types';
import { mapContentText } from '@johnhenry/aimatey-utils';

const cite = (cited_text: string, start_char_index: number) => ({
  type: 'char_location',
  cited_text,
  document_index: 0,
  document_title: 'My Document',
  start_char_index,
  end_char_index: start_char_index + cited_text.length,
});
const grass = cite('The grass is green. ', 0);
const sky = cite('The sky is blue.', 20);
const content = [
  { type: 'text', text: 'The document says that ' },
  { type: 'text', text: 'the grass is green', citations: [grass] },
  { type: 'text', text: ' and ' },
  { type: 'text', text: 'the sky is blue', citations: [sky, grass] },
];
const text = content.map((block) => block.text).join('');
const usage = { input_tokens: 5, output_tokens: 7 };
const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-x' };
const request: AnthropicRequest = {
  model: 'claude-x',
  max_tokens: 9,
  messages: [{ role: 'user', content: 'What color are they?' }],
};

afterEach(() => void vi.restoreAllMocks());

/** `citationsFirst`: before the text of their block. */
function events(blocks: any[], citationsFirst = false): object[] {
  return [
    { type: 'message_start', message: { ...message, content: [], usage } },
    ...blocks.flatMap((block, index) => {
      if (block.type !== 'text') {
        return [
          { type: 'content_block_start', index, content_block: block },
          { type: 'content_block_stop', index },
        ];
      }
      const delta = (value: object) => ({ type: 'content_block_delta', index, delta: value });
      const texts = block.text
        .match(/.{1,9}/g)
        .map((part: string) => delta({ type: 'text_delta', text: part }));
      const citations = (block.citations ?? []).map((citation: object) =>
        delta({ type: 'citations_delta', citation })
      );
      return [
        { type: 'content_block_start', index, content_block: { type: 'text', text: '' } },
        ...(citationsFirst ? [...citations, ...texts] : [...texts, ...citations]),
        { type: 'content_block_stop', index },
      ];
    }),
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ];
}

const reply = (blocks: object[] = content, citationsFirst?: boolean) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) =>
    JSON.parse(init!.body as string).stream
      ? new Response(
          events(blocks, citationsFirst)
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join('')
        )
      : Response.json({ ...message, content: blocks, stop_reason: 'end_turn', usage })
  );

const anthropic = () => new AnthropicBackendAdapter({ apiKey: 'k' });

/** What a client makes of the events: a block for each start. */
async function collect(stream: AsyncIterable<AnthropicStreamEvent>): Promise<object[]> {
  const blocks: any[] = [];
  let open: number | undefined;
  for await (const event of stream) {
    if (event.type === 'content_block_start') {
      expect(open).toBeUndefined();
      expect(event.index).toBe(blocks.length);
      open = event.index;
      blocks.push({ ...event.content_block });
    } else if (event.type === 'content_block_stop') {
      expect(event.index).toBe(open);
      open = undefined;
    } else if (event.type === 'content_block_delta') {
      expect(event.index).toBe(open);
      const block = blocks[event.index];
      if (event.delta.type === 'text_delta') {
        block.text += event.delta.text;
      } else if (event.delta.type === 'citations_delta') {
        (block.citations ??= []).push(event.delta.citation);
      }
    }
  }
  expect(open).toBeUndefined();
  return blocks;
}

it.each([
  ['a backend', anthropic],
  ['the Router', () => new Router({ fallbackStrategy: 'none' }).register('claude', anthropic())],
])('an Anthropic client gets them through %s, and sends them back', async (_, create) => {
  const fetch = reply();
  const bridge = new Bridge(new AnthropicFrontendAdapter(), create());
  const answer = await bridge.chat(request);
  expect(answer.content).toEqual(content);

  await bridge.chat({
    ...request,
    messages: [
      ...request.messages,
      { role: 'assistant', content: answer.content },
      { role: 'user', content: 'Sure?' },
    ],
  });
  expect(JSON.parse(fetch.mock.lastCall![1]!.body as string).messages[1].content).toEqual(content);
});

it.each([false, true])('a stream has them at their text (before it: %s)', async (first) => {
  reply(content, first);
  const bridge = new Bridge(new AnthropicFrontendAdapter(), anthropic());
  expect(await collect(bridge.chatStream({ ...request, stream: true }))).toEqual(content);
});

it('a stream with a tool call between texts is in order', async () => {
  const call = { type: 'tool_use', id: 't', name: 'look', input: {} };
  const blocks = [content[1]!, content[2]!, call, content[3]!];
  reply(blocks);
  const bridge = new Bridge(new AnthropicFrontendAdapter(), anthropic());
  expect(await collect(bridge.chatStream({ ...request, stream: true }))).toEqual(blocks);
});

it('the last chunk of a stream has the same message as a plain answer', async () => {
  const ir = await new AnthropicFrontendAdapter().toIR(request);
  for (const blocks of [content, [content[1]!], [{ type: 'text', text: 'Hi' }]]) {
    reply(blocks);
    const chunks: IRStreamChunk[] = [];
    for await (const chunk of anthropic().executeStream({ ...ir, stream: true })) {
      chunks.push(chunk);
    }
    const plain = await anthropic().execute(ir);
    expect(chunks.at(-1)).toMatchObject({ type: 'done', message: plain.message });
  }
  // One text without citations is still a string, without any chunk more
  const { message: hi } = await anthropic().execute(ir);
  expect(hi.content).toBe('Hi');
});

it('an OpenAI client gets the text, and another provider no citations', async () => {
  reply();
  const bridge = new Bridge(new OpenAIFrontendAdapter(), anthropic());
  const openai = { model: 'claude-x', messages: [{ role: 'user' as const, content: 'Hi' }] };
  expect((await bridge.chat(openai)).choices[0]!.message.content).toBe(text);
  let streamed = '';
  for await (const chunk of bridge.chatStream({ ...openai, stream: true })) {
    streamed += chunk.choices[0]?.delta.content ?? '';
  }
  expect(streamed).toBe(text);

  const ir = await new AnthropicFrontendAdapter().toIR({
    ...request,
    messages: [...request.messages, { role: 'assistant', content: content as never }],
  });
  const body = JSON.stringify(new OpenAIBackendAdapter({ apiKey: 'k' }).fromIR(ir));
  expect(body).toContain('the sky is blue');
  expect(body).not.toContain('char_location');
});

it('a change of all texts, such as a redaction, changes the quotes too', async () => {
  const { messages } = await new AnthropicFrontendAdapter().toIR({
    ...request,
    messages: [{ role: 'assistant', content: [content[3]] as never }],
  });
  const [block] = messages[0]!.content as any[];
  const changed = mapContentText(block, (value) => value.replaceAll(/blue|green/g, '***'));
  expect(JSON.stringify(changed)).not.toMatch(/blue|green/);
  expect(changed).toMatchObject({
    text: 'the sky is ***',
    providerMetadata: {
      anthropic: { citations: [{ ...sky, cited_text: 'The sky is ***.' }, { type: grass.type }] },
    },
  });
});

it('entries of a list that are no citations stay as they are', () => {
  const citations = [null, 'green', [1], { cited_text: 'green' }];
  const block = {
    type: 'text' as const,
    text: 'green',
    providerMetadata: { anthropic: { citations } },
  };
  const change = (from: string) => (text: string) => text.replaceAll(from, '***');
  expect(mapContentText(block, change('sky'))).toMatchObject({
    providerMetadata: { anthropic: { citations } },
  });
  // One of them has to change, and there is no place for that
  expect(mapContentText(block, change('green'))).toMatchObject({
    providerMetadata: { anthropic: {} },
  });
  expect(JSON.stringify(mapContentText(block, change('green')))).not.toContain('green');
});

it('transformText leaves them out, as they quote the text from before', async () => {
  const thinking = { type: 'thinking', thinking: 'Hm', signature: 'A' };
  const options = { transformText: (value: string) => value.replaceAll(/blue|green/g, '***') };
  const bridge = new Bridge(new AnthropicFrontendAdapter(), anthropic());
  const ir = await new AnthropicFrontendAdapter().toIR(request);
  const changed = text.replaceAll(/blue|green/g, '***');

  for (const blocks of [content, [thinking, ...content]]) {
    reply(blocks);
    const answer = await bridge.chat(request, options);
    expect(answer.content.filter(({ type }) => type === 'text')).toEqual([
      { type: 'text', text: changed },
    ]);
    expect(JSON.stringify(await bridge.executeIR(ir, options))).not.toMatch(/blue|green|cited/);

    const events: AnthropicStreamEvent[] = [];
    for await (const event of bridge.chatStream({ ...request, stream: true }, options)) {
      events.push(event);
    }
    expect(JSON.stringify(events)).not.toMatch(/blue|green|cited|citations/);
    const chunks: IRStreamChunk[] = [];
    for await (const chunk of bridge.executeIRStream(ir, options)) {
      chunks.push(chunk);
    }
    expect(JSON.stringify(chunks)).not.toMatch(/blue|green|cited|citations/);
    expect(chunks.at(-1)).toMatchObject({ type: 'done' });
  }
});
