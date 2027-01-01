/**
 * Model registry tests
 *
 * The registry in aimatey-utils is the single source of truth for model
 * metadata. These tests cover lookup resolution (exact → alias → prefix
 * fallback), runtime registration precedence, pricing overrides, and reset
 * isolation.
 */

import { describe, it, expect, afterEach } from 'vitest';
import {
  getModelEntry,
  getModelPricingInfo,
  getModelContextWindow,
  getModelsByProvider,
  getModelEntriesByFamily,
  registerModels,
  overrideModelPricing,
  resetModelRegistry,
  MODEL_REGISTRY_SEED,
} from '@johnhenry/aimatey-utils';
import { CATALOG } from '@johnhenry/aimatey-models';

afterEach(() => {
  resetModelRegistry();
});

describe('getModelEntry', () => {
  it('resolves current-generation ids exactly', () => {
    expect(getModelEntry('gpt-5.1')?.provider).toBe('openai');
    expect(getModelEntry('claude-sonnet-4-5-20250929')?.provider).toBe('anthropic');
    expect(getModelEntry('gemini-3-pro')?.provider).toBe('gemini');
  });

  it('resolves aliases', () => {
    expect(getModelEntry('claude-sonnet-4-5')?.id).toBe('claude-sonnet-4-5-20250929');
    // Migrated 2026-09-03: mistral-large-2411 was retired 2026-05-31, so the
    // floating alias now points at the current Large.
    expect(getModelEntry('mistral-large-latest')?.id).toBe('mistral-large-4-0');
  });

  it('falls back to the longest matching prefix for unknown snapshots', () => {
    // A future dated snapshot of a known family resolves to the family entry
    const entry = getModelEntry('claude-sonnet-4-5-20991231');
    expect(entry?.id).toBe('claude-sonnet-4-5-20250929');

    expect(getModelEntry('gpt-5.1-2027-preview')?.family).toBe('gpt-5');
  });

  it('returns null for unknown and empty ids', () => {
    expect(getModelEntry('unknown-model-xyz')).toBeNull();
    expect(getModelEntry('')).toBeNull();
  });
});

describe('registerModels', () => {
  it('adds new models at runtime', () => {
    registerModels([
      {
        id: 'gpt-7-preview',
        provider: 'openai',
        family: 'gpt-7',
        pricing: { inputPer1M: 4.0, outputPer1M: 20.0 },
        contextWindow: 800000,
      },
    ]);

    expect(getModelEntry('gpt-7-preview')?.family).toBe('gpt-7');
    expect(getModelContextWindow('gpt-7-preview')).toBe(800000);
    expect(getModelPricingInfo('gpt-7-preview')).toEqual({ inputPer1M: 4.0, outputPer1M: 20.0 });
  });

  it('user entries take precedence over the seed', () => {
    registerModels([
      {
        id: 'gpt-5.1',
        provider: 'openai',
        family: 'gpt-5',
        pricing: { inputPer1M: 99, outputPer1M: 99 },
      },
    ]);

    expect(getModelPricingInfo('gpt-5.1')?.inputPer1M).toBe(99);
  });
});

describe('pricing overrides', () => {
  it('overrides win over entry pricing', () => {
    overrideModelPricing('gpt-5.1', { inputPer1M: 0.5, outputPer1M: 5 });
    expect(getModelPricingInfo('gpt-5.1')).toEqual({ inputPer1M: 0.5, outputPer1M: 5 });
  });
});

describe('reset isolation', () => {
  it('resetModelRegistry clears registrations and overrides', () => {
    registerModels([{ id: 'temp-model-abcdef', provider: 'test', family: 'temp' }]);
    overrideModelPricing('gpt-5.1', { inputPer1M: 1, outputPer1M: 1 });

    resetModelRegistry();

    expect(getModelEntry('temp-model-abcdef')).toBeNull();
    expect(getModelPricingInfo('gpt-5.1')?.inputPer1M).toBe(1.25);
  });
});

