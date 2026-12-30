/**
 * Cost Tracking Middleware
 *
 * Track and monitor API costs across different providers.
 * Essential for production deployments to control spending.
 *
 * @module
 */

import type { Middleware, MiddlewareContext, StreamingMiddleware } from '@johnhenry/aimatey-types';
import type { IRUsage } from '@johnhenry/aimatey-types';
import { getDecisionPricingInfo, getModelPricingInfo } from '@johnhenry/aimatey-utils';
import { defaultLogger, type Logger } from './logging.js';

/**
 * Provider pricing configuration
 */
export interface ProviderPricing {
  /**
   * Cost per 1M input tokens (in USD)
   */
  inputCostPer1M: number;

  /**
   * Cost per 1M output tokens (in USD)
   */
  outputCostPer1M: number;

  /**
   * Optional: Price of input tokens read from the provider's prompt cache. Without it, they
   * cost as much as other input.
   */
  cachedInputCostPer1M?: number;

  /**
   * Optional: Price of input tokens written to the provider's prompt cache. The default is
   * what the provider documents: 1.25 times `inputCostPer1M` for Anthropic (2 times for a
   * lifetime of an hour) and for OpenAI from GPT-5.6 on. For all others, and for models whose
   * name does not tell, it is `inputCostPer1M`.
   */
  cacheWriteCostPer1M?: number;

  /**
   * Optional: Different pricing based on request type
   */
  imageInputCostPer1M?: number;
}

/**
 * Model-specific pricing
 */
export interface ModelPricing {
  /**
   * Model identifier or pattern (supports wildcards)
   */
  model: string | RegExp;

  /**
   * Pricing for this model
   */
  pricing: ProviderPricing;
}

/**
 * Cost calculation result
 */
export interface CostCalculation {
  /**
   * Provider name
   */
  provider: string;

  /**
   * Model used
   */
  model: string;

  /**
   * Input tokens
   */
  inputTokens: number;

  /**
   * Output tokens
   */
  outputTokens: number;

  /**
   * Total tokens
   */
  totalTokens: number;

  /**
   * Input cost in USD
   */
  inputCost: number;

  /**
   * Output cost in USD
   */
  outputCost: number;

  /**
   * Total cost in USD
   */
  totalCost: number;

  /**
   * Request timestamp
   */
  timestamp: number;

  /**
   * Request ID
   */
  requestId: string;

  /**
   * Additional metadata
   */
  metadata?: Record<string, unknown>;
}

/**
 * Cost tracking storage interface
 */
export interface CostStorage {
  /**
   * Record a cost calculation
   */
  record(cost: CostCalculation): Promise<void>;

  /**
   * Get total cost for a time period
   */
  getTotal(startTime?: number, endTime?: number): Promise<number>;

  /**
   * Get costs grouped by provider
   */
  getByProvider(startTime?: number, endTime?: number): Promise<Map<string, number>>;

  /**
   * Get costs grouped by model
   */
  getByModel(startTime?: number, endTime?: number): Promise<Map<string, number>>;

  /**
   * Clear all cost data
   */
  clear(): Promise<void>;
}

/**
 * In-memory cost storage
 */
export class InMemoryCostStorage implements CostStorage {
  private costs: CostCalculation[] = [];

  record(cost: CostCalculation): Promise<void> {
    this.costs.push(cost);
    return Promise.resolve();
  }

  getTotal(startTime?: number, endTime?: number): Promise<number> {
    return Promise.resolve(
      this.filterCosts(startTime, endTime).reduce((sum, c) => sum + c.totalCost, 0)
    );
  }

