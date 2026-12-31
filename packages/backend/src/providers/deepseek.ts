/**
 * DeepSeek Backend Adapter
 *
 * Adapts Universal IR to DeepSeek API (OpenAI-compatible).
 * DeepSeek provides cost-effective models with strong reasoning capabilities.
 *
 * @module
 */

import { OpenAIBackendAdapter, type OpenAIRequest, type OpenAIResponse } from './openai.js';
import { estimateListedCost } from '../pricing.js';
import type {
  ApiKeyBackendAdapterConfig,
  BackendAdapter,
  IRChatRequest,
} from '@johnhenry/aimatey-types';

/**
 * Backend adapter for DeepSeek API.
 *
 * DeepSeek uses an OpenAI-compatible API, so we extend the OpenAI adapter
 * with DeepSeek-specific configuration.
 *
 * @example Basic Usage
 * ```typescript
 * import { DeepSeekBackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new DeepSeekBackendAdapter({
 *   apiKey: process.env.DEEPSEEK_API_KEY,
 * });
 * ```
 *
 * @example With Custom Model
 * ```typescript
 * const adapter = new DeepSeekBackendAdapter({
 *   apiKey: process.env.DEEPSEEK_API_KEY,
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Hello!' }],
 *   parameters: { model: 'deepseek-flash' },
 * });
 * ```
 *
 * @example With Bridge
 * ```typescript
 * import { createBridge } from '@johnhenry/aimatey';
 *
 * const bridge = createBridge({
 *   backend: new DeepSeekBackendAdapter({
 *     apiKey: process.env.DEEPSEEK_API_KEY,
 *   }),
 * });
 * ```
 */
export class DeepSeekBackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: ApiKeyBackendAdapterConfig) {
    // DeepSeek API endpoint; default to the current V4 generation
    // (deepseek-chat/deepseek-reasoner are retired as of 2026-07-24).
    // Without this, the inherited OpenAI fallback model would be sent.
    const deepseekConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL ?? 'https://api.deepseek.com/v1',
      defaultModel: config.defaultModel ?? 'deepseek-flash',
    };

    // Pass DeepSeek-specific metadata to parent constructor
    super(deepseekConfig, {
      name: 'deepseek-backend',
      version: '1.0.0',
      provider: 'DeepSeek',
      capabilities: {
        // The provider's API has no embeddings endpoint (docs read on 2026-12-31)
        embeddings: false,
        streaming: true,
        // V4 accepts OpenAI-style image_url content (vision rolled out to
        // the API with the V4 generation, 2026)
        multiModal: true,
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 1_000_000, // V4 default context window
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
      },
      config: {
        baseURL: deepseekConfig.baseURL,
      },
    });
  }

  /**
   * Estimate the cost at the listed price of the model, null when it has none.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = request.parameters?.model || this.config.defaultModel;
    return estimateListedCost('deepseek', model, request);
  }
}

/**
 * Create a DeepSeek backend adapter.
 *
 * @param config - Adapter configuration
 * @returns DeepSeek backend adapter
 *
 * @example
 * ```typescript
 * import { createDeepSeekAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createDeepSeekAdapter({
 *   apiKey: process.env.DEEPSEEK_API_KEY,
 * });
 * ```
 */
export function createDeepSeekAdapter(config: ApiKeyBackendAdapterConfig): DeepSeekBackendAdapter {
  return new DeepSeekBackendAdapter(config);
}