describe('2026-07 provider refresh', () => {
  it('resolves DeepSeek V4 models with vision and current pricing', () => {
    const flash = getModelEntry('deepseek-v4-flash');
    // Billed as deepseek-flash since its retirement, and vision moved to a dedicated model - see the
    // 2026-09-03 refresh block below. Context window is unchanged.
    expect(flash?.capabilities?.vision).toBe(false);
    expect(flash?.contextWindow).toBe(1000000);
    expect(flash?.pricing).toEqual({
      inputPer1M: 0.3,
      outputPer1M: 1.2,
      cachedInputPer1M: 0.006,
    });

    expect(getModelEntry('deepseek-v4-pro')?.pricing?.inputPer1M).toBe(1.32);
  });

  it('marks retired DeepSeek ids deprecated but priced', () => {
    const chat = getModelEntry('deepseek-chat');
    expect(chat?.deprecated).toBe(true);
    expect(chat?.pricing?.inputPer1M).toBe(0.27);
    expect(getModelEntry('deepseek-reasoner')?.deprecated).toBe(true);
  });

  it('resolves claude-sonnet-5 with 1M context', () => {
    const sonnet5 = getModelEntry('claude-sonnet-5');
    expect(sonnet5?.family).toBe('claude-5');
    expect(sonnet5?.contextWindow).toBe(1000000);
    expect(getModelContextWindow('claude-sonnet-5')).toBe(1000000);
  });

  it('resolves current Gemini and Grok generations', () => {
    expect(getModelEntry('gemini-3.5-flash')?.pricing?.inputPer1M).toBe(1.5);
    expect(getModelEntry('gemini-3.1-pro')?.id).toBe('gemini-3.1-pro-preview');
    expect(getModelEntry('grok-4.3')?.capabilities?.vision).toBe(true);
    // Alias resolution for the grok-4.20 variants
    expect(getModelEntry('grok-4.20-0309-non-reasoning')?.id).toBe('grok-4.20-0309-reasoning');
  });
});

describe('2026-07-23 provider refresh', () => {
  it('resolves the GPT-5.6 family with 1.05M context', () => {
    // Prices cut 2026-07-30 (terra/luna); sol read on 2026-12-25; context window
    // corrected to the documented 1,050,000 (= 922,000 input + 128,000 out).
    expect(getModelEntry('gpt-5.6-sol')?.pricing).toEqual({
      inputPer1M: 5.0,
      outputPer1M: 30.0,
      cachedInputPer1M: 0.5,
    });
    expect(getModelEntry('gpt-5.6-terra')?.contextWindow).toBe(1050000);
    expect(getModelEntry('gpt-5.6-luna')?.pricing?.inputPer1M).toBe(0.2);
    expect(getModelContextWindow('gpt-5.6-terra')).toBe(1050000);
  });

  it('marks the deprecated dated GPT-5/o3 snapshot family deprecated but priced', () => {
    expect(getModelEntry('gpt-5')?.deprecated).toBe(true);
    expect(getModelEntry('gpt-5-mini')?.deprecated).toBe(true);
    expect(getModelEntry('gpt-5-nano')?.deprecated).toBe(true);
    expect(getModelEntry('o3')?.deprecated).toBe(true);
    // o4-mini WAS confirmed deprecated on 2026-09-03: OpenAI's deprecations
    // table names the bare alias, announced 2026-04-22, shutdown 2026-10-23.
    // The 2026-07-23 pass could not confirm it and correctly left it alone.
    expect(getModelEntry('o4-mini')?.deprecated).toBe(true);
    expect(getModelEntry('o4-mini')?.pricing?.inputPer1M).toBe(1.1);
    expect(getModelEntry('gpt-5')?.pricing?.inputPer1M).toBe(1.25);
  });

  it('resolves Claude Opus 4.8 and Fable 5', () => {
    expect(getModelEntry('claude-opus-4-8')?.family).toBe('claude-4');
    expect(getModelEntry('claude-opus-4.8')?.id).toBe('claude-opus-4-8');
    expect(getModelEntry('claude-fable-5')?.family).toBe('claude-5');
  });

  it('resolves Grok 4.5 and Gemini 3.6 Flash / 3.5 Flash-Lite', () => {
    expect(getModelEntry('grok-4.5')?.family).toBe('grok');
    expect(getModelEntry('gemini-3.6-flash')?.family).toBe('gemini-3');
    expect(getModelEntry('gemini-3.5-flash-lite')?.family).toBe('gemini-3');
  });

  it('resolves Moonshot Kimi K3 as a new provider section', () => {
    const kimi = getModelEntry('kimi-k3');
    expect(kimi?.provider).toBe('moonshot');
    expect(kimi?.family).toBe('moonshot');
    expect(kimi?.contextWindow).toBe(1048576);
    // OpenRouter-listed alias resolves to the same entry
    expect(getModelEntry('moonshotai/kimi-k3')?.id).toBe('kimi-k3');
  });
});

