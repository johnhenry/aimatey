/**
 * NVIDIA Backend Adapter
 *
 * Adapts Universal IR to NVIDIA NIM (NVIDIA Inference Microservices) API.
 * NVIDIA NIM provides optimized inference for various models with OpenAI-compatible endpoints.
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

/**
 * Backend adapter for NVIDIA NIM API.
 *
 * NVIDIA NIM (NVIDIA Inference Microservices) provides optimized inference
 * with OpenAI-compatible API. Supports various models including Llama,
 * Mistral, and other popular open-source models.
 *
 * @example Basic Usage
 * ```typescript
 * import { NVIDIABackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new NVIDIABackendAdapter({
 *   apiKey: process.env.NVIDIA_API_KEY,
 * });
 * ```
 *
 * @example With Specific Model
 * ```typescript
 * const adapter = new NVIDIABackendAdapter({
 *   apiKey: process.env.NVIDIA_API_KEY,
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Hello!' }],
 *   parameters: {
 *     model: 'qwen/qwen4-35b-a3b',
 *   },
 * });
 * ```
 *
 * @example With Custom NIM Endpoint
 * ```typescript
 * const adapter = new NVIDIABackendAdapter({
 *   apiKey: process.env.NVIDIA_API_KEY,
 *   baseURL: 'https://your-nim-endpoint.nvidia.com/v1',
 *   defaultModel: 'the-model-that-it-serves',
 * });
 * ```
 *
 * @example Streaming with NVIDIA NIM
 * ```typescript
 * const stream = adapter.executeStream({
 *   messages: [{ role: 'user', content: 'Tell me a story' }],
 *   parameters: {
 *     model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
 *   },
 * });
 *
 * for await (const chunk of stream) {
 *   if (chunk.type === 'content') {
 *     console.log(chunk.delta);
 *   }
 * }
 * ```
 */
export class NVIDIABackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: ApiKeyBackendAdapterConfig) {
    // NVIDIA NIM API endpoint
    const nvidiaConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL || 'https://integrate.api.nvidia.com/v1',
      // Without this, the adapter silently inherits OpenAIBackendAdapter's
      // 'gpt-5.6-terra' fallback, which NVIDIA NIM does not serve.
      defaultModel: config.defaultModel || 'nvidia/nemotron-3.5-lightning-30b-a3b',
    };

    // Pass NVIDIA-specific metadata to parent constructor
    super(nvidiaConfig, {
      name: 'nvidia-backend',
      version: '1.0.0',
      provider: 'NVIDIA',
      capabilities: {
        streaming: true,
        multiModal: false, // Most NIM models are text-only
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 128000, // Varies by model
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
        baseURL: nvidiaConfig.baseURL,
      },
    });
  }

  /**
   * Health check for NVIDIA NIM API.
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
   * NVIDIA publishes no price for each token, so there is no estimate.
   */
  estimateCost(_request: IRChatRequest): Promise<number | null> {
    return Promise.resolve(null);
  }
}

/**
 * Create an NVIDIA NIM backend adapter.
 *
 * @param config - Adapter configuration
 * @returns NVIDIA backend adapter
 *
 * @example
 * ```typescript
 * import { createNVIDIAAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createNVIDIAAdapter({
 *   apiKey: process.env.NVIDIA_API_KEY,
 * });
 * ```
 *
 * @example Self-Hosted NIM
 * ```typescript
 * const adapter = createNVIDIAAdapter({
 *   baseURL: 'http://localhost:8000/v1',
 *   apiKey: 'not-needed', // Self-hosted may not need API key
 * });
 * ```
 */
export function createNVIDIAAdapter(config: ApiKeyBackendAdapterConfig): NVIDIABackendAdapter {
  return new NVIDIABackendAdapter(config);
}
