/**
 * @johnhenry/aimatey-models: helpers, generator core and checks.
 */
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CATALOG,
  getProvider,
  getModel,
  recommendedModel,
  successorOf,
  isDeprecated,
  mergeLiveModels,
  limitsFor,
} from '../../packages/aimatey-models/src/index.js';
// @ts-expect-error plain ESM script, no types
import {
  buildCatalog,
  diffCatalogs,
  checkCatalog,
  fromOpenRouter,
  statusFromDates,
  liveSnapshot,
} from '../../packages/aimatey-models/scripts/lib.mjs';
import overrides from '../../packages/aimatey-models/data/overrides.json';
import catalogJson from '../../packages/aimatey-models/data/catalog.json';
import snapshotJson from '../../packages/aimatey-models/data/live-snapshot.json';

const NOW = Date.parse('2026-10-20T12:00:00Z');

describe('shipped catalog', () => {
  it('data/catalog.json and the generated TS module are the same data', () => {
    // `CATALOG` has the prices of today, the file those before a `priceChange`.
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    expect(CATALOG).toEqual(catalogJson);
    vi.restoreAllMocks();
  });

  it('is what the generator produces from overrides.json and live-snapshot.json (#235)', () => {
    const { catalog } = buildCatalog({
      overrides,
      live: snapshotJson.live,
      openrouter: snapshotJson.openrouter,
      now: Date.parse(snapshotJson.fetchedOn),
    });
    // As text: key order counts too.
    expect(JSON.stringify(catalog, null, 2)).toBe(JSON.stringify(catalogJson, null, 2));
  });

  it('recommends the Claude 5 family for Anthropic', () => {
    expect(recommendedModel('anthropic', 'default')?.id).toBe('claude-sonnet-5-6');
    expect(recommendedModel('anthropic', 'best')?.id).toBe('claude-opus-5-6');
    expect(recommendedModel('anthropic', 'fast')?.id).toBe('claude-haiku-5-5');
  });

  it('recommends Mistral Large 4, and the Claude 5.6 models for OpenRouter (#265)', () => {
    expect(recommendedModel('mistral', 'default')?.id).toBe('mistral-large-4-0');
    expect(recommendedModel('mistral', 'best')?.id).toBe('mistral-large-4-0');
    expect(getModel('mistral', 'mistral-medium-3-5')).toMatchObject({
      status: 'deprecated',
      retiresOn: '2027-04-30',
      successor: 'mistral-large-4-0',
    });
    expect(recommendedModel('openrouter', 'default')?.id).toBe('anthropic/claude-sonnet-5.6');
    expect(recommendedModel('openrouter', 'best')?.id).toBe('anthropic/claude-opus-5.6');
    // Bedrock has no regional profiles for 5.6 yet
    expect(recommendedModel('aws-bedrock', 'default')?.id).toBe('anthropic.claude-sonnet-5-5');
  });

  it('marks the models Anthropic lists as legacy, with their successors (#265)', () => {
    // Read from each model's page under https://platform.claude.com/docs/en/models/ on 2026-12-23.
    const successors = {
      'claude-sonnet-5-5': 'claude-sonnet-5-6',
      'claude-opus-5-5': 'claude-opus-5-6',
      'claude-fable-5-1': 'claude-fable-5-2',
    };
    for (const [id, successor] of Object.entries(successors)) {
      expect(getModel('anthropic', id), id).toMatchObject({ status: 'legacy', successor });
      expect(isDeprecated(id), id).toBe(false); // still served
    }
    expect(getModel('anthropic', 'claude-fable-5-1')?.notes).not.toMatch(/most capable/i);
  });

  it('has the Anthropic models released after 5.5 / 5.1, at the published prices (#265)', () => {
    // Read from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-24.
    const expected = {
      'claude-fable-5-2': { inputPer1M: 8, outputPer1M: 40, cachedInputPer1M: 0.2 },
      'claude-opus-5-6': { inputPer1M: 4, outputPer1M: 20, cachedInputPer1M: 0.2 },
      'claude-sonnet-5-6': { inputPer1M: 2, outputPer1M: 10, cachedInputPer1M: 0.1 },
    };
    for (const [id, pricing] of Object.entries(expected)) {
      const model = getModel('anthropic', id);
      expect(model, id).toBeDefined();
      expect(model?.status).toBe('current');
      expect(model?.pricing).toEqual(pricing);
      expect(model?.pricingAsOf).toBe('2026-12-24');
      expect(model?.contextWindow).toBe(1000000);
      expect(model?.maxOutputTokens).toBe(128000);
      expect(model?.capabilities?.tools).toBe(true);
    }
  });

  it('has the same Claude models on Bedrock and OpenRouter, with cache prices (#265)', () => {
    for (const [name, inputPer1M, outputPer1M, cachedInputPer1M] of [
      ['fable-5.2', 8, 40, 0.2],
      ['opus-5.6', 4, 20, 0.2],
      ['sonnet-5.6', 2, 10, 0.1],
    ] as const) {
      const pricing = { inputPer1M, outputPer1M, cachedInputPer1M };
      expect(getModel('openrouter', `anthropic/claude-${name}`)?.pricing).toEqual(pricing);
      const bedrockId = `anthropic.claude-${name.replace('.', '-')}`;
      expect(getModel('aws-bedrock', bedrockId)?.pricing).toEqual(pricing);
    }
  });

  it('has the Groq prices published on 2026-12-24 (#265)', () => {
    expect(getModel('groq', 'openai/gpt-oss-120b')?.pricing).toEqual({
      inputPer1M: 0.33,
      outputPer1M: 0.71,
    });
    expect(getModel('groq', 'openai/gpt-oss-20b')?.pricing).toEqual({
      inputPer1M: 0.17,
      outputPer1M: 0.36,
    });
  });

  it('says that GitHub Models is retired instead of pointing at a live list (#203)', () => {
    const provider = getProvider('github-models');
    expect(provider?.notes).toMatch(/retired on 2026-07-30/);
    expect(provider?.notes).not.toMatch(/live list/);
    expect(provider?.verifiedOn).toBe('2026-12-23');
    expect(provider?.sources).toEqual(['https://docs.github.com/en/github-models']);
    expect(Object.keys(provider?.models ?? {})).toEqual([]);
    expect(provider?.recommended).toEqual({});
  });

  it('passes its own staleness and completeness checks', () => {
    const { errors } = checkCatalog(CATALOG, { now: NOW });
    expect(errors).toEqual([]);
  });

  it('every current priced model carries pricingAsOf', () => {
    for (const p of Object.values(CATALOG.providers))
      for (const m of Object.values(p.models))
        if (m.status === 'current' && m.pricing)
          expect(m.pricingAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('helpers', () => {
  it('has the models of 2026-12 that the registry has (#400)', () => {
    const models: Record<string, string[]> = {
      openai: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra'],
      gemini: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium'],
      mistral: ['mistral-5-flash', 'mistral-5-nano'],
      moonshot: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3.2-flash'],
    };
    for (const [provider, ids] of Object.entries(models)) {
      for (const id of ids) expect(getModel(provider, id)?.pricing, id).toBeDefined();
    }
    expect(successorOf('gpt-6-sol')).toBe('gpt-6.2-sol');
    expect(successorOf('gpt-6-astra')).toBe('gpt-6.3-astra');
    expect(successorOf('gemini-3.6-flash')).toBe('gemini-helium');
    expect(successorOf('kimi-k2.6')).toBe('kimi-k3.1-pro');
  });

  it('successorOf follows the chain to a current model', () => {
    expect(successorOf('claude-opus-4-1-20250805')).toBe('claude-opus-5-6');
    expect(successorOf('gpt-4o-mini')).toBe('gpt-6-luna');
    expect(successorOf('claude-sonnet-5-5')).toBe('claude-sonnet-5-6');
    expect(successorOf('claude-sonnet-5-6')).toBeUndefined();
    expect(successorOf('no-such-model')).toBeUndefined();
  });

  it('successorOf can be scoped to a provider', () => {
    expect(successorOf('gpt-4o', 'openai')).toBe('gpt-6-luna');
    expect(successorOf('gpt-4o', 'anthropic')).toBeUndefined();
  });

  it('isDeprecated is true for deprecated and retired, false for current/legacy/unknown', () => {
    expect(isDeprecated('claude-sonnet-4-5-20250929')).toBe(true);
    expect(isDeprecated('claude-3-haiku-20240307')).toBe(true);
    expect(isDeprecated('claude-sonnet-5-6')).toBe(false);
    expect(isDeprecated('claude-sonnet-4-6')).toBe(false); // legacy, still served
    expect(isDeprecated('not-in-catalog')).toBe(false);
  });

  it('limitsFor reads model, then provider limits', () => {
    expect(limitsFor('openai', 'gpt-6.1-sol')).toMatchObject({
      maxTools: 128,
      contextTokens: 1050000,
    });
    expect(limitsFor('chrome-ai', 'gemini-nano')).toMatchObject({ contextTokens: 4096 });
    expect(limitsFor('anthropic', 'claude-sonnet-5-5').maxTools).toBeUndefined();
    expect(limitsFor('openai', 'unknown-model')).toEqual({ maxTools: 128 });
    // The documented maximum of xAI (#203).
    // OpenRouter names no maximum (#203)
    expect(limitsFor('openrouter').maxTools).toBeUndefined();
    expect(limitsFor('xai', 'grok-4.7')).toMatchObject({ maxTools: 1000 });
  });
});

describe('mergeLiveModels', () => {
  const entries = Object.values(getProvider('anthropic')!.models);
  const rec = getProvider('anthropic')!.recommended;
  const live = (ids: string[]) => ({
    models: ids.map((id) => ({ id, name: id })),
    source: 'remote' as const,
    fetchedAt: 1,
    isComplete: true,
  });

  it('live is authoritative for availability', () => {
    const out = mergeLiveModels(entries, live(['claude-sonnet-5-6', 'claude-opus-5-6']), {
      recommended: rec,
    });
    expect(out.map((m) => m.id)).toEqual(['claude-sonnet-5-6', 'claude-opus-5-6']);
    expect(out.every((m) => m.available)).toBe(true);
  });

  it('catalog supplies metadata and recommended roles; default sorts first', () => {
    const out = mergeLiveModels(entries, live(['claude-opus-5-6', 'claude-sonnet-5-6']), {
      recommended: rec,
    });
    expect(out[0]).toMatchObject({
      id: 'claude-sonnet-5-6',
      recommended: ['default'],
      status: 'current',
      inCatalog: true,
    });
    expect(out[0].contextWindow).toBe(1000000);
  });

  it('models missing from the catalog are kept, flagged inCatalog:false', () => {
    const out = mergeLiveModels(entries, live(['claude-brand-new-9']), { recommended: rec });
    expect(out).toEqual([
      expect.objectContaining({ id: 'claude-brand-new-9', inCatalog: false, available: true }),
    ]);
    expect(out[0].status).toBeUndefined();
  });

  it('orders current, uncatalogued, legacy, deprecated, retired', () => {
    const out = mergeLiveModels(
      entries,
      live([
        'claude-3-haiku-20240307',
        'claude-opus-4-5-20251101',
        'claude-sonnet-4-6',
        'zzz-new',
        'claude-haiku-5-5',
      ]),
      { recommended: rec }
    );
    expect(out.map((m) => m.id)).toEqual([
      'claude-haiku-5-5',
      'zzz-new',
      'claude-sonnet-4-6',
      'claude-opus-4-5-20251101',
      'claude-3-haiku-20240307',
    ]);
  });

  it('strips Gemini-style models/ prefixes', () => {
    const g = Object.values(getProvider('gemini')!.models);
    const out = mergeLiveModels(g, live(['models/gemini-3.8-flash']));
    expect(out[0]).toMatchObject({ id: 'gemini-3.8-flash', inCatalog: true });
  });

  it('includeUnavailable adds catalog-only models flagged available:false', () => {
    const out = mergeLiveModels(entries, live(['claude-sonnet-5-5']), {
      recommended: rec,
      includeUnavailable: true,
    });
    const missing = out.find((m) => m.id === 'claude-opus-5-5');
    expect(missing).toMatchObject({ available: false, inCatalog: true });
  });
});

describe('generator core', () => {
  const ov = {
    providers: {
      acme: {
        label: 'Acme',
        verifiedOn: '2026-10-01',
        recommended: { default: 'a-1' },
        modelDefaults: { capabilities: { tools: true }, pricingAsOf: '2026-10-01' },
        models: {
          'a-1': {
            name: 'A1',
            family: 'a',
            status: 'current',
            pricing: { inputPer1M: 1, outputPer1M: 2 },
          },
          'a-old': {
            name: 'Old',
            family: 'a',
            status: 'current',
            deprecatedOn: '2026-09-01',
            retiresOn: '2026-10-10',
            successor: 'a-1',
          },
          'a-dep': {
            name: 'Dep',
            family: 'a',
            status: 'legacy',
            deprecatedOn: '2026-10-01',
            successor: 'a-1',
          },
        },
      },
    },
  };

  it('promotes status from dates', () => {
    const { catalog } = buildCatalog({ overrides: ov, now: NOW });
    expect(catalog.providers.acme.models['a-old'].status).toBe('retired');
    expect(catalog.providers.acme.models['a-dep'].status).toBe('deprecated');
    expect(statusFromDates({ status: 'current' }, '2026-10-20')).toBe('current');
  });

  it('adds live-only models as current + needsReview, and reports current models missing from live', () => {
    const { catalog, report } = buildCatalog({
      overrides: ov,
      live: { acme: [{ id: 'models/a-2', name: 'A2' }] },
      now: NOW,
    });
    expect(catalog.providers.acme.models['a-2']).toMatchObject({
      status: 'current',
      source: 'live',
    });
    expect(report.needsReview).toEqual(['acme/a-2']);
    expect(report.missingFromLive).toContain('acme/a-1');
  });

  it('overrides always win over OpenRouter; gaps are filled and dated', () => {
    const orRow = {
      id: 'acme/a-1',
      context_length: 5000,
      top_provider: { context_length: 5000, max_completion_tokens: 900 },
      pricing: { prompt: '0.000009', completion: '0.00002' },
      supported_parameters: ['tools'],
      architecture: { input_modalities: ['text', 'image'] },
    };
    const ov2 = JSON.parse(JSON.stringify(ov));
    ov2.providers.acme.models['a-1'].contextWindow = 777;
    const { catalog, report } = buildCatalog({ overrides: ov2, openrouter: [orRow], now: NOW });
    // acme is not a mapped vendor, so nothing is applied
    expect(catalog.providers.acme.models['a-1'].contextWindow).toBe(777);
    expect(report.filledFromOpenRouter).toEqual([]);
  });

  it('fills missing pricing/context from OpenRouter for mapped vendors and reports drift without applying it', () => {
    const ov3 = {
      providers: {
        openai: {
          label: 'OpenAI',
          verifiedOn: '2026-10-01',
          recommended: {},
          models: {
            'gpt-x': { name: 'X', family: 'g', status: 'current' },
            'gpt-y': {
              name: 'Y',
              family: 'g',
              status: 'current',
              pricing: { inputPer1M: 1, outputPer1M: 2 },
              pricingAsOf: '2026-10-01',
            },
          },
        },
      },
    };
    const orRows = [
      {
        id: 'openai/gpt-x',
        top_provider: { context_length: 4000, max_completion_tokens: 100 },
        pricing: { prompt: '0.000001', completion: '0.000003' },
        supported_parameters: ['tools'],
      },
      { id: 'openai/gpt-y', pricing: { prompt: '0.000005', completion: '0.00001' } },
    ];
    const { catalog, report } = buildCatalog({ overrides: ov3, openrouter: orRows, now: NOW });
    expect(catalog.providers.openai.models['gpt-x']).toMatchObject({
      contextWindow: 4000,
      maxOutputTokens: 100,
      pricing: { inputPer1M: 1, outputPer1M: 3 },
      pricingAsOf: '2026-10-20',
      pricingSource: 'openrouter',
    });
    expect(catalog.providers.openai.models['gpt-y'].pricing).toEqual({
      inputPer1M: 1,
      outputPer1M: 2,
    });
    expect(report.priceDrift).toHaveLength(1);
  });

  it('fromOpenRouter converts per-token strings to per-1M numbers', () => {
    expect(
      fromOpenRouter({
        pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002' },
      }).pricing
    ).toEqual({ inputPer1M: 2, outputPer1M: 10, cachedInputPer1M: 0.2 });
  });

  it('diffCatalogs reports added, removed, status and price changes', () => {
    const a = buildCatalog({ overrides: ov, now: NOW }).catalog;
    const ov2 = JSON.parse(JSON.stringify(ov));
    delete ov2.providers.acme.models['a-dep'];
    ov2.providers.acme.models['a-3'] = { name: 'A3', family: 'a', status: 'current' };
    ov2.providers.acme.models['a-1'].pricing = { inputPer1M: 2, outputPer1M: 2 };
    ov2.providers.acme.recommended.default = 'a-3';
    const d = diffCatalogs(a, buildCatalog({ overrides: ov2, now: NOW }).catalog);
    expect(d.added).toEqual(['acme/a-3 (current)']);
    expect(d.removed).toEqual(['acme/a-dep']);
    expect(d.priceChanged).toEqual(['acme/a-1: 1/2 -> 2/2']);
    expect(d.defaultsChanged).toEqual(['acme default: a-1 -> a-3']);
  });
});

describe('checkCatalog', () => {
  const base = () =>
    buildCatalog({
      overrides: {
        providers: {
          acme: {
            label: 'Acme',
            verifiedOn: '2026-10-19',
            recommended: { default: 'a-1' },
            modelDefaults: { pricingAsOf: '2026-10-19' },
            models: {
              'a-1': {
                name: 'A1',
                family: 'a',
                status: 'current',
                pricing: { inputPer1M: 1, outputPer1M: 2 },
              },
            },
          },
        },
      },
      now: NOW,
    }).catalog;

  it('passes a clean catalog', () => {
    expect(checkCatalog(base(), { now: NOW }).errors).toEqual([]);
  });

  it('fails on stale pricingAsOf', () => {
    const c = base();
    c.providers.acme.models['a-1'].pricingAsOf = '2026-01-01';
    expect(checkCatalog(c, { now: NOW }).errors[0]).toMatch(
      /pricingAsOf 2026-01-01 is 292 days old/
    );
  });

  it('fails when a recommended default is missing from the catalog', () => {
    const c = base();
    c.providers.acme.recommended.default = 'ghost';
    expect(checkCatalog(c, { now: NOW }).errors[0]).toMatch(/"ghost" is not in the catalog/);
  });

  it('fails when a provider has current models but no default', () => {
    const c = base();
    c.providers.acme.recommended = {};
    expect(checkCatalog(c, { now: NOW }).errors[0]).toMatch(/no recommended default/);
  });

  it('fails when the recommended default is not current', () => {
    const c = base();
    c.providers.acme.models['a-1'].status = 'deprecated';
    expect(checkCatalog(c, { now: NOW }).errors.join()).toMatch(/is deprecated, not current/);
  });

  it('with a live list, fails if the default is absent from it', () => {
    const r = checkCatalog(base(), { now: NOW, live: { acme: [{ id: 'other' }] } });
    expect(r.errors[0]).toMatch(/absent from the provider's live model list/);
  });

  it('only warns about an old price that the provider no longer lists', () => {
    const c = base();
    Object.assign(c.providers.acme.models['a-1'], {
      pricingAsOf: '2026-01-01',
      pricingUnlistedOn: '2026-10-01',
    });
    const { errors, warnings } = checkCatalog(c, { now: NOW });
    expect(errors).toEqual([]);
    expect(warnings.join()).toContain('no price for it on 2026-10-01');
  });

  it.each(['2026-01-01', 'soon'])('asks to look again when that was long ago: %s', (date) => {
    const c = base();
    Object.assign(c.providers.acme.models['a-1'], {
      pricingAsOf: '2026-01-01',
      pricingUnlistedOn: date,
    });
    expect(checkCatalog(c, { now: NOW }).errors.join()).toContain('is the model retired?');
  });

  it('warns about a model that is past its last day', () => {
    const c = base();
    Object.assign(c.providers.acme.models['a-1'], { retiresOn: '2026-01-01' });
    expect(checkCatalog(c, { now: NOW }).warnings.join()).toContain('retired on 2026-01-01');
  });

  it.each([
    ['a clean one', '2027-01-01', { inputPer1M: 2, outputPer1M: 4, cachedInputPer1M: 0 }, null],
    ['no date', undefined, { inputPer1M: 2, outputPer1M: 4, cachedInputPer1M: 1 }, /YYYY-MM-DD/],
    ['a month', '2027-01', { inputPer1M: 2, outputPer1M: 4, cachedInputPer1M: 1 }, /YYYY-MM-DD/],
    [
      'no such day',
      '2027-02-30',
      { inputPer1M: 2, outputPer1M: 4, cachedInputPer1M: 1 },
      /"2027-02-30"/,
    ],
    [
      'no output price',
      '2027-01-01',
      { inputPer1M: 2, cachedInputPer1M: 1 },
      /no valid outputPer1M/,
    ],
    [
      'a price as text',
      '2027-01-01',
      { inputPer1M: '2', outputPer1M: 4, cachedInputPer1M: 1 },
      /no valid inputPer1M/,
    ],
    [
      'no price for the cache any more',
      '2027-01-01',
      { inputPer1M: 2, outputPer1M: 4 },
      /no valid cachedInputPer1M/,
    ],
    ['no prices', '2027-01-01', undefined, /no valid inputPer1M, outputPer1M, cachedInputPer1M/],
  ])('priceChange: %s', (_what, from, pricing, error) => {
    const c = base();
    Object.assign(c.providers.acme.models['a-1'], {
      pricing: { inputPer1M: 1, outputPer1M: 2, cachedInputPer1M: 0.1 },
      priceChange: { from, pricing },
    });
    const { errors } = checkCatalog(c, { now: NOW });
    if (error) {
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(error);
    } else {
      expect(errors).toEqual([]);
    }
  });

  it('fails on a dangling successor', () => {
    const c = base();
    c.providers.acme.models['a-1'].successor = 'nope';
    expect(checkCatalog(c, { now: NOW }).errors[0]).toMatch(/successor "nope"/);
  });
});

describe('OpenRouter pricing policy', () => {
  const ovr = (extra: object = {}) => ({
    providers: {
      deepseek: {
        label: 'D',
        verifiedOn: '2026-10-01',
        recommended: {},
        ...extra,
        models: {
          'm-cur': { name: 'cur', family: 'f', status: 'current' },
          'm-old': { name: 'old', family: 'f', status: 'legacy' },
        },
      },
    },
  });
  const rows = [
    { id: 'deepseek/m-cur', pricing: { prompt: '0.000001', completion: '0.000002' } },
    { id: 'deepseek/m-old', pricing: { prompt: '0.000001', completion: '0.000002' } },
  ];

  it('fills pricing only for current models', () => {
    const m = buildCatalog({ overrides: ovr(), openrouter: rows, now: NOW }).catalog.providers
      .deepseek.models;
    expect(m['m-cur'].pricing).toEqual({ inputPer1M: 1, outputPer1M: 2 });
    expect(m['m-old'].pricing).toBeUndefined();
  });

  it('openrouterPricing:false opts a provider out', () => {
    const m = buildCatalog({
      overrides: ovr({ openrouterPricing: false }),
      openrouter: rows,
      now: NOW,
    }).catalog.providers.deepseek.models;
    expect(m['m-cur'].pricing).toBeUndefined();
  });
});

describe('tool-capable adapters have a recommended tool-capable model', () => {
  const dir = join(__dirname, '../../packages/backend/src/providers');
  // adapter file name -> catalog provider id, where they differ
  const idFor: Record<string, string> = { 'together-ai': 'together' };
  const toolProviders = readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .filter((f) => /\btools:\s*true/.test(readFileSync(join(dir, f), 'utf8')))
    .map((f) => f.replace(/\.ts$/, ''))
    .map((n) => idFor[n] ?? n);

  // Providers whose recommended model is not yet curated in the catalog.
  // Remove an entry once its model is verified against the provider's docs.
  const NOT_YET_CURATED = new Set([
    // gateway / local runtimes: the model is chosen by the user's setup
    'omniroute',
    'ollama',
    'lmstudio',
    // the names of the account's own deployments
    'azure-openai',
    // no model is curated: they come from the live list
    'cloudflare',
    // its API stops after 2026-12-28 (#637)
    'inception',
  ]);

  it('finds the tool-capable adapters', () => {
    expect(toolProviders).toEqual(expect.arrayContaining(['cohere', 'huggingface', 'groq']));
  });

  it('every such provider recommends a model whose catalog entry supports tools', () => {
    const problems: string[] = [];
    for (const pid of toolProviders) {
      if (NOT_YET_CURATED.has(pid)) continue;
      const p = CATALOG.providers[pid];
      const id = p?.recommended?.default;
      if (!id) {
        problems.push(`${pid}: no recommended default`);
        continue;
      }
      const m = p.models[id];
      if (!m) problems.push(`${pid}: ${id} not in catalog`);
      else if (m.capabilities?.tools !== true)
        problems.push(`${pid}: ${id} does not declare tools`);
    }
    expect(problems).toEqual([]);
  });

  it('the allowlist only names providers that still lack a verified default', () => {
    for (const pid of NOT_YET_CURATED) {
      const p = CATALOG.providers[pid];
      const id = p?.recommended?.default;
      const entry = id ? p.models[id] : undefined;
      expect(entry?.capabilities?.tools === true && p.verifiedOn).toBeFalsy();
    }
  });

  it('recommends tool-calling models for Cohere and Hugging Face', () => {
    expect(recommendedModel('cohere', 'default')?.id).toBe('command-a-plus-05-2026');
    expect(recommendedModel('huggingface', 'default')?.id).toBe('Qwen/Qwen3.5-9B');
  });

  it('recommends a verified tool-calling model for the remaining hosted providers', () => {
    const want: Record<string, string> = {
      ai21: 'jamba-mini',
      cerebras: 'gpt-oss-120b',
      dashscope: 'qwen3.7-flash',
      deepinfra: 'deepseek-ai/DeepSeek-V4-Flash-0731',
      fireworks: 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
      nvidia: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      sambanova: 'gpt-oss-120b',
      together: 'deepseek-ai/DeepSeek-V4-Pro',
    };
    for (const [pid, id] of Object.entries(want)) {
      expect(recommendedModel(pid, 'default')?.id).toBe(id);
    }
  });
});

describe('live snapshot (#235)', () => {
  const ov = {
    providers: {
      deepseek: {
        label: 'DeepSeek',
        verifiedOn: '2026-10-01',
        recommended: { default: 'a-1' },
        modelDefaults: { capabilities: { tools: true } },
        models: { 'a-1': { name: 'A1', family: 'a', status: 'current' } },
      },
    },
  };
  const inputs = {
    live: {
      deepseek: [
        { id: 'a-1', name: 'A1', extra: 'dropped' },
        { id: 'a-new', name: 'New' },
        { id: 'a-unnamed', name: undefined },
      ],
    },
    openrouter: [
      { id: 'other/z-9', context_length: 5, description: 'not in the catalog' },
      {
        id: 'deepseek/a-new',
        context_length: 700,
        top_provider: { context_length: null },
        supported_parameters: [],
        architecture: { input_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
      },
      {
        id: 'deepseek/a-1',
        description: 'dropped',
        context_length: 9999,
        top_provider: { context_length: 1000, max_completion_tokens: 500, is_moderated: false },
        supported_parameters: ['seed', 'response_format', 'tools'],
        architecture: { input_modalities: ['text', 'image'], tokenizer: 'x' },
        pricing: { prompt: '0.000001', completion: '0.000002', input_cache_read: '0.0000001' },
      },
      { id: 'deepseek/a-1:free', context_length: 1 },
    ],
  };

  it('holds only the used fields of the entries the catalog has a model for, in a stable order', () => {
    const snapshot = liveSnapshot({ overrides: ov, ...inputs, now: NOW });
    expect(snapshot).toEqual({
      fetchedOn: '2026-10-20',
      live: {
        deepseek: [{ id: 'a-1', name: 'A1' }, { id: 'a-new', name: 'New' }, { id: 'a-unnamed' }],
      },
      openrouter: [
        {
          id: 'deepseek/a-1',
          top_provider: { context_length: 1000, max_completion_tokens: 500 },
          supported_parameters: ['tools', 'response_format'],
          architecture: { input_modalities: ['image'] },
          pricing: { prompt: '0.000001', completion: '0.000002', input_cache_read: '0.0000001' },
        },
        {
          id: 'deepseek/a-new',
          context_length: 700,
          supported_parameters: [],
          architecture: { input_modalities: [] },
          pricing: { prompt: '0', completion: '0' },
        },
      ],
    });
  });

  it('builds the same catalog and report as the full live inputs', () => {
    const full = buildCatalog({ overrides: ov, ...inputs, now: NOW });
    const snapshot = liveSnapshot({ overrides: ov, ...inputs, now: NOW });
    const replayed = buildCatalog({
      overrides: ov,
      ...JSON.parse(JSON.stringify(snapshot)),
      now: Date.parse(snapshot.fetchedOn),
    });
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(full));
    expect(full.catalog.providers.deepseek.models['a-1'].pricingSource).toBe('openrouter');
    expect(full.catalog.providers.deepseek.models['a-new'].source).toBe('live');
  });
});

describe('generate.mjs (#235)', () => {
  const pkg = join(import.meta.dirname, '../../packages/aimatey-models');
  const FILES = ['data/catalog.json', 'data/live-snapshot.json', 'src/catalog-data.ts'];

  /** Run `body` on a copy of the package, so the working tree is never written. */
  function withCopy(
    body: (tools: {
      dir: string;
      generate: (...args: string[]) => string;
      read: (file: string) => string;
      write: (file: string, text: string) => void;
    }) => void
  ): void {
    const dir = mkdtempSync(join(tmpdir(), 'aimatey-models-'));
    try {
      for (const sub of ['data', 'scripts', 'src', 'package.json'])
        cpSync(join(pkg, sub), join(dir, sub), { recursive: true });
      // Any network use fails unless a test answers it.
      writeFileSync(
        join(dir, 'fetch.mjs'),
        `globalThis.fetch = async (url) => {
          if (!process.env.FAKE_OPENROUTER) throw new Error('network used: ' + url);
          return new Response(process.env.FAKE_OPENROUTER);
        };`
      );
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.endsWith('_API_KEY'))
      );
      body({
        dir,
        generate: (...args) =>
          execFileSync(
            process.execPath,
            ['--import', join(dir, 'fetch.mjs'), join(dir, 'scripts/generate.mjs'), ...args],
            {
              encoding: 'utf8',
              stdio: 'pipe',
              env: {
                ...env,
                ...(args.includes('--live') && {
                  FAKE_OPENROUTER: JSON.stringify({
                    data: [
                      {
                        id: 'anthropic/claude-fable-5',
                        top_provider: { max_completion_tokens: 4321 },
                        supported_parameters: ['tools'],
                        description: 'x',
                      },
                      { id: 'nobody/unknown', context_length: 1 },
                    ],
                  }),
                }),
              },
            }
          ),
        read: (file) => readFileSync(join(dir, file), 'utf8'),
        write: (file, text) => writeFileSync(join(dir, file), text),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('offline, is a no-op on the committed tree, and --check passes', () => {
    withCopy(({ generate, read }) => {
      generate('--check');
      expect(generate()).toContain('No changes.');
      for (const file of FILES) expect(read(file)).toBe(readFileSync(join(pkg, file), 'utf8'));
    });
  });

  it('runs when its path has a symlink, or characters that URLs escape (#345)', () => {
    withCopy(({ dir }) => {
      const spaced = join(dir, 'a copy #1');
      mkdirSync(spaced);
      for (const sub of ['data', 'scripts', 'src', 'package.json'])
        renameSync(join(dir, sub), join(spaced, sub));
      symlinkSync(spaced, join(dir, 'link'));
      for (const path of ['a copy #1', 'link'])
        expect(
          execFileSync(process.execPath, [join(dir, path, 'scripts/generate.mjs')], {
            encoding: 'utf8',
          })
        ).toContain('No changes.');
    });
  });

  it('--check fails when live-derived data is missing, or a generated file was edited', () => {
    withCopy(({ generate, read, write }) => {
      const committed = read('data/catalog.json');
      const catalog = JSON.parse(committed);
      delete catalog.providers.anthropic.models['claude-fable-5'].maxOutputTokens;
      write('data/catalog.json', JSON.stringify(catalog, null, 2) + '\n');
      expect(() => generate('--check')).toThrow(/catalog\.json is not what generate produces/);

      write('data/catalog.json', committed);
      generate('--check');
      write('src/catalog-data.ts', read('src/catalog-data.ts') + '\n');
      expect(() => generate('--check')).toThrow(/catalog-data\.ts is not what generate produces/);
    });
  });

  it('--live writes the snapshot, and an offline run after it reproduces the catalog', () => {
    withCopy(({ generate, read }) => {
      generate('--live');
      const after = FILES.map(read);
      const snapshot = JSON.parse(read('data/live-snapshot.json'));
      expect(snapshot.openrouter).toEqual([
        {
          id: 'anthropic/claude-fable-5',
          top_provider: { max_completion_tokens: 4321 },
          supported_parameters: ['tools'],
        },
      ]);
      const models = JSON.parse(read('data/catalog.json')).providers.anthropic.models;
      expect(models['claude-fable-5'].maxOutputTokens).toBe(4321);

      generate('--check');
      generate();
      expect(FILES.map(read)).toEqual(after);
    });
  });
});
