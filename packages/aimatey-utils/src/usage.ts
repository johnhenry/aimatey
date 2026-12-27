/**
 * Token Usage Helpers
 *
 * @module
 */

import type { IRUsage } from '@johnhenry/aimatey-types';

const LIFETIMES = ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens'] as const;

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && value >= 0 ? value : undefined;

/** The part of `promptTokens` that a provider read from its cache, and that it wrote to it. */
export function cachedTokens(usage: Partial<IRUsage> | undefined): {
  readonly read?: number;
  readonly written?: number;
} {
  const read = count(usage?.details?.cache_read_input_tokens);
  const written = count(usage?.details?.cache_creation_input_tokens);
  return { ...(read !== undefined && { read }), ...(written !== undefined && { written }) };
}

/**
 * The usage of two requests together. Of `details`, only the numbers of the cache are added up;
 * its other fields belong to one provider, and are left out.
 */
export function addUsage(a: IRUsage, b: IRUsage): IRUsage {
  const sum = (key: string, of: (usage: IRUsage) => Record<string, unknown> | undefined) => {
    const [x, y] = [count(of(a)?.[key]), count(of(b)?.[key])];
    return x === undefined && y === undefined ? {} : { [key]: (x ?? 0) + (y ?? 0) };
  };
  const byLifetime = ({ details }: IRUsage) =>
    (details?.cache_creation ?? undefined) as Record<string, unknown> | undefined;
  const lifetimes = Object.assign({}, ...LIFETIMES.map((key) => sum(key, byLifetime))) as object;
  const details = {
    ...sum('cache_read_input_tokens', (usage) => usage.details),
    ...sum('cache_creation_input_tokens', (usage) => usage.details),
    ...(Object.keys(lifetimes).length > 0 && { cache_creation: lifetimes }),
  };
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    ...(Object.keys(details).length > 0 && { details }),
  };
}
