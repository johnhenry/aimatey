/**
 * Model Registry
 *
 * Single source of truth for model metadata (pricing, context windows,
 * capabilities, quality/latency heuristics) across the monorepo. Seeded
 * from ./model-registry-data.ts and extensible at runtime, so consumers
 * are never blocked by stale built-in data:
 *
 * ```typescript
 * import { registerModels } from '@johnhenry/aimatey-utils';
 *
 * registerModels([
 *   {
 *     id: 'gpt-6-preview',
 *     provider: 'openai',
 *     family: 'gpt-6',
 *     pricing: { inputPer1M: 2.0, outputPer1M: 16.0 },
 *   },
 * ]);
 * ```
 *
 * Lookup resolves exact ids first, then aliases, then takes an unknown snapshot
 * such as `claude-sonnet-4-5-20991231` for the model it is one of. A new version
 * is not a snapshot and has no entry until one is added.
 *
 * @module
 */

import type { ModelRegistryEntry, ModelPricingInfo } from '@johnhenry/aimatey-types';
import { MODEL_REGISTRY_SEED } from './model-registry-data.js';

/** Minimum prefix length considered meaningful for fallback matching. */
const MIN_PREFIX_LENGTH = 6;

/**
 * What a provider adds to the id of a model for a snapshot of it: a date, `-latest` or
 * `-preview`, also together. Dates are written as `-20250929`, `-2025-09-29`, `-2025-09`,
 * `-09-2025`, `-05-20`, `-0309`, `-2512` or `-2027`, and after an `@` by Vertex AI.
 *
 * Anything else can be another model with another price: a version (`-6`, `.7`), a size or a
 * purpose (#194, #400).
 */
const YEAR = '20\\d{2}';
const MONTH = '(?:0[1-9]|1[0-2])';
const DAY = '(?:0[1-9]|[12]\\d|3[01])';
const SNAPSHOT = new RegExp(
  `^(?:[-@](?:latest|preview|${YEAR}${MONTH}${DAY}|${YEAR}-${MONTH}-${DAY}|${YEAR}-${MONTH}|` +
    `${MONTH}-${YEAR}|${MONTH}-${DAY}|${MONTH}${DAY}|\\d{2}${MONTH}|${YEAR}))+$`,
  'i'
);

/** User-registered entries; always take precedence over the seed. */
const userEntries = new Map<string, ModelRegistryEntry>();

/** User pricing overrides (USD per 1M tokens); highest precedence. */
const pricingOverrides = new Map<string, ModelPricingInfo>();

/** Lazily-built lookup indexes over seed + user entries. */
let index: {
  byId: Map<string, ModelRegistryEntry>;
  byAlias: Map<string, ModelRegistryEntry>;
} | null = null;

function buildIndex(): NonNullable<typeof index> {
  if (index) {
    return index;
  }

  const byId = new Map<string, ModelRegistryEntry>();
  const byAlias = new Map<string, ModelRegistryEntry>();

  // Seed first so user entries overwrite on collision
  for (const entry of [...MODEL_REGISTRY_SEED, ...userEntries.values()]) {
    byId.set(entry.id, entry);
    for (const alias of entry.aliases ?? []) {
      byAlias.set(alias, entry);
    }
  }

  index = { byId, byAlias };
  return index;
}

function invalidateIndex(): void {
  index = null;
}

/**
 * Register (or replace) model entries at runtime.
 *
 * User entries take precedence over the built-in seed for the same id.
 */
export function registerModels(entries: readonly ModelRegistryEntry[]): void {
  for (const entry of entries) {
    userEntries.set(entry.id, entry);
  }
  invalidateIndex();
}

/**
 * Look up a model entry by id or alias, or as a snapshot of a known one: the id with a date,
 * `-latest` or `-preview` after it.
 *
 * Every other unknown id returns null, also a new version of a known model, such as
 * `claude-opus-5-9` next to `claude-opus-5`: its price is not known.
 *
 * @param modelId - Model identifier (canonical id, alias, or snapshot)
 * @returns The best matching entry, or null when there is none
 */
export function getModelEntry(modelId: string): ModelRegistryEntry | null {
  if (!modelId) {
    return null;
  }

  const { byId, byAlias } = buildIndex();

  const exact = byId.get(modelId) ?? byAlias.get(modelId);
  if (exact) {
    return exact;
  }

  // The longest id or alias that the queried id is a snapshot of
  let best: ModelRegistryEntry | null = null;
  let bestLength = MIN_PREFIX_LENGTH - 1;

  const consider = (key: string, entry: ModelRegistryEntry): void => {
    if (
      key.length > bestLength &&
      modelId.startsWith(key) &&
      SNAPSHOT.test(modelId.slice(key.length))
    ) {
      best = entry;
      bestLength = key.length;
    }
  };

  for (const [id, entry] of byId) {
    consider(id, entry);
  }
  for (const [alias, entry] of byAlias) {
    consider(alias, entry);
  }

  return best;
}

/**
 * Get pricing for a model in USD per 1M tokens (overrides applied).
 */
export function getModelPricingInfo(modelId: string): ModelPricingInfo | null {
  const override = pricingOverrides.get(modelId);
  if (override) {
    return override;
  }
  return getModelEntry(modelId)?.pricing ?? null;
}

/**
 * Get pricing for typed decisions of a model in USD per 1M tokens: an override, else the
 * `decisionPricing` of the entry, else its `pricing`.
 */
export function getDecisionPricingInfo(modelId: string): ModelPricingInfo | null {
  return (
    pricingOverrides.get(modelId) ??
    getModelEntry(modelId)?.decisionPricing ??
    getModelPricingInfo(modelId)
  );
}

/**
 * Override pricing for a model (USD per 1M tokens), for chat and for decisions.
 */
export function overrideModelPricing(modelId: string, pricing: ModelPricingInfo): void {
  pricingOverrides.set(modelId, pricing);
}

/**
 * Remove a single pricing override.
 */
export function clearModelPricingOverride(modelId: string): void {
  pricingOverrides.delete(modelId);
}

/**
 * Remove all pricing overrides.
 */
export function clearModelPricingOverrides(): void {
  pricingOverrides.clear();
}

/**
 * Get a model's maximum input context window in tokens.
 */
export function getModelContextWindow(modelId: string): number | null {
  return getModelEntry(modelId)?.contextWindow ?? null;
}

/**
 * All registry entries (seed + user registrations).
 */
export function getRegisteredModels(): ModelRegistryEntry[] {
  return [...buildIndex().byId.values()];
}

/**
 * Entries for a given provider key (e.g. 'openai').
 */
export function getModelsByProvider(provider: string): ModelRegistryEntry[] {
  return getRegisteredModels().filter((entry) => entry.provider === provider);
}

/**
 * Entries for a given model family (e.g. 'gpt-5', 'claude-4').
 */
export function getModelEntriesByFamily(family: string): ModelRegistryEntry[] {
  return getRegisteredModels().filter((entry) => entry.family === family);
}

/**
 * Reset the registry to its built-in seed (clears user registrations and
 * pricing overrides). Primarily for test isolation.
 */
export function resetModelRegistry(): void {
  userEntries.clear();
  pricingOverrides.clear();
  invalidateIndex();
}
