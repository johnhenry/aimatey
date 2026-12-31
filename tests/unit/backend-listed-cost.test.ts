/**
 * The backend adapters estimate a cost with the prices of the model registry and the
 * model catalog, and keep none of their own.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { getModel, getProvider, recommendedModel } from '@johnhenry/aimatey-models';
import { clearModelPricingOverrides, overrideModelPricing } from '@johnhenry/aimatey-utils';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';
import {
  DEFAULT_AI21_MODELS,
  DEFAULT_ANTHROPIC_MODELS,
  DEFAULT_COHERE_MODELS,
  DEFAULT_GEMINI_MODELS,
  DEFAULT_MISTRAL_MODELS,
  DEFAULT_OPENAI_MODELS,
  estimateTokens,
} from '../../packages/backend/src/shared.js';
import { BACKEND_PRESETS } from '../../packages/cli/src/create-backend.js';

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

/** Each adapter and the provider in the catalog that has its prices, or what it always says. */
const PROVIDERS: Record<string, string | null | 0> = {
  AI21: 'ai21',
  AWSBedrock: 'aws-bedrock',
  Anthropic: 'anthropic',
  Anyscale: 'anyscale',
  AzureOpenAI: 'openai',
  Cerebras: 'cerebras',
  Cloudflare: 'cloudflare',
  Cohere: 'cohere',
  DashScope: null,
  DeepInfra: 'deepinfra',
  DeepSeek: 'deepseek',
  FireworksAI: 'fireworks',
  Gemini: 'gemini',
  GitHubModels: null,
  Groq: 'groq',
  HuggingFace: null,
  Inception: 'inception',
  LMStudio: 0,
  Mistral: 'mistral',
  Moonshot: 'moonshot',
  NVIDIA: null,
  Ollama: 0,
  OmniRoute: null,
  OpenAI: 'openai',
  OpenRouter: 'openrouter',
  Perplexity: 'perplexity',
  Replicate: null,
  SambaNova: 'sambanova',
  TogetherAI: 'together',
  XAI: 'xai',
};

describe('estimateCost of every backend adapter', () => {
  it('has a line for each adapter that can chat', () => {
    const names = Object.entries(backends)
      .filter(
        ([name, value]) =>
          /BackendAdapter$/.test(name) &&
          typeof value === 'function' &&
          'execute' in (value.prototype as object)
      )
      .map(([name]) => name.replace('BackendAdapter', ''));
    expect(names.sort()).toEqual(Object.keys(PROVIDERS).sort());
  });

  it.each(Object.entries(PROVIDERS))('%s', async (name, provider) => {
    const backend = adapter(name);
    const known =
      typeof provider === 'string'
        ? Object.values(getProvider(provider)?.models ?? {}).filter((model) => model.pricing)
        : [];
    for (const { id, pricing } of known) {
      // 'Hi' and the frame of a message; the same estimate of tokens for each model.
      const input = estimateTokens(request(id));
      expect(input).toBeGreaterThan(0);
      expect(await backend.estimateCost?.(request(id, 1000)), id).toBeCloseTo(
        (input * pricing!.inputPer1M + 1000 * pricing!.outputPer1M) / 1_000_000,
        12
      );
    }
    expect(await backend.estimateCost?.(request('no-such-model'))).toBe(
      typeof provider === 'string' ? null : provider
    );
  });

  it('sees that Gemini 3.8 Flash is cheaper than Claude Opus 5.6', async () => {
    const text = { ...request('', 1000), messages: [{ role: 'user', content: 'x'.repeat(4000) }] };
    const cost = async (name: string, model: string) =>
      (await adapter(name).estimateCost?.({
        ...(text as IRChatRequest),
        parameters: { model, maxTokens: 1000 },
      }))!;
    const opus = await cost('Anthropic', 'claude-opus-5-6');
    expect(opus).toBeGreaterThan(await cost('Gemini', 'gemini-3.8-flash'));
    expect(opus).toBeCloseTo(0.024, 3);
  });
});

