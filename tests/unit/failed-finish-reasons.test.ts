/**
 * Finish reasons that say that the answer failed or was cut off do not become
 * `stop` (#362): a stream ends in `error`, a response has `error` or `cancelled`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI21BackendAdapter,
  AnyscaleBackendAdapter,
  AzureOpenAIBackendAdapter,
  CerebrasBackendAdapter,
  CloudflareBackendAdapter,
  DashScopeBackendAdapter,
  DeepInfraBackendAdapter,
  DeepSeekBackendAdapter,
  FireworksAIBackendAdapter,
  HuggingFaceBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
  PerplexityBackendAdapter,
  TogetherAIBackendAdapter,
  XAIBackendAdapter,
  mapOpenAICompatFinishReason,
} from '@johnhenry/aimatey-backend';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const config = { apiKey: 'k' };
const adapters: Array<[string, () => BackendAdapter]> = [
  ['AI21', () => new AI21BackendAdapter(config)],
  ['Anyscale', () => new AnyscaleBackendAdapter(config)],
  [
    'Azure OpenAI',
    () =>
      new AzureOpenAIBackendAdapter({ ...config, resourceName: 'r', deploymentId: 'd' } as never),
  ],
  ['Cerebras', () => new CerebrasBackendAdapter(config)],
  ['Cloudflare', () => new CloudflareBackendAdapter({ ...config, accountId: 'a' } as never)],
  ['DashScope', () => new DashScopeBackendAdapter(config)],
  ['DeepInfra', () => new DeepInfraBackendAdapter(config)],
  ['DeepSeek', () => new DeepSeekBackendAdapter(config)],
  ['Fireworks', () => new FireworksAIBackendAdapter(config)],
  ['Hugging Face', () => new HuggingFaceBackendAdapter(config)],
  ['Mistral', () => new MistralBackendAdapter(config)],
  ['OpenAI', () => new OpenAIBackendAdapter(config)],
  ['OpenRouter', () => new OpenRouterBackendAdapter(config)],
  ['Perplexity', () => new PerplexityBackendAdapter(config)],
  ['Together AI', () => new TogetherAIBackendAdapter(config)],
  ['xAI', () => new XAIBackendAdapter(config)],
];

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

const reply = (body: string, type: string) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { headers: { 'content-type': type } }))
  );

async function streamEnd(adapter: BackendAdapter, finish: string, done = 'data: [DONE]\n\n') {
  const chunk = (choice: object) =>
    `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, ...choice }] })}\n\n`;
  const body = chunk({ delta: { content: 'Half an' } }) + chunk({ finish_reason: finish }) + done;
  reply(body, 'text/event-stream');
  const chunks: IRStreamChunk[] = [];
  for await (const part of adapter.executeStream(request)) chunks.push(part);
  expect(chunks.filter((c) => c.type === 'done' || c.type === 'error')).toHaveLength(1);
  return chunks.at(-1);
}

async function response(adapter: BackendAdapter, finish: string) {
  const message = { role: 'assistant', content: 'Half an' };
  reply(
    JSON.stringify({
      id: 'x',
      model: 'm',
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      choices: [{ index: 0, message, finish_reason: finish }],
    }),
    'application/json'
  );
  return adapter.execute(request);
}

afterEach(() => vi.unstubAllGlobals());

describe.each(adapters)('%s', (_, create) => {
  it.each(['aborted', 'insufficient_system_resource', 'network_error', 'abort', 'ERROR'])(
    'ends a stream with the finish reason %s in a retryable error',
    async (finish) => {
      const error = {
        type: 'error',
        error: {
          code: 'STREAM_INTERRUPTED',
          message: expect.stringContaining(`"${finish}"`),
          details: { retryable: true, partialLength: 7 },
        },
      };
      expect(await streamEnd(create(), finish)).toMatchObject(error);
      expect(await streamEnd(create(), finish, '')).toMatchObject(error);
    }
  );

  it.each([
    ['aborted', 'error'],
    ['abort', 'cancelled'],
    ['model_context_window_exceeded', 'length'],
    ['content_filter', 'content_filter'],
    ['a_new_reason', 'stop'],
  ])('reports a response with %s as %s, with its text', async (finish, expected) => {
    const result = await response(create(), finish);
    expect(result.finishReason).toBe(expected);
    expect(JSON.stringify(result.message.content)).toContain('Half an');
  });

  it.each([
    ['stop', 'stop'],
    ['length', 'length'],
    ['content_filter', 'content_filter'],
    ['a_new_reason', 'stop'],
  ])('ends a stream with %s in done with %s', async (finish, expected) => {
    expect(await streamEnd(create(), finish)).toMatchObject({
      type: 'done',
      finishReason: expected,
    });
  });
});

it('maps the reasons that the providers document', () => {
  const documented = {
    stop: ['stop', 'repetition', '', null, undefined],
    length: ['length', 'model_length', 'model_context_window_exceeded'],
    tool_calls: ['tool_calls'],
    content_filter: ['content_filter', 'sensitive'],
    error: ['error', 'ERROR', 'insufficient_system_resource', 'aborted', 'network_error'],
    cancelled: ['abort'],
  };
  for (const [expected, reasons] of Object.entries(documented)) {
    expect(reasons.map(mapOpenAICompatFinishReason)).toEqual(reasons.map(() => expected));
  }
});
