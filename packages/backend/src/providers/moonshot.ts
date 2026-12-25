/**
 * Moonshot AI (Kimi) Backend Adapter
 *
 * Adapts Universal IR to Moonshot AI API (OpenAI-compatible).
 * Moonshot AI provides Kimi models with support for long context windows up to 128K tokens.
 *
 * @module
 */

import { OpenAIBackendAdapter, type OpenAIRequest, type OpenAIResponse } from './openai.js';
import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  IRChatRequest,
} from '@johnhenry/aimatey-types';
import { estimateTokens } from '../shared.js';
import { safeFetch } from '../safe-fetch.js';

/**
 * Backend adapter for Moonshot AI (Kimi) API.
 *
 * Moonshot AI offers Kimi models with exceptional long-context capabilities,
 * supporting up to 128K tokens. The API is OpenAI-compatible.
 *
 * @example Basic Usage
 * ```typescript
 * import { MoonshotBackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new MoonshotBackendAdapter({
 *   apiKey: process.env.MOONSHOT_API_KEY,
 * });
 * ```
 *
 * @example With Long Context Model
 * ```typescript
 * const adapter = new MoonshotBackendAdapter({
 *   apiKey: process.env.MOONSHOT_API_KEY,
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Summarize this long document...' }],
 *   parameters: {
 *     model: 'moonshot-v1-128k', // 128K context window
 *   },
 * });
 * ```
 *
 * @example Streaming
 * ```typescript
 * const stream = adapter.executeStream({
 *   messages: [{ role: 'user', content: 'Hello, Kimi!' }],
 *   parameters: {
 *     model: 'moonshot-v1-8k',
 *   },
 * });
 *
 * for await (const chunk of stream) {
 *   if (chunk.type === 'content') {
 *     process.stdout.write(chunk.delta);
 *   }
 * }
 * ```
 */
export class MoonshotBackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: ApiKeyBackendAdapterConfig) {
    const moonshotConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL || 'https://api.moonshot.cn/v1',
      defaultModel: config.defaultModel || 'kimi-k3',
    };

    super(moonshotConfig, {
      name: 'moonshot-backend',
      version: '1.0.0',
      provider: 'Moonshot AI',
      capabilities: {
        // No verified embeddings endpoint; opt out of the inherited embed()
        embeddings: false,
        streaming: true,
        multiModal: true, // Kimi K3 supports native multimodal input
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 1048576, // Kimi K3's 1,048,576-token context window
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 5,
      },
      config: {
        baseURL: moonshotConfig.baseURL,
      },
    });
  }

  /**
   * Health check for Moonshot AI API.
   */
  async healthCheck(): Promise<boolean> {
    try {
      const response = await safeFetch(`${this.baseURL}/models`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          ...this.config.headers,
        },
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Estimate cost for Moonshot AI.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- BackendAdapter interface is async
  async estimateCost(request: IRChatRequest): Promise<number | null> {
    // Moonshot AI pricing per 1M tokens (USD)
    const pricing: Record<string, { input: number; output: number }> = {
      'moonshot-v1-8k': { input: 1.63, output: 1.63 },
      'moonshot-v1-32k': { input: 3.26, output: 3.26 },
      'moonshot-v1-128k': { input: 8.15, output: 8.15 },
    };

    const model = request.parameters?.model || this.config.defaultModel || '';
    const modelPricing = pricing[model];

    if (!modelPricing) {
      return null;
    }

    const inputTokens = estimateTokens(request);

    const outputTokens = request.parameters?.maxTokens || 1024;

    const inputCost = (inputTokens / 1_000_000) * modelPricing.input;
    const outputCost = (outputTokens / 1_000_000) * modelPricing.output;

    return inputCost + outputCost;
  }
}

/**
 * Create a Moonshot AI backend adapter.
 *
 * @param config - Adapter configuration
 * @returns Moonshot AI backend adapter
 *
 * @example
 * ```typescript
 * import { createMoonshotAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createMoonshotAdapter({
 *   apiKey: process.env.MOONSHOT_API_KEY,
 * });
 * ```
 */
export function createMoonshotAdapter(config: ApiKeyBackendAdapterConfig): MoonshotBackendAdapter {
  return new MoonshotBackendAdapter(config);
}
