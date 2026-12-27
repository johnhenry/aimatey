/** An answer without token counts is an answer with unknown usage. */

import { afterEach, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';

const openAI = {
  id: 'c',
  model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
};
const anthropic = {
  id: 'm',
  type: 'message',
  role: 'assistant',
  model: 'm',
  content: [{ type: 'text', text: 'Hi' }],
  stop_reason: 'end_turn',
};
const answers: Record<string, object> = {
  AnthropicBackendAdapter: anthropic,
  AWSBedrockBackendAdapter: {
    output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
    stopReason: 'end_turn',
  },
  CohereBackendAdapter: {
    id: 'c',
    finish_reason: 'COMPLETE',
    message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
  },
  GeminiBackendAdapter: {
    candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
  },
  OllamaBackendAdapter: {
    model: 'm',
    message: { role: 'assistant', content: 'Hi' },
    done: true,
    done_reason: 'stop',
  },
  ReplicateBackendAdapter: { id: 'p', status: 'succeeded', output: ['Hi'], urls: {} },
};
const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'Hi' }],
  parameters: { model: 'm', maxTokens: 9 },
  metadata: { requestId: 'r', timestamp: 0 },
};
const create = (Adapter: unknown) =>
  new (Adapter as new (config: object) => BackendAdapter)({
    apiKey: 'k',
    accountId: 'a',
    resourceName: 'r',
    deploymentId: 'd',
  });
const adapters = Object.entries(backends).filter(
  ([name, Adapter]) =>
    name.endsWith('BackendAdapter') &&
    'fromIR' in ((Adapter as { prototype?: object }).prototype ?? {})
);
afterEach(() => vi.restoreAllMocks());

it.each(adapters)('%s', async (name, Adapter) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json(answers[name] ?? openAI)
  );
  const { message, usage } = await create(Adapter).execute(request);
  expect(JSON.stringify(message.content)).toContain('Hi');
  // It counts the tokens itself
  if (name !== 'HuggingFaceBackendAdapter') expect(usage).toBeUndefined();
});

it.each([
  [undefined, undefined],
  [{ input_tokens: 3 }, undefined],
  [
    { input_tokens: 3, output_tokens: 2 },
    { promptTokens: 3, completionTokens: 2, totalTokens: 5 },
  ],
])('a stream of the Anthropic backend with %j at its end', async (last, expected) => {
  const events = [
    { type: 'message_start', message: { ...anthropic, content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: last },
    { type: 'message_stop' },
  ];
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    })
  );
  const types: string[] = [];
  for await (const chunk of create(backends.AnthropicBackendAdapter).executeStream!(request)) {
    types.push(chunk.type);
    if (chunk.type === 'done') expect(chunk.usage).toEqual(expected);
  }
  expect(types).toEqual(['start', 'content', 'done']);
});