describe('defaults and fallback lists have no retired model (#629)', () => {
  // The API of Inception ends as a whole (#637): no model of it could be a better default.
  const served = Object.keys(PROVIDERS).filter((name) => name !== 'Inception');

  it.each(served)('the default of %s', async (name) => {
    const sent = (await (adapter(name) as unknown as { fromIR(r: IRChatRequest): unknown }).fromIR({
      ...request(''),
      parameters: {},
    })) as Record<string, string | undefined>;
    // Gemini and Azure have it only in the URL
    const model = sent.model ?? sent.modelId ?? sent.version;
    expect(typeof model === 'string' || name === 'Gemini' || name === 'AzureOpenAI').toBe(true);
    const id = (model ?? 'gemini-3.6-flash').replace(/^global\./, '');
    const provider = { DashScope: 'dashscope', HuggingFace: 'huggingface', NVIDIA: 'nvidia' }[name];
    const listed = getModel(provider ?? (PROVIDERS[name] || name.toLowerCase()), id);
    expect(listed?.status, id).not.toBe('retired');
  });

  it.each(Object.entries(BACKEND_PRESETS))(
    'the default of `create-backend` for %s',
    (provider, { defaultModel }) => {
      const recommended = recommendedModel(provider);
      if (recommended && defaultModel) {
        expect(defaultModel).toBe(recommended.id);
        expect(recommended.status).not.toBe('retired');
      } else {
        // These run what the user has installed
        expect(['ollama', 'lmstudio', 'chrome-ai', 'node-llamacpp', 'apple']).toContain(provider);
      }
    }
  );

  it('the default of FireworksAI is the recommended model', () => {
    const { model } = adapter('FireworksAI').fromIR({ ...request(''), parameters: {} }) as {
      model: string;
    };
    expect(model).toBe(recommendedModel('fireworks')!.id);
  });

  it('Inception: no model is recommended, and the default is still a named one', () => {
    const models = Object.values(getProvider('inception')!.models);
    expect(models.map(({ status, retiresOn }) => [status, retiresOn])).toEqual(
      models.map(() => ['retired', '2026-12-28'])
    );
    expect(recommendedModel('inception')).toBeUndefined();
    const sent = adapter('Inception').fromIR({ ...request(''), parameters: {} });
    expect((sent as { model?: string }).model).toBe('mercury-3');
  });

  it.each([
    ['ai21', DEFAULT_AI21_MODELS],
    ['anthropic', DEFAULT_ANTHROPIC_MODELS],
    ['cohere', DEFAULT_COHERE_MODELS],
    ['gemini', DEFAULT_GEMINI_MODELS],
    ['mistral', DEFAULT_MISTRAL_MODELS],
    ['openai', DEFAULT_OPENAI_MODELS],
  ])('the list of %s', (provider, list) => {
    const ids = list.map(({ id }) => id);
    expect(ids.map((id) => getModel(provider, id)?.status)).not.toContain('retired');
    // And each is known, else nothing would tell that it was retired
    expect(ids.filter((id) => !getModel(provider, id))).toEqual([]);
    const recommended = Object.values(getProvider(provider)!.recommended);
    expect(ids).toEqual(expect.arrayContaining(recommended));
  });
});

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
    [
      'FireworksAI',
      'accounts/fireworks/models/deepseek-v4p1-flash',
      'fireworks',
      'accounts/fireworks/models/deepseek-v4p1-flash',
    ],
    [
      'FireworksAI',
      'accounts/fireworks/models/deepseek-v4p1-flash-1214',
      'fireworks',
      'accounts/fireworks/models/deepseek-v4p1-flash-1214',
    ],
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
    ['Mistral', 2.1],
    ['XAI', 6],
    ['OpenAI', getModel('openai', 'gpt-5.6-luna')!.pricing!.outputPer1M],
    ['Anthropic', 5],
    ['DeepSeek', 1.2],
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
