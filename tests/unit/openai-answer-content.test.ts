/**
 * The content of an OpenAI answer is a string, or `null` without a text (#483).
 */

import { describe, expect, it } from 'vitest';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRChatResponse, IRMessage } from '@johnhenry/aimatey-types';
import { OpenAI } from '@johnhenry/aimatey-wrapper';

const toolUse = { type: 'tool_use', id: 'c1', name: 'time', input: { zone: 'UTC' } } as const;
const text = (value: string) => ({ type: 'text', text: value }) as const;
const image = {
  type: 'image',
  source: { type: 'url', url: 'https://example.com/a.png' },
} as const;

const response = (content: IRMessage['content']): IRChatResponse => ({
  message: { role: 'assistant', content },
  finishReason: 'stop',
  metadata: { requestId: 'r', timestamp: 0 },
});

describe('OpenAIFrontendAdapter.fromIR()', () => {
  it.each<[string, IRMessage['content'], unknown]>([
    ['a string', 'Hi', 'Hi'],
    ['a text', [text('Hi')], 'Hi'],
    ['several texts', [text('Hi'), text(' there')], 'Hi there'],
    ['an empty text', [text('')], ''],
    ['a tool call', [toolUse], null],
    ['a text and a tool call', [text('Hm.'), toolUse], 'Hm.'],
    ['no blocks', [], null],
    // A custom backend may give these, which our types do not have
    ['thinking', [{ type: 'thinking', thinking: 'So' } as never, text('Hi')], 'Hi'],
    ['only reasoning', [{ type: 'reasoning', text: 'So' } as never], null],
    [
      'a text and an image',
      [text('Look'), image],
      [text('Look'), { type: 'image_url', image_url: { url: image.source.url } }],
    ],
  ])('%s', async (_, content, expected) => {
    const answer = await new OpenAIFrontendAdapter().fromIR(response(content));
    expect(answer.choices[0]!.message.content).toEqual(expected);
  });

  it('gives an answer that can be sent back', async () => {
    const adapter = new OpenAIFrontendAdapter();
    const content = [text('Hm.'), toolUse];
    const { message } = (await adapter.fromIR(response(content))).choices[0]!;
    expect(message.tool_calls).toHaveLength(1);
    const request = await adapter.toIR({ model: 'm', messages: [message] });
    expect(request.messages[0]!.content).toEqual(content);
  });
});

it('the OpenAI wrapper answers the same', async () => {
  const backend = {
    metadata: { name: 'b', version: '1', provider: 'b', capabilities: {} },
    execute: async () => response([text('Hm.'), toolUse]),
    async *executeStream() {},
  };
  const client = OpenAI(backend as never);
  const completion = await client.chat.completions.create({
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
  });
  expect(completion.choices[0]!.message.content).toBe('Hm.');
});
