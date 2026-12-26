/**
 * Prices for `estimateCost()` of the backend adapters. They are not kept here: the
 * model registry has those of the model makers, the model catalog those of the hosts.
 *
 * @module
 */

import { getModel } from '@johnhenry/aimatey-models';
import type { IRChatRequest } from '@johnhenry/aimatey-types';
import { getModelEntry, getModelPricingInfo } from '@johnhenry/aimatey-utils';
import { estimateCost, estimateTokens, type CostRates } from './shared.js';

/** Output tokens to expect when the request does not limit them. */
const DEFAULT_OUTPUT_TOKENS = 1024;

/**
 * The price of `model` at `provider` (the provider's key in the catalog), or undefined
 * when none is known.
 */
export function listedPricing(provider: string, model: string): CostRates | undefined {
  const entry = getModelEntry(model);
  const pricing = getModelPricingInfo(model);
  // Another provider can have the same id at another price, so its entry does not
  // count. A price that the application set for the id does.
  if (pricing && (entry?.provider === provider || pricing !== entry?.pricing)) {
    return pricing;
  }
  return getModel(provider, model)?.pricing;
}

/**
 * Estimated cost of `request` in USD, for its input and for as much output as it allows.
 * Null when the price of the model is not known.
 */
export function estimateListedCost(
  provider: string,
  model: string | undefined,
  request: IRChatRequest
): Promise<number | null> {
  const rates = model ? listedPricing(provider, model) : undefined;
  return Promise.resolve(
    rates
      ? estimateCost(
          estimateTokens(request),
          request.parameters?.maxTokens || DEFAULT_OUTPUT_TOKENS,
          rates
        )
      : null
  );
}
