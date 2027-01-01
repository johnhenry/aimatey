/**
 * Groq Backend Adapter
 *
 * Adapts Universal IR to Groq API (OpenAI-compatible).
 * Groq provides ultra-fast inference with LPU (Language Processing Unit) technology.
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
 * Backend adapter for Groq API.
 *
 * Groq uses an OpenAI-compatible API with ultra-fast inference speeds.
 * Known for extremely low latency responses.
 *
 * @example Basic Usage
 * ```typescript
 * import { GroqBackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new GroqBackendAdapter({
 *   apiKey: process.env.GROQ_API_KEY,
 * });
 * ```
 *
 * @example With Fast Models
 * ```typescript
 * const adapter = new GroqBackendAdapter({
 *   apiKey: process.env.GROQ_API_KEY,
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Hello!' }],
 *   parameters: {
 *     model: 'openai/gpt-oss-120b', // Fast and capable
 *   },
 * });
 * ```
 *
 * @example Streaming for Ultra-Fast Responses
 * ```typescript
 * const stream = adapter.executeStream({
 *   messages: [{ role: 'user', content: 'Tell me a story' }],
 *   parameters: {
 *     model: 'openai/gpt-oss-20b', // Optimized for speed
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
export class GroqBackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: ApiKeyBackendAdapterConfig) {
    // Groq API endpoint
    const groqConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL || 'https://api.groq.com/openai/v1',
      defaultModel: config.defaultModel || 'openai/gpt-oss-20b',
    };

    // Pass Groq-specific metadata to parent constructor
    super(groqConfig, {
      name: 'groq-backend',
      version: '1.0.0',
      provider: 'Groq',
      capabilities: {
        // The provider's API has no embeddings endpoint (docs read on 2026-12-31)
        embeddings: false,
        streaming: true,
        multiModal: false, // Groq currently focuses on text
        tools: true,
        structuredOutput: 'native',
        maxContextTokens: 128000, // Varies by model, some support 128K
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
        baseURL: groqConfig.baseURL,
      },
    });
  }

  /**
   * Health check for Groq API.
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
   * Estimate cost at the listed price of the model; null when none is known.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = request.parameters?.model || this.config.defaultModel;
    return estimateListedCost('groq', model, request);
  }
}

/**
 * Create a Groq backend adapter.
 *
 * @param config - Adapter configuration
 * @returns Groq backend adapter
 *
 * @example
 * ```typescript
 * import { createGroqAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createGroqAdapter({
 *   apiKey: process.env.GROQ_API_KEY,
 * });
 * ```
 */
export function createGroqAdapter(config: ApiKeyBackendAdapterConfig): GroqBackendAdapter {
  return new GroqBackendAdapter(config);
}
