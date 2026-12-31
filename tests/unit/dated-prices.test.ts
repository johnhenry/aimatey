/**
 * A price that a provider announced for a later day is used from that day on (#265).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getModelPricingInfo } from '@johnhenry/aimatey-utils';
import {
  CATALOG,
  findModel,
  getModel,
  mergeLiveModels,
} from '../../packages/aimatey-models/src/index.js';
import { listedPricing } from '../../packages/backend/src/pricing.js';
// @ts-expect-error plain ESM script, no types
import { checkCatalog } from '../../packages/aimatey-models/scripts/lib.mjs';

const before = { inputPer1M: 1, outputPer1M: 4, cachedInputPer1M: 0.1 };
const after = { inputPer1M: 2, outputPer1M: 8, cachedInputPer1M: 0.2 };

// The real catalog with one more provider, which announced a price.
vi.mock('../../packages/aimatey-models/src/catalog-data.js', async (original) => {
  const { CATALOG: real } =
    await original<typeof import('../../packages/aimatey-models/src/catalog-data.js')>();
  const model = {
    id: 'acme-1',
    name: 'Acme 1',
    family: 'acme',
    status: 'current',
    pricing: { inputPer1M: 1, outputPer1M: 4, cachedInputPer1M: 0.1 },
    pricingAsOf: '2030-06-01',
    priceChange: {
      from: '2030-07-01',
      pricing: { inputPer1M: 2, outputPer1M: 8, cachedInputPer1M: 0.2 },
    },
  };
  const acme = {
    ...real.providers.gemini,
    recommended: { default: 'acme-1' },
    models: { 'acme-1': model },
  };
  return { CATALOG: { ...real, providers: { ...real.providers, acme } } };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ['2030-06-30T23:59:59.999Z', before],
  ['2030-07-01T00:00:00Z', after],
  ['2031-01-01T00:00:00Z', after],
])('an announced price at %s', (now, price) => {
  const at = () => vi.spyOn(Date, 'now').mockReturnValue(Date.parse(now));

  it('in the catalog', () => {
    at();
    expect(getModel('acme', 'acme-1')?.pricing).toEqual(price);
    expect(findModel('acme-1')?.pricing).toEqual(price);
    const entries = Object.values(CATALOG.providers.acme!.models);
    const live = { models: [{ id: 'acme-1' }] };
    expect(mergeLiveModels(entries, live)[0]?.pricing).toEqual(price);
  });

  it('for the estimates of the backends', () => {
    at();
    expect(listedPricing('acme', 'acme-1')).toEqual(price);
  });
});

it('the check of the catalog passes on both sides, and then asks to clean up', () => {
  const messages = (now: string) => {
    const options = { now: Date.parse(now), maxPricingAgeDays: 36500 };
    const { errors, warnings } = checkCatalog(CATALOG, options);
    return { errors, dated: warnings.filter((text: string) => text.includes('in effect')) };
  };
  expect(messages('2030-06-30T12:00:00Z')).toEqual({ errors: [], dated: [] });
  expect(messages('2030-07-01T12:00:00Z')).toEqual({
    errors: [],
    dated: [expect.stringContaining('acme/acme-1')],
  });
});

describe('Gemini Flash since 2027-01-01', () => {
  const price = { inputPer1M: 1.5, outputPer1M: 7.5, cachedInputPer1M: 0.15 };

  it.each(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.8-flash-latest'])(
    'in the registry: %s',
    (id) => {
      expect(getModelPricingInfo(id)).toEqual(price);
    }
  );

  it.each(['gemini-3.8-flash', 'gemini-3.6-flash'])('in the catalog: %s', (id) => {
    expect(getModel('gemini', id)).toMatchObject({ pricing: price });
    expect(getModel('gemini', id)).not.toHaveProperty('priceChange');
  });
});
