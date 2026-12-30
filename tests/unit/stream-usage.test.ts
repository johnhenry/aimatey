/**
 * Token usage on the `done` chunk of adapters that read an OpenAI-style stream
 * (#341). Each provider's frames follow its own documentation.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AI21BackendAdapter,
  AnyscaleBackendAdapter,
  AzureOpenAIBackendAdapter,
  CerebrasBackendAdapter,
  CloudflareBackendAdapter,
  DashScopeBackendAdapter,
  DeepInfraBackendAdapter,
  MistralBackendAdapter,
  PerplexityBackendAdapter,
  TogetherAIBackendAdapter,
  XAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { openAIFrames, runStream } from './stream-failure-suite.js';

const { content, finish } = openAIFrames;
const config = { apiKey: 'k' };
const azure = (apiVersion?: string) => () =>
  new AzureOpenAIBackendAdapter({
    apiKey: 'k',
    resourceName: 'r',
    deploymentId: 'd',
    ...(apiVersion && { apiVersion }),
  });

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const wire = (prompt_tokens: number, completion_tokens: number) => ({
  prompt_tokens,
  completion_tokens,
  total_tokens: prompt_tokens + completion_tokens,
});
const usage = { promptTokens: 3, completionTokens: 4, totalTokens: 7 };
const DONE = 'data: [DONE]\n\n';

/** Whether the adapter asks for usage with `stream_options`. */
const adapters: Array<[string, () => BackendAdapter, boolean]> = [
  ['AI21', () => new AI21BackendAdapter(config), false],
  ['Anyscale', () => new AnyscaleBackendAdapter(config), false],
  ['Azure OpenAI', azure('2024-10-21'), true],
  ['Cerebras', () => new CerebrasBackendAdapter(config), false],
  ['Cloudflare', () => new CloudflareBackendAdapter({ ...config, accountId: 'a' }), true],
  ['DashScope', () => new DashScopeBackendAdapter(config), true],
  ['DeepInfra', () => new DeepInfraBackendAdapter(config), false],
  ['Mistral', () => new MistralBackendAdapter(config), false],
  ['Perplexity', () => new PerplexityBackendAdapter(config), false],
  ['Together AI', () => new TogetherAIBackendAdapter(config), false],
  ['xAI', () => new XAIBackendAdapter(config), true],
];

const sentBody = () => JSON.parse(vi.mocked(global.fetch).mock.calls[0]![1]!.body as string);

describe.each(adapters)('%s executeStream usage (#341)', (_, create, asks) => {
  afterEach(() => vi.restoreAllMocks());

  it('reports usage sent with the finish reason, and keeps text in the same chunk', async () => {
    const { chunks } = await runStream(create(), [
      content('Hel'),
      frame({
        choices: [{ index: 0, delta: { content: 'lo' }, finish_reason: 'stop' }],
        usage: wire(3, 4),
      }),
      DONE,
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({ usage, message: { content: 'Hello' } });
    expect(chunks.map((c) => c.sequence)).toEqual(chunks.map((_, i) => i));
  });

  it('reports usage sent after the finish reason in a chunk without choices', async () => {
    const { chunks } = await runStream(create(), [
      content('Hi'),
      finish,
      frame({ choices: [], usage: wire(3, 4) }),
      DONE,
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({ usage });
  });

  it(`${asks ? 'asks' : 'does not ask'} for usage with stream_options`, async () => {
    await runStream(create(), [finish, DONE]);
    expect(sentBody().stream_options).toEqual(asks ? { include_usage: true } : undefined);
  });

  it('has no usage field when the provider sent none', async () => {
    const { chunks } = await runStream(create(), [content('Hi'), finish, DONE]);
    expect(chunks.at(-1)).toMatchObject({ type: 'done' });
    expect(chunks.at(-1)).not.toHaveProperty('usage');
  });
});

describe('reading usage from a stream (#341)', () => {
  afterEach(() => vi.restoreAllMocks());
  const xai = () => new XAIBackendAdapter(config);

  it('takes the last value when every chunk has a running count', async () => {
    const { chunks } = await runStream(xai(), [
      frame({ choices: [{ index: 0, delta: { content: 'Hi' } }], usage: wire(3, 1) }),
      frame({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: wire(3, 2) }),
      frame({ choices: [], usage: wire(3, 4) }),
      DONE,
    ]);
    expect(chunks.at(-1)).toMatchObject({ type: 'done', usage });
  });

  it('gives one done chunk, with the first reason, when two chunks have one', async () => {
    const { chunks } = await runStream(xai(), [
      content('Hi'),
      finish.replace('"stop"', '"length"'),
      frame({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: wire(3, 4) }),
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({ finishReason: 'length', usage });
  });

  it.each([
    [{ prompt_tokens: 5, total_tokens: 5 }, 5, 0, 5],
    [{ prompt_tokens: 5 }, 5, 0, 5],
    [{ prompt_tokens: 5, total_tokens: 8 }, 5, 3, 8],
    [{ completion_tokens: 3, total_tokens: 8 }, 5, 3, 8],
  ])(
    'keeps usage without all three counts: %j',
    async (sent, promptTokens, completionTokens, totalTokens) => {
      const { chunks } = await runStream(xai(), [
        content('Hi'),
        finish,
        frame({ choices: [], usage: sent }),
        DONE,
      ]);
      expect(chunks.at(-1)).toMatchObject({
        usage: { promptTokens, completionTokens, totalTokens },
      });
    }
  );

  it('adds up the total when the provider leaves it out, and ignores null', async () => {
    const { chunks } = await runStream(xai(), [
      frame({
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 4 },
      }),
      frame({ choices: [], usage: null }),
    ]);
    expect(chunks.at(-1)).toMatchObject({ type: 'done', usage });
  });

  it('delivers done at [DONE], without waiting for the connection to close', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start: (c) => c.enqueue(encoder.encode(content('Hi') + finish + DONE)),
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
    const types: string[] = [];
    for await (const chunk of xai().executeStream({
      messages: [{ role: 'user', content: 'hi' }],
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    })) {
      types.push(chunk.type);
      if (chunk.type === 'done') break;
    }
    expect(types).toEqual(['start', 'content', 'done']);
  });

  it.each([
    [undefined, true],
    ['2024-02-15-preview', false],
    ['2024-06-01', false],
    ['2024-09-01-preview', true],
    ['2025-04-01-preview', true],
  ])('Azure OpenAI with api-version %s: asks for usage = %s', async (version, asks) => {
    await runStream(azure(version)(), [finish]);
    expect('stream_options' in sentBody()).toBe(asks);
  });
});

it.each([
  [undefined, '2024-10-21'],
  ['2024-02-15-preview', '2024-02-15-preview'],
])('Azure OpenAI with apiVersion %s asks for %s (#508)', async (version, sent) => {
  await runStream(azure(version)(), [finish]);
  const [url] = vi.mocked(globalThis.fetch).mock.calls[0]!;
  expect(new URL(String(url)).searchParams.get('api-version')).toBe(sent);
  vi.restoreAllMocks();
});
