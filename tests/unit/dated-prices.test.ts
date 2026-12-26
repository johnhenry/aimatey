/**
 * A price that a provider announced for a later day is used from that day on (#265).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getModelPricing } from '@johnhenry/aimatey-core';
import {
  getModelEntry,
  getModelPricingInfo,
  getModelsByProvider,
  overrideModelPricing,
  resetModelRegistry,
} from '@johnhenry/aimatey-utils';
import {
  CATALOG,
  findModel,
  getModel,
  mergeLiveModels,
  recommendedModel,
} from '../../packages/aimatey-models/src/index.js';
import { listedPricing } from '../../packages/backend/src/pricing.js';
// @ts-expect-error plain ESM script, no types
import { checkCatalog } from '../../packages/aimatey-models/scripts/lib.mjs';

const before = { inputPer1M: 0.75, outputPer1M: 3.75, cachedInputPer1M: 0.075 };
const after = { inputPer1M: 1.5, outputPer1M: 7.5, cachedInputPer1M: 0.15 };

afterEach(() => {
  vi.restoreAllMocks();
  resetModelRegistry();
});

describe.each([
  ['2026-12-26T12:00:00Z', before],
  ['2026-12-31T23:59:59.999Z', before],
  ['2027-01-01T00:00:00Z', after],
  ['2027-06-01T00:00:00Z', after],
])('the prices of Gemini Flash at %s', (now, price) => {
  const at = () => vi.spyOn(Date, 'now').mockReturnValue(Date.parse(now));

  it.each(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.8-flash-001'])(
    'in the registry: %s',
    (id) => {
      at();
      expect(getModelPricingInfo(id)).toEqual(price);
      expect(getModelEntry(id)?.pricing).toEqual(price);
      expect(getModelPricing(id)?.input).toBe(price.inputPer1M / 1000);
    }
  );

  it('in lists and copies', () => {
    at();
    const entry = getModelsByProvider('gemini').find(({ id }) => id === 'gemini-3.8-flash');
    expect({ ...entry }.pricing).toEqual(price);
    expect(JSON.parse(JSON.stringify(entry)).pricing).toEqual(price);
  });

  it('in the catalog', () => {
    at();
    expect(getModel('gemini', 'gemini-3.6-flash')?.pricing).toEqual(price);
    expect(findModel('models/gemini-3.8-flash')?.pricing).toEqual(price);
    expect(recommendedModel('gemini')?.pricing).toEqual(price);
    const entries = Object.values(CATALOG.providers.gemini!.models);
    const live = { models: [{ id: 'gemini-3.8-flash' }] };
    expect(mergeLiveModels(entries, live)[0]?.pricing).toEqual(price);
  });

  it('for the estimates of the backends', () => {
    at();
    expect(listedPricing('gemini', 'gemini-3.8-flash')).toEqual(price);
  });

  it('but not over a price of the application', () => {
    at();
    overrideModelPricing('gemini-3.8-flash', { inputPer1M: 9, outputPer1M: 9 });
    expect(getModelPricingInfo('gemini-3.8-flash')?.inputPer1M).toBe(9);
  });
});

it('the check of the catalog passes on both sides, and then asks to clean up', () => {
  const messages = (now: string) => {
    const options = { now: Date.parse(now), maxPricingAgeDays: 36500 };
    const { errors, warnings } = checkCatalog(CATALOG, options);
    return { errors, dated: warnings.filter((text: string) => text.includes('in effect')) };
  };
  expect(messages('2026-12-31T12:00:00Z')).toEqual({ errors: [], dated: [] });
  expect(messages('2027-01-01T12:00:00Z')).toMatchObject({
    errors: [],
    dated: [expect.stringContaining('gemini/gemini-3.8-flash')],
  });
});
