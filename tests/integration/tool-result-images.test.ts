/**
 * Images and documents in the result of a tool (#496).
 * https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls
 */

import { afterEach, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  MistralBackendAdapter,
  OllamaBackendAdapter,
  OpenAIBackendAdapter,
  PerplexityBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { findUnresolvedBlobRefs } from '@johnhenry/aimatey-utils';

const config = { apiKey: 'k' };
const image = (source: object) => ({ type: 'image', source });
const base64 = { type: 'base64', media_type: 'image/jpeg', data: 'SkZJRg==' };
const parts = [
  { type: 'text', text: 'Before ' },
  image(base64),
  image({ type: 'url', url: 'https://example.test/a.png' }),
  { type: 'document', source: { type: 'url', url: 'https://example.test/a.pdf' } },
  { type: 'text', text: ' after' },
];
const request = (content?: unknown) => ({
  model: 'm',
  max_tokens: 9,
  tools: [{ name: 'look', input_schema: { type: 'object', properties: {} } }],
  messages: [
    { role: 'user' as const, content: 'Look' },
    {
      role: 'assistant' as const,
      content: [{ type: 'tool_use' as const, id: 'a', name: 'look', input: {} }],
    },
    {
      role: 'user' as const,
      content: [{ type: 'tool_result' as const, tool_use_id: 'a', content: content as never }],
    },
  ],
});

afterEach(() => void vi.restoreAllMocks());

it.each([
  ['the backend', () => new AnthropicBackendAdapter(config)],
  [
    'the Router',
    () =>
      new Router({ fallbackStrategy: 'none' }).register('a', new AnthropicBackendAdapter(config)),
  ],
])('they reach the API through %s', async (_, create) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'claude',
      content: [{ type: 'text', text: 'A cat' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    })
  );
  await new Bridge(new AnthropicFrontendAdapter(), create()).chat(request(parts));
  const { messages } = JSON.parse(String(fetch.mock.lastCall![1]!.body));
  expect(messages[2].content).toEqual([{ type: 'tool_result', tool_use_id: 'a', content: parts }]);
});

it('a result without content is empty', async () => {
  const ir = await new AnthropicFrontendAdapter().toIR(request());
  expect(new AnthropicBackendAdapter(config).fromIR(ir).messages[2]).toEqual({
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 'a' }],
  });
});

it.each([
  ['Bedrock', new AWSBedrockBackendAdapter({})],
  ['Gemini', new GeminiBackendAdapter(config)],
  ['Mistral', new MistralBackendAdapter(config)],
  ['Ollama', new OllamaBackendAdapter({})],
  ['OpenAI', new OpenAIBackendAdapter(config)],
  ['Perplexity', new PerplexityBackendAdapter(config)],
])('%s gets a note instead', async (_, backend) => {
  const ir = await new AnthropicFrontendAdapter().toIR(request(parts));
  const body = JSON.stringify(backend.fromIR(ir));
  expect(body).toContain(
    'Before [Image: attachment (image/jpeg)][Image: https://example.test/a.png][Document: https://example.test/a.pdf] after'
  );
  expect(body).not.toContain('SkZJRg');
});

it('finds a blob reference in a result', () => {
  const source = { type: 'ref' as const, ref: 'blob-1', mediaType: 'image/png' };
  const messages = [
    {
      role: 'tool' as const,
      content: [
        {
          type: 'tool_result' as const,
          toolUseId: 'a',
          content: [{ type: 'image' as const, source }],
        },
      ],
    },
  ];
  expect(findUnresolvedBlobRefs({ messages }).map(({ path }) => path)).toEqual([
    'messages[0].content[0].content[0]',
  ]);
});
