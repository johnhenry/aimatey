/** The numbers of the prompt cache in the other formats, and in totals (#524). */

import { afterEach, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import {
  GeminiFrontendAdapter,
  MistralFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import type { IRUsage } from '@johnhenry/aimatey-types';
import { addUsage } from '@johnhenry/aimatey-utils';
import { createChat } from '@johnhenry/aimatey-wrapper';

const cache = {
  cache_read_input_tokens: 100,
  cache_creation_input_tokens: 50,
  cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 30 },
};
const backend = new AnthropicBackendAdapter({ apiKey: 'k' });
const totals = { promptTokens: 160, completionTokens: 5, totalTokens: 165 };
const messages = [{ role: 'user' as const, content: 'a' }];

afterEach(() => vi.unstubAllGlobals());

/** The Anthropic API, with a cache or without. */
function api(numbers: object = cache, content: object[] = [{ type: 'text', text: 'Hi' }]): void {
  const message = {
    id: 'msg',
    type: 'message',
    role: 'assistant',
    model: 'm',
    content,
    stop_reason: 'end_turn',
    usage: { input_tokens: 10, ...numbers, output_tokens: 5 },
  };
  const events = [
    { type: 'message_start', message: { ...message, content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ];
  vi.stubGlobal('fetch', async (_: unknown, init: RequestInit) =>
    JSON.parse(String(init.body)).stream
      ? new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'content-type': 'text/event-stream' },
        })
      : Response.json(message)
  );
}

const all = { prompt_tokens: 160, completion_tokens: 5, total_tokens: 165 };
const formats: [string, any, object, (answer: any) => unknown, object, object][] = [
  [
    'OpenAI',
    new OpenAIFrontendAdapter(),
    { model: 'm', messages },
    (answer) => answer.usage,
    { ...all, prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 50 } },
    all,
  ],
  [
    'Mistral',
    new MistralFrontendAdapter(),
    { model: 'm', messages },
    (answer) => answer.usage,
    { ...all, prompt_tokens_details: { cached_tokens: 100 } },
    all,
  ],
  [
    'Gemini',
    new GeminiFrontendAdapter(),
    { model: 'm', contents: [{ role: 'user', parts: [{ text: 'a' }] }] },
    (answer) => answer.usageMetadata,
    {
      promptTokenCount: 160,
      cachedContentTokenCount: 100,
      candidatesTokenCount: 5,
      totalTokenCount: 165,
    },
    { promptTokenCount: 160, candidatesTokenCount: 5, totalTokenCount: 165 },
  ],
];

/** An event as an object: some frontends give the text of the server-sent event. */
function parsed(event: unknown): unknown {
  if (typeof event !== 'string') {
    return event;
  }
  const data = event.replace(/^data: /, '').trim();
  return data === '[DONE]' ? {} : JSON.parse(data);
}

it.each(formats)('%s: chat and stream', async (_, frontend, request, usageOf, cached, plain) => {
  const bridge = new Bridge(frontend, backend);
  const both = async (): Promise<unknown[]> => {
    const streamed: unknown[] = [];
    for await (const event of bridge.chatStream({ ...request, stream: true } as never)) {
      streamed.push(usageOf(parsed(event)));
    }
    return [usageOf(await bridge.chat(request as never)), streamed.findLast(Boolean)];
  };

  api();
  expect(await both()).toEqual([cached, cached]);
  api({ input_tokens: 160 });
  expect(await both()).toEqual([plain, plain]);
});

it('the total of createChat()', async () => {
  const chat = createChat({ backend });
  api();
  await chat.send('a');
  const before = chat.totalUsage;
  await chat.stream('b', { onChunk: () => {} });
  api({});
  await chat.send('c');
  expect(before).toMatchObject({ promptTokens: 160, details: cache });
  expect(chat.totalUsage).toEqual({
    promptTokens: 330,
    completionTokens: 15,
    totalTokens: 345,
    details: {
      cache_read_input_tokens: 200,
      cache_creation_input_tokens: 100,
      cache_creation: { ephemeral_5m_input_tokens: 40, ephemeral_1h_input_tokens: 60 },
    },
  });
  chat.clear();
  expect(chat.totalUsage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });
});

it('the total of runTools()', async () => {
  api(cache, [{ type: 'tool_use', id: 't', name: 'f', input: {} }]);
  const execute = (): string => {
    api();
    return 'r';
  };
  const { totalUsage } = await new Bridge(new OpenAIFrontendAdapter(), backend).runTools({
    prompt: 'a',
    model: 'm',
    tools: { f: { description: 'd', parameters: { type: 'object' }, execute } },
  });
  const one = { ...totals, details: cache };
  expect(totalUsage).toEqual(addUsage(one, one));
  expect(totalUsage.details?.cache_read_input_tokens).toBe(200);
});

it('adds only the numbers of the cache', () => {
  const usage = (details?: Record<string, unknown>): IRUsage => ({
    promptTokens: 1,
    completionTokens: 2,
    totalTokens: 3,
    ...(details && { details }),
  });
  const sum = { promptTokens: 2, completionTokens: 4, totalTokens: 6 };
  expect(addUsage(usage(), usage({ tier: 'a', cost: 1 }))).toEqual(sum);
  expect(addUsage(usage({ cache_read_input_tokens: 0 }), usage())).toEqual({
    ...sum,
    details: { cache_read_input_tokens: 0 },
  });
});