  getByProvider(startTime?: number, endTime?: number): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    for (const cost of this.filterCosts(startTime, endTime)) {
      const current = result.get(cost.provider) || 0;
      result.set(cost.provider, current + cost.totalCost);
    }
    return Promise.resolve(result);
  }

  getByModel(startTime?: number, endTime?: number): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    for (const cost of this.filterCosts(startTime, endTime)) {
      const current = result.get(cost.model) || 0;
      result.set(cost.model, current + cost.totalCost);
    }
    return Promise.resolve(result);
  }

  clear(): Promise<void> {
    this.costs = [];
    return Promise.resolve();
  }

  private filterCosts(startTime?: number, endTime?: number): CostCalculation[] {
    return this.costs.filter((c) => {
      if (startTime && c.timestamp < startTime) {
        return false;
      }
      if (endTime && c.timestamp > endTime) {
        return false;
      }
      return true;
    });
  }

  /**
   * Get all cost records (for debugging/export)
   */
  getAllCosts(): CostCalculation[] {
    return [...this.costs];
  }
}

/**
 * Cost tracking configuration
 */
export interface CostTrackingConfig {
  /**
   * Provider-specific pricing, by the name of the backend, for example `groq` (or
   * `groq-backend`)
   */
  providers?: Record<string, ProviderPricing>;

  /**
   * Model-specific pricing (overrides provider pricing)
   */
  models?: ModelPricing[];

  /**
   * Cost storage implementation
   */
  storage?: CostStorage;

  /**
   * Callback when cost is calculated
   */
  onCost?: (cost: CostCalculation) => void | Promise<void>;

  /**
   * Callback when cost threshold is exceeded
   */
  onThresholdExceeded?: (cost: CostCalculation, threshold: number) => void | Promise<void>;

  /**
   * Cost threshold per request (in USD)
   */
  requestThreshold?: number;

  /**
   * Cost threshold per hour (in USD)
   */
  hourlyThreshold?: number;

  /**
   * Cost threshold per day (in USD)
   */
  dailyThreshold?: number;

  /**
   * Whether to log costs to console
   */
  logCosts?: boolean;

  /**
   * Whether to include cost in response metadata
   */
  includeInMetadata?: boolean;

  /**
   * Logger for the warning when a request has usage but no price.
   * @default console
   */
  logger?: Logger;
}

/**
 * Provider-level fallback pricing (USD per 1M tokens).
 *
 * Model-specific pricing comes from the shared model registry in
 * `aimatey-utils` (see calculateCost); these entries only cover the case
 * where the model itself is unknown, using a current model of each provider as
 * the representative rate (provider price pages of 2026-12-24). Model-keyed
 * entries (`provider:model`) remain supported for explicit overrides.
 */