describe('2026-09-03 provider refresh', () => {
  it('seeds the current Claude lineup, including the ids that previously fell through', () => {
    // Before this refresh, 'claude-fable-5-1' prefix-matched onto the
    // 'claude-fable-5' entry and billed cache reads at $1.00 instead of
    // $0.25 - a 4x overcount that looked like a successful resolution.
    expect(getModelEntry('claude-fable-5-1')?.id).toBe('claude-fable-5-1');
    expect(getModelEntry('claude-fable-5-1')?.pricing?.cachedInputPer1M).toBe(0.25);
    expect(getModelEntry('claude-fable-5')?.pricing?.cachedInputPer1M).toBe(1.0);

    expect(getModelEntry('claude-opus-5')?.family).toBe('claude-5');
    expect(getModelContextWindow('claude-opus-5')).toBe(1000000);
  });

  it('prices Claude Sonnet 5 at the $2/$10 that became standard', () => {
    // The file had bet on an increase to $3/$15 on 2026-09-01 that Anthropic
    // cancelled, over-pricing the mainstream Sonnet model by 50%.
    expect(getModelPricingInfo('claude-sonnet-5')).toEqual({
      inputPer1M: 2.0,
      outputPer1M: 10.0,
      cachedInputPer1M: 0.2,
    });
  });

  it('gives Claude Opus 4.8 its documented 1M context window', () => {
    expect(getModelContextWindow('claude-opus-4-8')).toBe(1000000);
    expect(getModelEntry('claude-opus-4.8')?.maxOutputTokens).toBe(128000);
    expect(getModelEntry('claude-opus-4-8')?.releaseDate).toBe('2026-05-28');
  });

  it('keeps DeepSeek image support on the only model that accepts images', () => {
    // Capability routing was previously picking a model that 400s on images.
    expect(getModelEntry('deepseek-v4-flash-vision-exp')?.capabilities?.vision).toBe(true);
    expect(getModelEntry('deepseek-v4-flash')?.capabilities?.vision).toBe(false);
    expect(getModelEntry('deepseek-v4-pro')?.capabilities?.vision).toBe(false);
  });

  it('migrates every Mistral -latest alias off a retired model', () => {
    expect(getModelEntry('mistral-medium-latest')?.id).toBe('mistral-medium-3-5');
    expect(getModelEntry('mistral-small-latest')?.id).toBe('mistral-small-2603');
    expect(getModelEntry('codestral-latest')?.id).toBe('codestral-2508');

    for (const id of [
      'mistral-large-2411',
      'mistral-medium-2505',
      'mistral-small-2501',
      'codestral-2501',
    ]) {
      const entry = getModelEntry(id);
      expect(entry?.deprecated, `${id} should be deprecated`).toBe(true);
      expect(entry?.pricing?.inputPer1M, `${id} should keep its price`).toBeTypeOf('number');
    }
  });

  it('corrects Grok 4.5 and seeds Grok 4.6', () => {
    // grok-4.5's context and pricing were placeholders copied from grok-4.3.
    expect(getModelContextWindow('grok-4.5')).toBe(500000);
    expect(getModelEntry('grok-4.5')?.pricing).toEqual({
      inputPer1M: 2.0,
      outputPer1M: 6.0,
      cachedInputPer1M: 0.3,
    });
    expect(getModelEntry('grok-4.6')?.contextWindow).toBe(500000);
    expect(getModelEntry('grok-3')?.deprecated).toBe(true);
  });

  it('corrects the Gemini Flash prices that were seeded as estimates', () => {
    expect(getModelEntry('gemini-3.5-flash-lite')?.pricing?.outputPer1M).toBe(2.5);
    expect(getModelEntry('gemini-3.8-flash')?.family).toBe('gemini-3');
    expect(getModelEntry('gemini-embedding-2-preview')?.id).toBe('gemini-embedding-2');
  });

  it('seeds the Moonshot K2 line without inventing release dates', () => {
    expect(getModelEntry('kimi-k2.6')?.provider).toBe('moonshot');
    expect(getModelEntry('moonshotai/kimi-k2.7-code')?.id).toBe('kimi-k2.7-code');
    // Moonshot publishes no release dates for active models; omitted, not guessed.
    expect(getModelEntry('kimi-k2.6')?.releaseDate).toBeUndefined();
  });
});

