/**
 * The backend adapters estimate a cost with the prices of the model registry and the
 * model catalog, and keep none of their own.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { getModel } from '@johnhenry/aimatey-models';
import { clearModelPricingOverrides, overrideModelPricing } from '@johnhenry/aimatey-utils';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';

const config = {
  apiKey: 'test-key',
  accountId: 'account',
  region: 'us-east-1',
  accessKeyId: 'id',
  secretAccessKey: 'secret',
  resourceName: 'resource',
  deploymentId: 'gpt-4o',
};

const adapter = (name: string): BackendAdapter =>
  new (backends as unknown as Record<string, new (c: typeof config) => BackendAdapter>)[
    `${name}BackendAdapter`
  ]!(config);

/** One token of input is lost in the rounding here, so the estimate is about the output. */
const request = (model: string, maxTokens: number | undefined = 1_000_000): IRChatRequest => ({
  messages: [{ role: 'user', content: 'Hi' }],
  parameters: { model, maxTokens },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
});

afterEach(clearModelPricingOverrides);

describe('estimateCost of the backend adapters', () => {
  it.each([
    ['AI21', 'jamba-mini', 'ai21', 'jamba-mini'],
    ['AWSBedrock', 'anthropic.claude-opus-5-6', 'aws-bedrock', 'anthropic.claude-opus-5-6'],
    ['AWSBedrock', 'global.anthropic.claude-opus-5-6', 'aws-bedrock', 'anthropic.claude-opus-5-6'],
    ['AzureOpenAI', 'gpt-5.6-sol', 'openai', 'gpt-5.6-sol'],
    ['AzureOpenAI', 'gpt-5.6-terra', 'openai', 'gpt-5.6-terra'],
    ['AzureOpenAI', 'gpt-6-luna', 'openai', 'gpt-6-luna'],
    ['Cerebras', 'gpt-oss-120b', 'cerebras', 'gpt-oss-120b'],
    ['DeepInfra', 'deepseek-ai/DeepSeek-V3', 'deepinfra', 'deepseek-ai/DeepSeek-V3'],
    ['Gemini', 'gemini-3.8-flash', 'gemini', 'gemini-3.8-flash'],
    ['Gemini', 'gemini-4-carbon', 'gemini', 'gemini-4-carbon'],
    ['Groq', 'openai/gpt-oss-120b', 'groq', 'openai/gpt-oss-120b'],
    ['Inception', 'mercury-3', 'inception', 'mercury-3'],
    ['Mistral', 'mistral-large-4-0', 'mistral', 'mistral-large-4-0'],
    ['Moonshot', 'kimi-k3', 'moonshot', 'kimi-k3'],
    ['OpenRouter', 'openai/gpt-4o', 'openrouter', 'openai/gpt-4o'],
    ['SambaNova', 'gpt-oss-120b', 'sambanova', 'gpt-oss-120b'],
    ['XAI', 'grok-4.7', 'xai', 'grok-4.7'],
  ])('%s: %s costs what the catalog says', async (name, model, provider, id) => {
    const price = getModel(provider, id)?.pricing?.outputPer1M;
    expect(price).toBeGreaterThan(0);
    expect(await adapter(name).estimateCost?.(request(model))).toBeCloseTo(price!, 3);
  });

  it.each([
    ['Anyscale', 'meta-llama/Llama-2-70b-chat-hf'],
    ['AWSBedrock', 'us.anthropic.claude-opus-5-6'],
    ['Cloudflare', '@cf/meta/llama-3.1-8b-instruct'],
    ['Cohere', 'command-r'],
    // Its prices depend on the length of the request and the region.
    ['DashScope', 'qwen3.7-flash'],
    ['FireworksAI', 'accounts/fireworks/models/deepseek-v3'],
    ['Groq', 'unknown'],
    ['HuggingFace', 'Qwen/Qwen3.5-9B'],
    ['Mistral', 'unknown'],
    ['Perplexity', 'sonar'],
    ['TogetherAI', 'deepseek-ai/DeepSeek-V4-Pro'],
    // Known, but the price is that of another provider.
    ['Groq', 'gpt-4o'],
  ])('%s: %s has no estimate, because no price is known', async (name, model) => {
    expect(await adapter(name).estimateCost?.(request(model))).toBeNull();
  });

  it('knows the name that Azure has for GPT-3.5', async () => {
    expect(await adapter('AzureOpenAI').estimateCost?.(request('gpt-35-turbo'))).toBeCloseTo(
      1.5,
      3
    );
  });

  it.each([
    ['Mistral', 0.3],
    ['XAI', 6],
    // The defaults of these adapters have no known price.
    ['OpenRouter', null],
    ['Perplexity', null],
  ])('%s: a request without a model costs what its default model does', async (name, price) => {
    const backend = adapter(name);
    const unnamed = { ...request(''), parameters: { maxTokens: 1_000_000 } };
    const sent = (backend.fromIR(unnamed) as { model: string }).model;
    const cost = await backend.estimateCost?.(unnamed);
    expect(cost).toEqual(await backend.estimateCost?.(request(sent)));
    if (price === null) {
      expect(cost).toBeNull();
    } else {
      expect(cost).toBeCloseTo(price, 3);
    }
  });

  it('Gemini: a request without a model costs what its default model does', async () => {
    const unnamed = { ...request(''), parameters: { maxTokens: 1_000_000 } };
    const cost = await adapter('Gemini').estimateCost?.(unnamed);
    expect(cost).toBeCloseTo(getModel('gemini', 'gemini-3.6-flash')!.pricing!.outputPer1M, 3);
  });

  it('expects 1024 tokens when the request does not limit the output', async () => {
    const cost = await adapter('Mistral').estimateCost?.({
      ...request('mistral-large-4-0'),
      parameters: { model: 'mistral-large-4-0' },
    });
    expect(cost).toBeCloseTo((1024 * 2.1) / 1_000_000, 5);
  });

  it.each(['gpt-oss-120b', 'unknown', 'gpt-4o'])(
    'uses the price that the application set for %s',
    async (model) => {
      overrideModelPricing(model, { inputPer1M: 1, outputPer1M: 7 });
      expect(await adapter('Cerebras').estimateCost?.(request(model))).toBeCloseTo(7, 3);
    }
  );

  it('no adapter has a price table of its own', () => {
    const folder = new URL('../../packages/backend/src/providers/', import.meta.url);
    const own = readdirSync(folder).filter((file) =>
      /\binput(?:Per1M)?: ?[\d.]+,|1_000_000\) \* [\d.]/.test(
        readFileSync(new URL(file, folder), 'utf8')
      )
    );
    expect(own).toEqual([]);
  });
});
