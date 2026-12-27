/**
 * Every content type of the IR passes the checks of the Bridge (#501).
 */

import { afterEach, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, GenericFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { MessageContent } from '@johnhenry/aimatey-types';

const url = 'https://example.test/a';
const answer = {
  id: 'm',
  type: 'message',
  role: 'assistant',
  model: 'claude',
  content: [{ type: 'text', text: 'Hi' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 1, output_tokens: 1 },
};
const api = () => vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(answer));

afterEach(() => void vi.restoreAllMocks());

it('a document of an Anthropic client reaches the API', async () => {
  const fetch = api();
  const content = [{ type: 'document' as const, source: { type: 'url' as const, url } }];
  await new Bridge(
    new AnthropicFrontendAdapter(),
    new AnthropicBackendAdapter({ apiKey: 'k' })
  ).chat({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content }] });
  expect(JSON.parse(String(fetch.mock.lastCall![1]!.body)).messages[0].content).toEqual(content);
});

it.each<MessageContent>([
  { type: 'audio', source: { type: 'url', url } },
  { type: 'document', source: { type: 'url', url } },
  { type: 'video', source: { type: 'url', url } },
])('$type is a known content type', async (block) => {
  api();
  const bridge = new Bridge(
    new GenericFrontendAdapter(),
    new AnthropicBackendAdapter({ apiKey: 'k' })
  );
  const response = await bridge.chat({
    messages: [{ role: 'user', content: [block] }],
    metadata: { requestId: 'r', timestamp: 0 },
  });
  expect(response.message.content).toBe('Hi');
});
