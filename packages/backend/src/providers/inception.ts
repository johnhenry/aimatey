/**
 * Inception Labs (Mercury) Backend Adapter
 *
 * Adapts Universal IR to Inception Labs API (OpenAI-compatible).
 * Inception Labs offers Mercury, a text diffusion language model with fast generation speeds.
 *
 * Inception's API stops serving requests after 2026-12-28:
 * https://docs.inceptionlabs.ai/support/wind-down
 * This module (the `@johnhenry/aimatey-backend/inception` subpath) is deprecated and will be
 * removed in the next major version.
 *
 * @deprecated Use the adapter of another provider.
 * @module
 */

import { OpenAIBackendAdapter, type OpenAIRequest, type OpenAIResponse } from './openai.js';
import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRDecisionRequest,
  IRDecisionResponse,
} from '@johnhenry/aimatey-types';
import {
  buildImageDroppedWarning,
  decideViaSystemOne,
  estimateSystemOneCost,
} from '../decisions/systemone-client.js';
import { safeFetch } from '../safe-fetch.js';
import { estimateListedCost } from '../pricing.js';

const DEPRECATION_MESSAGE =
  "InceptionBackendAdapter is deprecated: Inception's API stops serving requests after 2026-12-28. " +
  'The adapter will be removed in the next major version of @johnhenry/aimatey-backend. ' +
  'Use the adapter of another provider.';

let deprecationWarned = false;

/** Print the deprecation once per process, on the first request. */
function warnDeprecated(): void {
  if (!deprecationWarned) {
    deprecationWarned = true;
    console.warn(DEPRECATION_MESSAGE);
  }
}

/**
 * Backend adapter for Inception Labs (Mercury) API.
 *
 * @deprecated Inception's API stops serving requests after 2026-12-28. The first request prints a
 * warning. Use the adapter of another provider; this class will be removed in the next major
 * version.
 *
 * Inception Labs provides Mercury, a text diffusion LLM designed for high-speed
 * code generation and text tasks. The API is OpenAI-compatible.
 *
 * @example Basic Usage
 * ```typescript
 * import { InceptionBackendAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = new InceptionBackendAdapter({
 *   apiKey: process.env.INCEPTION_API_KEY,
 * });
 * ```
 *
 * @example With Coding Model
 * ```typescript
 * const adapter = new InceptionBackendAdapter({
 *   apiKey: process.env.INCEPTION_API_KEY,
 * });
 *
 * const response = await adapter.execute({
 *   messages: [{ role: 'user', content: 'Write a function to reverse a string in Python.' }],
 *   parameters: {
 *     model: 'mercury-3',
 *   },
 * });
 * ```
 *
 * @example Streaming
 * ```typescript
 * const stream = adapter.executeStream({
 *   messages: [{ role: 'user', content: 'Explain recursion.' }],
 *   parameters: {
 *     model: 'mercury-3',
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
export class InceptionBackendAdapter
  extends OpenAIBackendAdapter
  implements BackendAdapter<OpenAIRequest, OpenAIResponse>
{
  constructor(config: ApiKeyBackendAdapterConfig) {
    const inceptionConfig: ApiKeyBackendAdapterConfig = {
      ...config,
      baseURL: config.baseURL || 'https://api.inceptionlabs.ai/v1',
      defaultModel: config.defaultModel || 'mercury-3',
    };

    super(inceptionConfig, {
      name: 'inception-backend',
      version: '1.0.0',
      provider: 'Inception Labs',
      capabilities: {
        // The provider's API has no embeddings endpoint (docs read on 2026-12-31)
        embeddings: false,
        streaming: true,
        multiModal: false,
        tools: true, // Function calling (inherited OpenAI-compatible tools mapping)
        structuredOutput: 'native',
        maxContextTokens: 1_000_000,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: false,
        supportsFrequencyPenalty: false,
        supportsPresencePenalty: false,
        maxStopSequences: 4,
        // Typed decisions: native endpoint unverified, see decide().
        decisions: true,
        decisionModels: ['mercury-decide'],
        decisionTypes: ['choice', 'score', 'noul'],
        decisionImages: false,
      },
      config: {
        baseURL: inceptionConfig.baseURL,
      },
    });
  }

  /**
   * Execute non-streaming request.
   */
  override execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    warnDeprecated();
    return super.execute(request, signal);
  }

  /**
   * Execute streaming request.
   */
  override async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    warnDeprecated();
    yield* super.executeStream(request, signal);
  }

  /**
   * Answer a typed-decision request with Mercury Decide.
   *
   * UNVERIFIED: this assumes the System One shape at `<baseURL>/systemone`
   * (the same path Jev and Ollama use). Images are not supported and are
   * dropped with a warning.
   */
  decide(request: IRDecisionRequest, signal?: AbortSignal): Promise<IRDecisionResponse> {
    warnDeprecated();
    return decideViaSystemOne(request, {
      url: `${this.baseURL.replace(/\/+$/, '')}/systemone`,
      baseURL: this.baseURL,
      dialect: 'systemone',
      model: request.parameters?.model || 'mercury-decide',
      sendImages: false,
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        ...this.config.headers,
      },
      signal,
      backendName: this.metadata.name,
      provider: 'inception',
      warnings: buildImageDroppedWarning(request, this.metadata.name, 'Mercury Decide'),
    });
  }

  /** Registry price for `mercury-decide` (free on OpenRouter at launch). */
  estimateDecisionCost(request: IRDecisionRequest): Promise<number | null> {
    return Promise.resolve(
      estimateSystemOneCost(request, request.parameters?.model || 'mercury-decide')
    );
  }

  /**
   * Health check for Inception Labs API.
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
    return estimateListedCost('inception', model, request);
  }
}

/**
 * Create an Inception Labs backend adapter.
 *
 * @deprecated See {@link InceptionBackendAdapter}.
 *
 * @param config - Adapter configuration
 * @returns Inception Labs backend adapter
 *
 * @example
 * ```typescript
 * import { createInceptionAdapter } from '@johnhenry/aimatey';
 *
 * const adapter = createInceptionAdapter({
 *   apiKey: process.env.INCEPTION_API_KEY,
 * });
 * ```
 */
export function createInceptionAdapter(
  config: ApiKeyBackendAdapterConfig
): InceptionBackendAdapter {
  return new InceptionBackendAdapter(config);
}
