/**
 * LM Studio Backend Adapter
 *
 * Adapts Universal IR to LM Studio local API (OpenAI-compatible).
 * LM Studio runs models locally on your machine with zero cost.
 *
 * @module
 */

import { OpenAIBackendAdapter, type OpenAIRequest, type OpenAIResponse } from './openai.js';
import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  BackendAdapterConfig,
  IRChatRequest,
} from '@johnhenry/aimatey-types';
import { safeFetch } from '../safe-fetch.js';

/**
 * Backend adapter for LM Studio local API.
 *
 * LM Studio provides a local OpenAI-compatible API server for running
 * models on your own hardware. Perfect for privacy, development, and cost savings.
 *
 * @example Basic Usage
 * ```typescript
 * import { LMStudioBackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new LMStudioBackendAdapter({
 *   baseURL: 'http://localhost:1234/v1', // Default LM Studio port
 * });
 * ```
 *
 * @example With Custom Model
 * ```typescript
 * const adapter = new LMStudioBackendAdapter({
 *   baseURL: 'http://localhost:1234/v1',
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Hello!' }],
 *   parameters: {
 *     model: 'local-model', // Use whatever model is loaded in LM Studio
 *   },
 * });
 * ```
 *
 * @example Privacy-Focused Local Inference
 * ```typescript
 * import { createBridge } from '@johnhenry/aimatey';
 *
 * const bridge = createBridge({
 *   backend: new LMStudioBackendAdapter({
 *     baseURL: 'http://localhost:1234/v1',
 *   }),
 * });
 *
 * // All requests stay on your local machine
 * const response = await bridge.chat({
 *   messages: [{ role: 'user', content: 'Sensitive data here' }],
 * });
 * ```
 */
export class LMStudioBackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: BackendAdapterConfig) {
    // LM Studio default endpoint
    const lmstudioConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL || 'http://localhost:1234/v1',
      // LM Studio doesn't require API key for local usage
      apiKey: config.apiKey || 'not-needed',
      // Without this, the adapter silently inherits OpenAIBackendAdapter's
      // 'gpt-5.6-terra' fallback, which no local LM Studio server serves.
      // There's no cloud "flagship" here - LM Studio ignores this value for
      // single-model setups and otherwise expects the id of whatever model
      // the user has loaded locally.
      defaultModel: config.defaultModel || 'local-model',
    };

    // Pass LM Studio-specific metadata to parent constructor
    super(lmstudioConfig, {
      name: 'lmstudio-backend',
      version: '1.0.0',
      provider: 'LM Studio',
      capabilities: {
        embeddings: true, // Needs an embedding model that is loaded
        streaming: true,
        multiModal: false, // Depends on loaded model
        tools: true, // Depends on loaded model
        structuredOutput: 'native',
        maxContextTokens: 32000, // Varies by loaded model
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: true,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
      },
      config: {
        baseURL: lmstudioConfig.baseURL,
      },
    });
  }

  /** The models are those that you downloaded, so the request names one. */
  protected override get defaultEmbedModel(): undefined {
    return undefined;
  }

  /**
   * Health check for LM Studio.
   */
  async healthCheck(): Promise<boolean> {
    try {
      // LM Studio doesn't require auth for local requests
      const response = await safeFetch(`${this.baseURL}/models`, {
        baseURL: this.baseURL,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Estimate cost for LM Studio (always $0 - local inference).
   */
  estimateCost(_request: IRChatRequest): Promise<number | null> {
    // LM Studio is free - runs locally
    return Promise.resolve(0);
  }
}

/**
 * Create an LM Studio backend adapter.
 *
 * @param config - Adapter configuration
 * @returns LM Studio backend adapter
 *
 * @example Default Configuration
 * ```typescript
 * import { createLMStudioAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createLMStudioAdapter({});
 * ```
 *
 * @example Custom Port
 * ```typescript
 * const adapter = createLMStudioAdapter({
 *   baseURL: 'http://localhost:8080/v1',
 * });
 * ```
 */
export function createLMStudioAdapter(config: BackendAdapterConfig = {}): LMStudioBackendAdapter {
  return new LMStudioBackendAdapter(config);
}
