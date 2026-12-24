/**
 * The model registry (`aimatey-utils`) and the model catalog
 * (`aimatey-models`) are two hand-kept price lists (#194). This test fails
 * when they disagree about a model both of them price, so a price is changed
 * in both places or the difference is written down here with its reason.
 */

import { describe, it, expect } from 'vitest';
import { MODEL_REGISTRY_SEED } from '@johnhenry/aimatey-utils';
import type { ModelRegistryEntry } from '@johnhenry/aimatey-types';
import { CATALOG } from '../../packages/aimatey-models/src/index.js';

const RATES = ['inputPer1M', 'outputPer1M', 'cachedInputPer1M'] as const;

/** Deliberate differences: `provider/model rate` -> why. Remove an entry once the lists agree. */
const ALLOWED: Record<string, string> = {
  'openai/gpt-4o inputPer1M': 'registry has the launch price of gpt-4o-2024-05-13; see #194',
  'openai/gpt-4o outputPer1M': 'registry has the launch price of gpt-4o-2024-05-13; see #194',
  'openai/gpt-4o cachedInputPer1M': 'the launch price had no cached rate; see #194',
  'gemini/gemini-3.5-flash-lite cachedInputPer1M':
    "left out of the registry: two reads of Google's pricing page disagreed on whether it exists",
};

const registry = new Map<string, ModelRegistryEntry>();
for (const entry of MODEL_REGISTRY_SEED)
  for (const id of [...(entry.aliases ?? []), entry.id])
    registry.set(`${entry.provider}/${id}`, entry);

const compared: string[] = [];
const differences = new Map<string, string>();
for (const [provider, { models }] of Object.entries(CATALOG.providers)) {
  for (const [id, model] of Object.entries(models)) {
    const ours = registry.get(`${provider}/${id}`)?.pricing;
    if (!ours || !model.pricing) continue; // priced in one list only: nothing to compare
    compared.push(`${provider}/${id}`);
    for (const rate of RATES)
      if (ours[rate] !== model.pricing[rate])
        differences.set(
          `${provider}/${id} ${rate}`,
          `registry ${ours[rate] ?? 'none'}, catalog ${model.pricing[rate] ?? 'none'}`
        );
  }
}

describe('registry and catalog prices (#194)', () => {
  it('compares a real overlap', () => {
    expect(compared.length).toBeGreaterThan(40);
    expect(compared).toContain('openai/gpt-5.4-mini');
    expect(compared).toContain('anthropic/claude-opus-4-6');
  });

  it('agree on every model both of them price, apart from the listed exceptions', () => {
    const unexpected = [...differences].filter(([key]) => !(key in ALLOWED));
    expect(unexpected.map(([key, what]) => `${key}: ${what}`)).toEqual([]);
  });

  it('have no exception that is no longer needed', () => {
    expect(Object.keys(ALLOWED).filter((key) => !differences.has(key))).toEqual([]);
  });
});
