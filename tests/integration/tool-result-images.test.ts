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

it.each([
  ['anthropic.claude-sonnet-5', true],
  ['eu.anthropic.claude-haiku-4-5-20251001-v1:0', true],
  ['amazon.nova-pro-v1:0', true],
  ['amazon.nova-micro-v1:0', false],
  ['meta.llama4-maverick-17b-instruct-v1:0', false],
])('Bedrock sends them to %s: %s', async (model, sends) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      output: { message: { role: 'assistant', content: [{ text: 'A cat' }] } },
      stopReason: 'end_turn',
    })
  );
  const ask = async (content: unknown, overrides = {}) => {
    const ir = await new AnthropicFrontendAdapter().toIR({
      ...request(content),
      model,
      ...overrides,
    });
    const { metadata } = await new AWSBedrockBackendAdapter({}).execute(ir);
    const { messages } = JSON.parse(String(fetch.mock.lastCall![1]!.body));
    return { sent: messages[2].content[0].toolResult?.content, warnings: metadata.warnings ?? [] };
  };
  const jpeg = { image: { format: 'jpeg', source: { bytes: 'SkZJRg==' } } };

  const mixed = await ask(parts);
  expect(mixed.sent).toEqual(
    sends
      ? [
          { text: 'Before ' },
          jpeg,
          { text: '[Image: https://example.test/a.png]' },
          { text: '[Document: https://example.test/a.pdf]' },
          { text: ' after' },
        ]
      : [{ text: expect.stringContaining('[Image: attachment (image/jpeg)]') }]
  );
  // For the link and the document
  expect(mixed.warnings).toMatchObject([{ category: 'content-type-unsupported' }]);

  const alone = await ask([{ type: 'text', text: '' }, image(base64)]);
  expect(alone.sent).toEqual(sends ? [jpeg] : [{ text: '[Image: attachment (image/jpeg)]' }]);
  expect(alone.warnings).toHaveLength(sends ? 0 : 1);

  // Without tools the results are text, and there is a warning for each of the two
  const noTools = await ask([image(base64)], { tools: undefined });
  expect(noTools.warnings.map(({ category }) => category)).toEqual([
    'content-type-unsupported',
    'tool-unsupported',
  ]);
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
