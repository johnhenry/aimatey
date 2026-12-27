/** The part of the prompt that a provider read from its cache, in every backend (#541). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { calculateCost } from '@johnhenry/aimatey-middleware';
import type { BackendAdapter, IRChatRequest, IRUsage } from '@johnhenry/aimatey-types';

const config = {
  apiKey: 'k',
  accountId: 'a',
  resourceName: 'r',
  deploymentId: 'd',
  baseURL: 'https://api.example.test',
};
/** Those with a format of their own. */
const others = /^(Anthropic|AWSBedrock|Cohere|Gemini|Ollama|Replicate)/;
const adapters = Object.entries(backends)
  .filter(([name]) => name.endsWith('BackendAdapter') && !others.test(name))
  .map(([name, Adapter]) => {
    const Class = Adapter as unknown as new (c: object) => BackendAdapter;
    return [name, new Class(config)] as const;
  })
  // Those for decisions only do not chat
  .filter(([, adapter]) => 'fromIR' in adapter);

const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'Hi' }],
  parameters: { model: 'm', maxTokens: 9 },
  metadata: { requestId: 'r', timestamp: 0 },
};
const plain = { prompt_tokens: 160, completion_tokens: 5, total_tokens: 165 };
const cached = {
  ...plain,
  prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 50 },
};
const inIR = { promptTokens: 160, completionTokens: 5, totalTokens: 165 };

afterEach(() => vi.restoreAllMocks());

const sse = (chunks: object[]) =>
  new Response(
    [...chunks.map((c) => JSON.stringify(c)), '[DONE]'].map((c) => `data: ${c}\n\n`).join(''),
    {
      headers: { 'content-type': 'text/event-stream' },
    }
  );

/** A provider with OpenAI's format. */
function provider(usage: object): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) => {
    const base = { id: 'c', created: 1, model: 'm' };
    const message = { role: 'assistant', content: 'Hi' };
    return Promise.resolve(
      JSON.parse(String(init!.body)).stream
        ? sse([
            { ...base, choices: [{ index: 0, delta: message, finish_reason: null }] },
            { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage },
          ])
        : Response.json({ ...base, choices: [{ index: 0, message, finish_reason: 'stop' }], usage })
    );
  });
}

async function usagesOf(backend: BackendAdapter): Promise<(IRUsage | undefined)[]> {
  let streamed: IRUsage | undefined;
  for await (const chunk of backend.executeStream!(request)) {
    if (chunk.type === 'error') throw new Error(chunk.error.message);
    if (chunk.type === 'done') streamed = chunk.usage as IRUsage;
  }
  return [(await backend.execute(request)).usage, streamed];
}

it('knows the backends', () => {
  expect(adapters.length).toBeGreaterThan(20);
});

describe.each(adapters)('%s', (_, backend) => {
  it('has the numbers in the answer and at the end of a stream', async () => {
    provider(cached);
    const details = { cache_read_input_tokens: 100, cache_creation_input_tokens: 50 };
    expect(await usagesOf(backend)).toEqual([
      { ...inIR, details },
      { ...inIR, details },
    ]);
  });

  it.each([plain, { ...plain, prompt_tokens_details: null }])('has none: %j', async (usage) => {
    provider(usage);
    expect(await usagesOf(backend)).toEqual([inIR, inIR]);
  });
});

it('DashScope has a name of its own, and no number is below 0', async () => {
  provider({
    ...plain,
    prompt_tokens_details: { cached_tokens: -5, cache_creation_input_tokens: 50 },
  });
  const usage = {
    ...inIR,
    details: { cache_read_input_tokens: 0, cache_creation_input_tokens: 50 },
  };
  expect(await usagesOf(new backends.DashScopeBackendAdapter(config))).toEqual([usage, usage]);
});

it.each([
  ['moonshot-backend', 'kimi-k3.1-pro', 1],
  ['deepseek-backend', 'deepseek-flash', 1],
  ['openai-backend', 'gpt-5.5', 1],
  ['openai-backend', 'gpt-4o', 1],
  // Azure's name of GPT-3.5
  ['azure-openai-backend', 'gpt-35-turbo', 1],
  ['groq-backend', 'openai/gpt-oss-120b', 1],
  ['openai-backend', 'gpt-5.6', 1.25],
  ['openrouter-backend', 'openai/gpt-6-luna', 1.25],
  ['openrouter-backend', 'anthropic/claude-sonnet-5-6', 1.25],
  ['anthropic-backend', 'my-alias', 1.25],
])('writing to the cache, %s with %s: %d times the input', (name, model, factor) => {
  const usage = {
    promptTokens: 1_000_000,
    completionTokens: 0,
    totalTokens: 1_000_000,
    details: { cache_creation_input_tokens: 1_000_000 },
  };
  const cost = (more: object = {}) =>
    calculateCost(usage, name, model, {
      models: [{ model, pricing: { inputCostPer1M: 10, outputCostPer1M: 1, ...more } }],
    }).inputCost;
  expect(cost()).toBeCloseTo(10 * factor);
  expect(cost({ cacheWriteCostPer1M: 3 })).toBeCloseTo(3);
});

it('Gemini', async () => {
  const usageMetadata = {
    promptTokenCount: 160,
    candidatesTokenCount: 5,
    totalTokenCount: 165,
    cachedContentTokenCount: 100,
  };
  const content = { role: 'model', parts: [{ text: 'Hi' }] };
  const answer = { candidates: [{ content, finishReason: 'STOP' }], usageMetadata };
  vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
    Promise.resolve(/stream/i.test(String(url)) ? sse([answer]) : Response.json(answer))
  );
  const usage = { ...inIR, details: { cache_read_input_tokens: 100 } };
  expect(await usagesOf(new backends.GeminiBackendAdapter(config))).toEqual([usage, usage]);
});

it('reach the client, in its format', async () => {
  provider(cached);
  const backend = new backends.OpenAIBackendAdapter(config);
  const messages = [{ role: 'user' as const, content: 'Hi' }];
  const openai = await new Bridge(new OpenAIFrontendAdapter(), backend).chat({
    model: 'm',
    messages,
  });
  expect(openai.usage).toEqual(cached);
  const anthropic = await new Bridge(new AnthropicFrontendAdapter(), backend).chat({
    model: 'm',
    max_tokens: 9,
    messages,
  });
  expect(anthropic.usage).toEqual({
    input_tokens: 10,
    cache_read_input_tokens: 100,
    cache_creation_input_tokens: 50,
    output_tokens: 5,
  });
});

it('the cost of cached input is its own price', async () => {
  provider({
    prompt_tokens: 1_000_000,
    completion_tokens: 0,
    total_tokens: 1_000_000,
    prompt_tokens_details: { cached_tokens: 600_000 },
  });
  const { usage } = await new backends.OpenAIBackendAdapter(config).execute(request);
  const pricing = { inputCostPer1M: 10, outputCostPer1M: 1, cachedInputCostPer1M: 1 };
  const { inputCost } = calculateCost(usage!, 'openai-backend', 'm', {
    models: [{ model: 'm', pricing }],
  });
  expect(inputCost).toBeCloseTo(4 + 0.6);
});