describe('seed data invariants', () => {
  it('every entry has the required identity fields', () => {
    for (const entry of MODEL_REGISTRY_SEED) {
      expect(entry.id, 'entry is missing an id').toBeTruthy();
      expect(entry.provider, `${entry.id} is missing a provider`).toBeTruthy();
      expect(entry.family, `${entry.id} is missing a family`).toBeTruthy();
    }
  });

  it('ids are unique', () => {
    const ids = MODEL_REGISTRY_SEED.map((entry) => entry.id);
    const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(duplicates, 'duplicate ids silently shadow each other in the index').toEqual([]);
  });

  it('aliases are unique and never collide with a canonical id', () => {
    // buildIndex() writes aliases into a Map, so a duplicate alias silently
    // resolves to whichever entry happens to come last in the seed.
    const ids = new Set(MODEL_REGISTRY_SEED.map((entry) => entry.id));
    const aliases = MODEL_REGISTRY_SEED.flatMap((entry) => [...(entry.aliases ?? [])]);

    const duplicates = aliases.filter((alias, i) => aliases.indexOf(alias) !== i);
    expect(duplicates, 'duplicate aliases resolve non-deterministically').toEqual([]);

    const collisions = aliases.filter((alias) => ids.has(alias));
    expect(collisions, 'an alias shadowed by a canonical id is dead weight').toEqual([]);
  });

  it('deprecated entries keep their pricing, because cost tracking needs it', () => {
    // This is the header's stated reason for never deleting an entry: a
    // deprecated model stripped of its prices makes historical usage
    // unpriceable, and getModelPricingInfo() would return null for it.
    const deprecated = MODEL_REGISTRY_SEED.filter((entry) => entry.deprecated);
    expect(deprecated.length).toBeGreaterThan(20);

    for (const entry of deprecated) {
      expect(entry.pricing, `${entry.id} lost its pricing`).toBeDefined();
      expect(getModelPricingInfo(entry.id), `${entry.id} prices to null`).not.toBeNull();
    }
  });

  it('every price is a finite, non-negative number', () => {
    for (const entry of MODEL_REGISTRY_SEED) {
      if (!entry.pricing) continue;
      const { inputPer1M, outputPer1M, cachedInputPer1M } = entry.pricing;
      for (const [label, value] of [
        ['inputPer1M', inputPer1M],
        ['outputPer1M', outputPer1M],
        ['cachedInputPer1M', cachedInputPer1M],
      ] as const) {
        if (value === undefined) continue;
        expect(Number.isFinite(value), `${entry.id}.${label} is not finite`).toBe(true);
        expect(value, `${entry.id}.${label} is negative`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('a cached-input rate is never more expensive than base input', () => {
    for (const entry of MODEL_REGISTRY_SEED) {
      const { inputPer1M, cachedInputPer1M } = entry.pricing ?? {};
      if (cachedInputPer1M === undefined || inputPer1M === undefined) continue;
      expect(cachedInputPer1M, `${entry.id} caches dearer than it reads`).toBeLessThanOrEqual(
        inputPer1M
      );
    }
  });

  it('embedding entries declare their output dimensions', () => {
    const embeddings = MODEL_REGISTRY_SEED.filter((entry) => entry.kind === 'embedding');
    expect(embeddings.length).toBeGreaterThan(0);
    for (const entry of embeddings) {
      expect(entry.embeddingDimensions, `${entry.id} has no dimensions`).toBeGreaterThan(0);
    }
  });
});

describe('queries', () => {
  it('lists models by provider and family', () => {
    const anthropic = getModelsByProvider('anthropic');
    expect(anthropic.length).toBeGreaterThan(3);
    expect(anthropic.every((entry) => entry.provider === 'anthropic')).toBe(true);

    const claude4 = getModelEntriesByFamily('claude-4');
    expect(claude4.some((entry) => entry.id.startsWith('claude-opus-4-5'))).toBe(true);
  });

  it('marks superseded models as deprecated but keeps their pricing', () => {
    const gpt4 = getModelEntry('gpt-4');
    expect(gpt4?.deprecated).toBe(true);
    expect(gpt4?.pricing?.inputPer1M).toBe(30.0);
  });
});

// #194: a smaller sibling without its own entry fell through the prefix
// match and was priced as the larger model
describe('small OpenAI variants have their own price (#194)', () => {
  it('gpt-4.1-nano is not priced as gpt-4.1', () => {
    expect(getModelEntry('gpt-4.1-nano')?.id).toBe('gpt-4.1-nano');
    expect(getModelPricingInfo('gpt-4.1-nano')).toEqual({
      inputPer1M: 0.1,
      outputPer1M: 0.4,
      cachedInputPer1M: 0.025,
    });
    expect(getModelPricingInfo('gpt-4.1')).toMatchObject({ inputPer1M: 2.0, outputPer1M: 8.0 });
  });

  it('gpt-5.4-mini and gpt-5.4-nano are not priced as gpt-5.4', () => {
    expect(getModelPricingInfo('gpt-5.4-mini')).toEqual({
      inputPer1M: 0.75,
      outputPer1M: 4.5,
      cachedInputPer1M: 0.075,
    });
    expect(getModelPricingInfo('gpt-5.4-nano')).toEqual({
      inputPer1M: 0.2,
      outputPer1M: 1.25,
      cachedInputPer1M: 0.02,
    });
    expect(getModelPricingInfo('gpt-5.4')).toMatchObject({ inputPer1M: 2.5, outputPer1M: 15.0 });
  });

  it('a dated snapshot of a small variant resolves to that variant', () => {
    expect(getModelEntry('gpt-4.1-nano-2025-04-14')?.id).toBe('gpt-4.1-nano');
    expect(getModelEntry('gpt-5.4-mini-2026-03-17')?.id).toBe('gpt-5.4-mini');
  });
});

// #194: these two had no entry and nothing to fall back to, so cost tracking
// could not price them
it.each(['o3-mini', 'gemini-2.5-pro', 'gemini-2.5-flash', 'grok-build-0.1'])(
  '%s is shut down, so it is deprecated here and retired in the catalog (#265)',
  (id) => {
    const entry = getModelEntry(id)!;
    expect(entry.deprecated).toBe(true);
    const provider = CATALOG.providers[entry.provider as 'openai']!;
    expect(provider.models[id]).toMatchObject({ status: 'retired', pricing: entry.pricing });
  }
);

describe('o3-mini and claude-opus-4-6 are priced (#194)', () => {
  it('o3-mini has its own price, not that of o3 or o4-mini', () => {
    expect(getModelEntry('o3-mini')?.id).toBe('o3-mini');
    expect(getModelPricingInfo('o3-mini')).toEqual({
      inputPer1M: 1.1,
      outputPer1M: 4.4,
      cachedInputPer1M: 0.55,
    });
    expect(getModelEntry('o3')?.id).toBe('o3');
  });

  it('claude-opus-4-6 is priced, under either spelling', () => {
    const pricing = { inputPer1M: 5.0, outputPer1M: 25.0, cachedInputPer1M: 0.5 };
    expect(getModelPricingInfo('claude-opus-4-6')).toEqual(pricing);
    expect(getModelPricingInfo('claude-opus-4.6')).toEqual(pricing);
    expect(getModelEntry('claude-opus-4-6')?.contextWindow).toBe(1000000);
  });

  it('a dated snapshot resolves to the same entry', () => {
    expect(getModelEntry('o3-mini-2025-01-31')?.id).toBe('o3-mini');
    expect(getModelEntry('claude-opus-4-6-20260205')?.id).toBe('claude-opus-4-6');
  });
});

describe('prefix fallback and size variants (#194)', () => {
  it.each([
    'gpt-4.1-lite',
    'gpt-5.5-mini',
    'gpt-5.5-nano-2027-01-01',
    'claude-sonnet-4-5-mini',
    'gemini-3.6-flash-lite',
    'gpt-4.1-literal',
  ])('%s has no entry and is not matched to a larger sibling', (id) => {
    expect(getModelEntry(id)).toBeNull();
    expect(getModelPricingInfo(id)).toBeNull();
  });

  it('still matches snapshots, including those of a small model with its own entry', () => {
    expect(getModelEntry('gpt-4o-2099-01-01')?.id).toBe('gpt-4o');
    expect(getModelEntry('gpt-4o-mini-2099-01-01')?.id).toBe('gpt-4o-mini');
    expect(getModelEntry('gpt-5.4-nano-2099-01-01')?.id).toBe('gpt-5.4-nano');
  });

  it('gpt-4o has the price it is billed at today', () => {
    expect(getModelPricingInfo('gpt-4o')).toEqual({
      inputPer1M: 2.5,
      outputPer1M: 10,
      cachedInputPer1M: 1.25,
    });
  });
});

describe('only a snapshot inherits an entry (#400)', () => {
  it.each([
    'claude-opus-5-9',
    'claude-opus-5.9',
    'claude-opus-5-10',
    'claude-opus-5-9-20270101',
    'grok-4.95',
    'gpt-5.2.1',
    'gemini-4-carbon-2',
    'claude-opus-5-fast',
    'gpt-4o-20',
    'gpt-4o-2099-13-01',
    'gpt-4o-128k',
  ])('%s has no entry, price or limit', (id) => {
    expect(getModelEntry(id)).toBeNull();
    expect(getModelPricingInfo(id)).toBeNull();
    expect(getModelContextWindow(id)).toBeNull();
  });

  it.each([
    '-20991231',
    '-2099-12-31',
    '-2099-12',
    '-12-2099',
    '-12-31',
    '-1231',
    '-9912',
    '-2099',
    '@20991231',
    '-latest',
    '-preview',
    '-preview-05-20',
    '-preview-2099-12-31',
    '-2099-12-31-preview',
  ])('claude-opus-5%s is a snapshot of claude-opus-5', (rest) => {
    expect(getModelEntry(`claude-opus-5${rest}`)?.id).toBe('claude-opus-5');
  });

  it('a version that the application registers has its snapshots too', () => {
    const pricing = { inputPer1M: 1, outputPer1M: 2 };
    registerModels([
      { id: 'claude-opus-5-9', provider: 'anthropic', family: 'claude-opus', pricing },
    ]);
    expect(getModelPricingInfo('claude-opus-5-9-20991231')).toEqual(pricing);
  });
});

describe('models that took the price of another model by prefix (#194)', () => {
  it.each([
    ['claude-fable-5-2', 8, 40, 0.2],
    ['claude-opus-5-6', 4, 20, 0.2],
    ['claude-sonnet-5-6', 2, 10, 0.1],
    ['claude-opus-5-5', 4, 20, 0.2],
    ['grok-4.7', 2, 6, 0.5],
    ['kimi-k3.1-pro', 2, 10, 0.2],
    ['kimi-k3.1-pro-highspeed', 4, 20, 0.2],
    ['kimi-k3.2-flash', 0.3, 1.2, 0.006],
    ['gpt-5.5-pro', 30, 180, undefined],
    ['gpt-5.5-cyber-preview', 12.5, 75, 1.25],
    ['gpt-5.3-codex', 1.75, 14, 0.175],
  ])('%s has its own price', (id, inputPer1M, outputPer1M, cachedInputPer1M) => {
    expect(getModelEntry(id)?.id).toBe(id);
    expect(getModelPricingInfo(id)).toEqual({
      inputPer1M,
      outputPer1M,
      ...(cachedInputPer1M && { cachedInputPer1M }),
    });
  });

  it.each([
    'gpt-5-pro',
    'o3-pro-2025-06-10',
    'o3-deep-research',
    'gpt-4o-transcribe',
    'gemini-3.8-flash-tts',
    'gemini-2.5-flash-preview-tts',
    'gemini-2.5-pro-preview-tts',
    'gemini-2.5-flash-image',
    'mistral-large-2407',
    'mistral-large-2402',
    'mistral-large-3',
    'mistral-large-5',
  ])('%s has no entry, so it has no price', (id) => {
    expect(getModelPricingInfo(id)).toBeNull();
  });

  it.each(['kimi-k3.2-flash', 'kimi-k3.1-pro-highspeed', 'kimi-k2.7-code-highspeed'])(
    'moonshotai/%s is that model',
    (id) => {
      expect(getModelEntry(`moonshotai/${id}`)?.id).toBe(id);
    }
  );

  it('the old names of DeepSeek Flash have its price', () => {
    const price = getModelPricingInfo('deepseek-flash');
    expect(price).toEqual({ inputPer1M: 0.3, outputPer1M: 1.2, cachedInputPer1M: 0.006 });
    expect(getModelPricingInfo('deepseek-v4-flash')).toEqual(price);
    expect(getModelPricingInfo('deepseek-v4-flash-vision-exp')).toEqual(price);
  });
});
