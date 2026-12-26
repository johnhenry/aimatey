/**
 * SambaNova Cloud Backend Adapter
 *
 * Adapts Universal IR to SambaNova Cloud API (OpenAI-compatible).
 * SambaNova provides high-throughput AI inference on custom RDU hardware.
 *
 * @module
 */

import { OpenAIBackendAdapter, type OpenAIRequest, type OpenAIResponse } from './openai.js';
import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  IRChatRequest,
} from '@johnhenry/aimatey-types';
import { safeFetch } from '../safe-fetch.js';
import { estimateListedCost } from '../pricing.js';

/**
 * Backend adapter for SambaNova Cloud API.
 *
 * SambaNova Cloud delivers fast, cost-efficient inference on proprietary
 * Reconfigurable Dataflow Unit (RDU) hardware. The API is OpenAI-compatible,
 * making it easy to switch from other providers.
 *
 * @example Basic Usage
 * ```typescript
 * import { SambaNovaBackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new SambaNovaBackendAdapter({
 *   apiKey: process.env.SAMBANOVA_API_KEY,
 * });
 * ```
 *
 * @example With Meta Llama Model
 * ```typescript
 * const adapter = new SambaNovaBackendAdapter({
 *   apiKey: process.env.SAMBANOVA_API_KEY,
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Hello!' }],
 *   parameters: {
 *     model: 'Meta-Llama-3.1-70B-Instruct',
 *   },
 * });
 * ```
 *
 * @example Streaming
 * ```typescript
 * const stream = adapter.executeStream({
 *   messages: [{ role: 'user', content: 'Tell me a story.' }],
 *   parameters: {
 *     model: 'Meta-Llama-3.1-8B-Instruct',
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
export class SambaNovaBackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: ApiKeyBackendAdapterConfig) {
    const sambaNovaConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL || 'https://api.sambanova.ai/v1',
      defaultModel: config.defaultModel || 'Meta-Llama-3.1-8B-Instruct',
    };

    super(sambaNovaConfig, {
      name: 'sambanova-backend',
      version: '1.0.0',
      provider: 'SambaNova',
      capabilities: {
        // No verified embeddings endpoint; opt out of the inherited embed()
        embeddings: false,
        streaming: true,
        multiModal: false,
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 131072,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 4,
      },
      config: {
        baseURL: sambaNovaConfig.baseURL,
      },
    });
  }

  /**
   * Health check for SambaNova Cloud API.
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
   * Estimate cost for SambaNova Cloud.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- BackendAdapter interface is async
  /**
   * Estimate cost at the listed price of the model; null when none is known.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = request.parameters?.model || this.config.defaultModel;
    return estimateListedCost('sambanova', model, request);
  }
}

/**
 * Create a SambaNova Cloud backend adapter.
 *
 * @param config - Adapter configuration
 * @returns SambaNova Cloud backend adapter
 *
 * @example
 * ```typescript
 * import { createSambaNovaAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createSambaNovaAdapter({
 *   apiKey: process.env.SAMBANOVA_API_KEY,
 * });
 * ```
 */
export function createSambaNovaAdapter(
  config: ApiKeyBackendAdapterConfig
): SambaNovaBackendAdapter {
  return new SambaNovaBackendAdapter(config);
}