export const DEFAULT_PRICING: Record<string, ProviderPricing> = {
  // Anthropic Claude (representative: claude-sonnet-5-6)
  anthropic: {
    inputCostPer1M: 2.0,
    outputCostPer1M: 10.0,
  },
  'anthropic:claude-3-opus': {
    inputCostPer1M: 15.0,
    outputCostPer1M: 75.0,
  },
  'anthropic:claude-3-sonnet': {
    inputCostPer1M: 3.0,
    outputCostPer1M: 15.0,
  },
  'anthropic:claude-3-haiku': {
    inputCostPer1M: 0.25,
    outputCostPer1M: 1.25,
  },

  // OpenAI (representative: gpt-6.1-sol)
  openai: {
    inputCostPer1M: 2.0,
    outputCostPer1M: 10.0,
  },
  'openai:gpt-4': {
    inputCostPer1M: 30.0,
    outputCostPer1M: 60.0,
  },
  'openai:gpt-4-turbo': {
    inputCostPer1M: 10.0,
    outputCostPer1M: 30.0,
  },
  'openai:gpt-3.5-turbo': {
    inputCostPer1M: 0.5,
    outputCostPer1M: 1.5,
  },

  // Google Gemini (representative: gemini-3.8-flash; Google doubles its price on 2027-01-01)
  gemini: {
    get inputCostPer1M() {
      return Date.now() < Date.UTC(2027, 0, 1) ? 0.75 : 1.5;
    },
    get outputCostPer1M() {
      return Date.now() < Date.UTC(2027, 0, 1) ? 3.75 : 7.5;
    },
  },
  'gemini:gemini-pro': {
    inputCostPer1M: 0.5,
    outputCostPer1M: 1.5,
  },

  // Mistral (representative: mistral-large-4-0)
  mistral: {
    inputCostPer1M: 0.7,
    outputCostPer1M: 2.1,
  },

  // DeepSeek (representative: deepseek-flash)
  deepseek: {
    inputCostPer1M: 0.3,
    outputCostPer1M: 1.2,
  },

  // xAI Grok (representative: grok-4.7)
  xai: {
    inputCostPer1M: 2.0,
    outputCostPer1M: 6.0,
  },

  // Groq (representative: openai/gpt-oss-120b)
  groq: {
    inputCostPer1M: 0.33,
    outputCostPer1M: 0.71,
  },

  // Local/Free providers
  ollama: {
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  lmstudio: {
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
};

/**
 * Find the pricing for a provider/model, or `undefined` when nothing matches.
 *
 * Lookup order: user `models`, user `providers`, explicit `provider:model`
 * defaults, the shared model registry, then (only when `providerDefault` is
 * set) the provider-level representative rate. Shared by
 * {@link calculateCost} and `createDecisionCostTrackingMiddleware`; the
 * latter leaves `providerDefault` off, because a chat provider's
 * representative rate would misprice a decision model.
 *
 * @internal
 */
export function resolvePricing(
  provider: string,
  model: string,
  config: CostTrackingConfig,
  providerDefault: boolean = true,
  decision: boolean = false
): ProviderPricing | undefined {
  let pricing: ProviderPricing | undefined;
  // The adapters are named `groq-backend` and so on; prices can be set for either name.
  const names = [provider, provider.replace(/-backend$/, '')];
  const priceIn = (prices: Record<string, ProviderPricing>, suffix = '') =>
    names.map((name) => prices[name + suffix]).find(Boolean);

  // Check model-specific pricing first
  if (config.models) {
    for (const modelPricing of config.models) {
      if (typeof modelPricing.model === 'string') {
        if (model === modelPricing.model || model.includes(modelPricing.model)) {
          pricing = modelPricing.pricing;
          break;
        }
      } else if (modelPricing.model instanceof RegExp) {
        if (modelPricing.model.test(model)) {
          pricing = modelPricing.pricing;
          break;
        }
      }
    }
  }

  // Fall back to provider pricing
  if (!pricing && config.providers) {
    pricing = priceIn(config.providers, `:${model}`) ?? priceIn(config.providers);
  }

  // Fall back to explicit provider:model / provider defaults
  if (!pricing) {
    pricing = priceIn(DEFAULT_PRICING, `:${model}`);
  }

  // Fall back to the shared model registry (single source of truth for
  // per-model pricing, including user-registered models)
  if (!pricing) {
    const registryPricing = decision ? getDecisionPricingInfo(model) : getModelPricingInfo(model);
    if (registryPricing) {
      pricing = {
        inputCostPer1M: registryPricing.inputPer1M,
        outputCostPer1M: registryPricing.outputPer1M,
        ...(registryPricing.cachedInputPer1M !== undefined && {
          cachedInputCostPer1M: registryPricing.cachedInputPer1M,
        }),
      };
    }
  }

  // Last resort: provider-level representative rate
  if (!pricing && providerDefault) {
    pricing = priceIn(DEFAULT_PRICING);
  }

  return pricing;
}

/**
 * Settle a cost record: store it, check the thresholds, log it and call
 * `onCost`. Shared by the chat and decision cost middleware so the ledger,
 * threshold and callback behaviour cannot drift apart.
 *
 * @internal
 */
export async function recordCost(
  cost: CostCalculation,
  config: CostTrackingConfig,
  storage: CostStorage
): Promise<void> {
  // Store cost
  await storage.record(cost);

  // Check thresholds
  if (config.requestThreshold && cost.totalCost > config.requestThreshold) {
    await config.onThresholdExceeded?.(cost, config.requestThreshold);
  }

  if (config.hourlyThreshold) {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const hourTotal = await storage.getTotal(hourAgo);
    if (hourTotal > config.hourlyThreshold) {
      await config.onThresholdExceeded?.(cost, config.hourlyThreshold);
    }
  }

  if (config.dailyThreshold) {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const dayTotal = await storage.getTotal(dayAgo);
    if (dayTotal > config.dailyThreshold) {
      await config.onThresholdExceeded?.(cost, config.dailyThreshold);
    }
  }

  // Log cost if configured
  if (config.logCosts) {
    console.warn(
      `[Cost] ${cost.provider}/${cost.model}: $${cost.totalCost.toFixed(6)} ` +
        `(${cost.inputTokens} in, ${cost.outputTokens} out)`
    );
  }

  // Call callback
  await config.onCost?.(cost);
}

/** What input written to the cache costs, as a multiple of other input, where it is documented. */
function cacheWriteFactors(provider: string, model: string): { short: number; hour: number } {
  if (/claude/i.test(model) || /anthropic/i.test(provider)) {
    return { short: 1.25, hour: 2 };
  }
  const [, major, minor = 0] = (/\bgpt-(?!35)(\d+)(?:\.(\d+))?/i.exec(model) ?? []).map(Number);
  const charged = major !== undefined && (major > 5 || (major === 5 && (minor || 0) >= 6));
  return charged ? { short: 1.25, hour: 1.25 } : { short: 1, hour: 1 };
}

/** The cost of the input, with the prompt cache of the provider (`usage.details`). */
function inputCostOf(
  { promptTokens, details }: IRUsage,
  pricing: ProviderPricing,
  factors: { short: number; hour: number }
): number {
  const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);
  const lifetimes = details?.cache_creation as { ephemeral_1h_input_tokens?: number } | undefined;
  const read = count(details?.cache_read_input_tokens);
  const written = count(details?.cache_creation_input_tokens);
  const forAnHour = Math.min(written, count(lifetimes?.ephemeral_1h_input_tokens));

  const { inputCostPer1M: base, cachedInputCostPer1M, cacheWriteCostPer1M } = pricing;
  return (
    (Math.max(0, promptTokens - read - written) * base +
      read * (cachedInputCostPer1M ?? base) +
      (written - forAnHour) * (cacheWriteCostPer1M ?? base * factors.short) +
      forAnHour * (cacheWriteCostPer1M ?? base * factors.hour)) /
    1_000_000
  );
}

/**
 * Calculate cost for a request/response. When no price is found, the cost is 0 and
 * `metadata.costSource` is `'none'`, otherwise it is `'pricing'`.
 */
export function calculateCost(
  usage: IRUsage,
  provider: string,
  model: string,
  config: CostTrackingConfig
): CostCalculation {
  // If still no pricing, use zero cost
  const known = resolvePricing(provider, model, config);
  const pricing = known ?? { inputCostPer1M: 0, outputCostPer1M: 0 };

  // Calculate costs
  const inputCost = inputCostOf(usage, pricing, cacheWriteFactors(provider, model));
  const outputCost = (usage.completionTokens / 1_000_000) * pricing.outputCostPer1M;
  const totalCost = inputCost + outputCost;

  return {
    provider,
    model,
    inputTokens: usage.promptTokens,
    outputTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    inputCost,
    outputCost,
    totalCost,
    timestamp: Date.now(),
    requestId: '',
    metadata: { costSource: known ? 'pricing' : 'none' },
  };
}

/**
 * Calculate and record the cost of a chat request. `warned` has the models without a price
 * that were already logged.
 */
async function trackCost(
  usage: IRUsage,
  context: MiddlewareContext,
  config: CostTrackingConfig,
  storage: CostStorage,
  warned: Set<string>
): Promise<CostCalculation> {
  const { metadata, parameters } = context.request;
  // The bridge sets the backend that answered; with a router it is known only then.
  const provider = context.backendName ?? metadata?.provenance?.backend ?? 'unknown';
  const model = parameters?.model || 'unknown';

  const cost = calculateCost(usage, provider, model, config);
  const unpriced = cost.metadata?.costSource === 'none';
  cost.requestId = metadata?.requestId || '';
  cost.metadata = { ...metadata?.custom, ...cost.metadata };

  const key = `${provider}/${model}`;
  if (unpriced && !warned.has(key)) {
    warned.add(key);
    (config.logger ?? defaultLogger).warn(
      `[Cost] No price for model '${model}' (provider '${provider}'): its requests are recorded ` +
        'at $0 and do not count toward the thresholds. Pass `models` or `providers` pricing.'
    );
  }

  await recordCost(cost, config, storage);
  return cost;
}

/**
 * Create cost tracking middleware
 *
 * @param config - Cost tracking configuration
 * @returns Middleware function
 *
 * @example Basic Usage
 * ```typescript
 * import { createCostTrackingMiddleware } from '@johnhenry/aimatey';
 *
 * const costTracking = createCostTrackingMiddleware({
 *   logCosts: true,
 *   onCost: (cost) => {
 *     console.log(`Request cost: $${cost.totalCost.toFixed(6)}`);
 *   }
 * });
 *
 * bridge.use(costTracking);
 * ```
 *
 * @example With Custom Pricing
 * ```typescript
 * const costTracking = createCostTrackingMiddleware({
 *   providers: {
 *     'anthropic': {
 *       inputCostPer1M: 3.0,
 *       outputCostPer1M: 15.0
 *     }
 *   },
 *   models: [
 *     {
 *       model: /gpt-4-turbo/,
 *       pricing: {
 *         inputCostPer1M: 10.0,
 *         outputCostPer1M: 30.0
 *       }
 *     }
 *   ]
 * });
 * ```
 *
 * @example With Thresholds
 * ```typescript
 * const costTracking = createCostTrackingMiddleware({
 *   requestThreshold: 0.10,  // Warn if request costs > $0.10
 *   hourlyThreshold: 10.00,  // Warn if hourly cost > $10
 *   dailyThreshold: 100.00,  // Warn if daily cost > $100
 *   onThresholdExceeded: (cost, threshold) => {
 *     console.warn(`Cost threshold exceeded: $${cost.totalCost} > $${threshold}`);
 *   }
 * });
 * ```
 */
export function createCostTrackingMiddleware(config: CostTrackingConfig = {}): Middleware {
  const storage = config.storage || new InMemoryCostStorage();
  const warned = new Set<string>();

  return async (context, next) => {
    // Execute request
    const response = await next();

    // Calculate cost if usage is available
    if (response.usage) {
      const cost = await trackCost(response.usage, context, config, storage, warned);

      // Include in metadata if configured
      if (config.includeInMetadata) {
        return {
          ...response,
          metadata: {
            ...response.metadata,
            custom: {
              ...(response.metadata?.custom || {}),
              cost,
            },
          },
        };
      }
    }

    return response;
  };
}

/**
 * Create streaming cost tracking middleware
 *
 * Note: For streaming, cost is calculated at the end when usage is available
 */
export function createStreamingCostTrackingMiddleware(
  config: CostTrackingConfig = {}
): StreamingMiddleware {
  const storage = config.storage || new InMemoryCostStorage();
  const warned = new Set<string>();

  return async (context, next) => {
    const stream = await next();

    // Wrap stream to track usage
    async function* wrappedStream() {
      let usage: IRUsage | undefined;

      for await (const chunk of stream) {
        yield chunk;

        // Capture usage from done chunk
        if (chunk.type === 'done' && chunk.usage) {
          usage = chunk.usage;
        }
      }

      // Calculate cost after stream completes
      if (usage) {
        await trackCost(usage, context, config, storage, warned);
      }
    }

    return wrappedStream();
  };
}

/**
 * Get cost statistics from storage
 */
export async function getCostStats(storage: CostStorage, hours: number = 24) {
  const since = Date.now() - hours * 60 * 60 * 1000;

  const total = await storage.getTotal(since);
  const byProvider = await storage.getByProvider(since);
  const byModel = await storage.getByModel(since);

  return {
    period: `Last ${hours} hours`,
    total,
    byProvider: Object.fromEntries(byProvider),
    byModel: Object.fromEntries(byModel),
  };
}
