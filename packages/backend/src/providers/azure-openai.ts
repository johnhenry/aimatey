/**
 * Azure OpenAI Backend Adapter
 *
 * Adapts Universal IR to Azure OpenAI Chat Completions API.
 * Azure OpenAI is OpenAI-compatible with enterprise features and deployment-based routing.
 *
 * @module
 */

import type {
  BackendAdapter,
  ApiKeyBackendAdapterConfig,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';
import type {
  IRChatRequest,
  IRChatResponse,
  IRChatStream,
  IRMessage,
  IRStreamChunk,
} from '@johnhenry/aimatey-types';
import {
  AdapterConversionError,
  ProviderError,
  StreamError,
  ErrorCode,
} from '@johnhenry/aimatey-errors';
import { normalizeSystemMessages } from '@johnhenry/aimatey-utils';
import { getEffectiveStreamMode, mergeStreamingConfig } from '@johnhenry/aimatey-utils';
import {
  withMediaWarning,
  buildStructuredOutputFallbackMessages,
  extractStructuredOutputJSON,
  buildResponseFormatFallbackWarning,
  buildOpenAICompatResponseMessage,
  buildOpenAICompatToolFields,
  buildStreamDoneMessage,
  convertIRMessageToOpenAICompat,
  openAICompatContentToText,
  ToolCallAssembler,
  type OpenAICompatToolFields,
  caughtErrorChunk,
  readOpenAICompatChatSSE,
  streamFailureChunk,
  streamInterruptedFailure,
  mapOpenAICompatFinishReason,
  requestError,
  promptCacheDetails,
} from '../shared.js';
import { peekModel } from '../stream-model.js';
import { httpError, safeFetch } from '../safe-fetch.js';
import { linkRequest } from '../stream-abort.js';
import { estimateListedCost } from '../pricing.js';

// ============================================================================
// Azure OpenAI API Types (OpenAI-compatible with Azure extensions)
// ============================================================================

export type AzureOpenAIMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }
    >;

export interface AzureOpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: AzureOpenAIMessageContent | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

export interface AzureOpenAIRequest extends OpenAICompatToolFields {
  messages: AzureOpenAIMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string[];
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
  seed?: number;
  // Note: model is NOT sent in Azure OpenAI requests (deployment is in URL)
}

export interface AzureOpenAIResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: AzureOpenAIMessage;
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
    content_filter_results?: any; // Azure content filtering
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface AzureOpenAIStreamChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: 'assistant';
      content?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: 'function';
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
    content_filter_results?: any;
  }>;
}

export interface AzureOpenAIConfig extends ApiKeyBackendAdapterConfig {
  resourceName?: string; // Azure resource name
  deploymentId?: string; // Azure deployment ID
  apiVersion?: string; // Azure API version (default: '2024-10-21', a generally available one)
}

// ============================================================================
// Azure OpenAI Backend Adapter
// ============================================================================

/**
 * Backend adapter for Azure OpenAI Chat Completions API.
 *
 * Features:
 * - OpenAI-compatible with deployment-based routing
 * - Enterprise features (SLA, private endpoints, VNet)
 * - Content filtering (configurable)
 * - Vision model support
 * - Function calling support
 * - Seed support for reproducibility
 * - Enterprise pricing with consumption-based billing
 */
export class AzureOpenAIBackendAdapter implements BackendAdapter<
  AzureOpenAIRequest,
  AzureOpenAIResponse
> {
  readonly metadata: AdapterMetadata;
  private readonly config: AzureOpenAIConfig;
  private readonly resourceName: string;
  private readonly deploymentId: string;
  private readonly apiVersion: string;
  private readonly baseURL: string;

  constructor(config: AzureOpenAIConfig) {
    this.config = config;

    // Extract Azure-specific config
    this.resourceName = config.resourceName || '';
    this.deploymentId = config.deploymentId || config.defaultModel || 'gpt-4o';
    this.apiVersion = config.apiVersion || '2024-10-21';

    // Construct base URL from resource name or use provided baseURL
    if (config.baseURL) {
      this.baseURL = config.baseURL;
    } else if (this.resourceName) {
      this.baseURL = `https://${this.resourceName}.openai.azure.com`;
    } else {
      throw new AdapterConversionError({
        code: ErrorCode.ADAPTER_CONVERSION_ERROR,
        message: 'Azure OpenAI requires either baseURL or resourceName in config',
        provenance: { backend: 'azure-openai-backend' },
      });
    }

    this.metadata = {
      name: 'azure-openai-backend',
      version: '1.0.0',
      provider: 'Azure OpenAI',
      capabilities: {
        streaming: true,
        multiModal: true, // Vision models available
        tools: true, // Function calling
        structuredOutput: 'fallback',
        maxContextTokens: 128000,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
        supportsTemperature: true,
        supportsTopP: true,
        supportsTopK: false,
        supportsSeed: true,
        supportsFrequencyPenalty: true,
        supportsPresencePenalty: true,
        maxStopSequences: 4,
      },
      config: {
        baseURL: this.baseURL,
        resourceName: this.resourceName,
        deploymentId: this.deploymentId,
        apiVersion: this.apiVersion,
      },
    };
  }

  /**
   * Get deployment ID from request or config.
   */
  private getDeploymentId(request: IRChatRequest): string {
    return request.parameters?.model || this.deploymentId;
  }

  /**
   * Build endpoint URL for a specific deployment.
   */
  private buildEndpointURL(deploymentId: string, endpoint: string): string {
    return `${this.baseURL}/openai/deployments/${deploymentId}${endpoint}?api-version=${this.apiVersion}`;
  }

  /**
   * Convert IR to Azure OpenAI format.
   */
  public fromIR(request: IRChatRequest): AzureOpenAIRequest {
    const { messages } = normalizeSystemMessages(
      buildStructuredOutputFallbackMessages(request.messages, request.responseFormat),
      this.metadata.capabilities.systemMessageStrategy,
      this.metadata.capabilities.supportsMultipleSystemMessages
    );

    const azureMessages = messages.flatMap((msg) =>
      convertIRMessageToOpenAICompat(msg, this.metadata.name)
    ) as AzureOpenAIMessage[];

    const azureRequest: AzureOpenAIRequest = {
      messages: azureMessages,
      temperature: request.parameters?.temperature,
      max_tokens: request.parameters?.maxTokens,
      top_p: request.parameters?.topP,
      frequency_penalty: request.parameters?.frequencyPenalty,
      presence_penalty: request.parameters?.presencePenalty,
      stop: request.parameters?.stopSequences ? [...request.parameters.stopSequences] : undefined,
      stream: request.stream || false,
    };

    // Add seed if provided
    if (request.parameters?.seed !== undefined) {
      azureRequest.seed = request.parameters.seed;
    }

    Object.assign(azureRequest, buildOpenAICompatToolFields(request));

    return azureRequest;
  }

  /**
   * Convert Azure OpenAI response to IR.
   */
  public toIR(
    response: AzureOpenAIResponse,
    originalRequest: IRChatRequest,
    latencyMs: number
  ): IRChatResponse {
    const choice = response.choices[0];
    if (!choice) {
      throw new ProviderError({
        code: ErrorCode.PROVIDER_ERROR,
        message: 'No choices returned in response',
        isRetryable: false,
        provenance: { backend: this.metadata.name },
      });
    }

    const rawContent = openAICompatContentToText(choice.message.content);

    const message: IRMessage = buildOpenAICompatResponseMessage(
      choice.message.role === 'assistant' ? 'assistant' : 'user',
      originalRequest.responseFormat ? extractStructuredOutputJSON(rawContent) : rawContent,
      choice.message.tool_calls,
      { finishReason: choice.finish_reason, backendName: this.metadata.name, response }
    );

    const extraWarnings = [
      ...(originalRequest.responseFormat
        ? [buildResponseFormatFallbackWarning(this.metadata.name)]
        : []),
    ];

    return {
      message,
      finishReason: mapOpenAICompatFinishReason(choice.finish_reason),
      usage: response.usage
        ? {
            promptTokens: response.usage.prompt_tokens,
            completionTokens: response.usage.completion_tokens,
            totalTokens: response.usage.total_tokens,
            ...promptCacheDetails(response.usage),
          }
        : undefined,
      metadata: {
        ...originalRequest.metadata,
        providerResponseId: response.id,
        provenance: {
          ...originalRequest.metadata.provenance,
          backend: this.metadata.name,
          locality: 'external',
          servedModel: response.model,
          requestedModel: this.getDeploymentId(originalRequest),
        },
        custom: {
          ...originalRequest.metadata.custom,
          latencyMs,
          ...(choice.content_filter_results
            ? { azure_content_filter: choice.content_filter_results }
            : {}),
          ...(originalRequest.responseFormat ? { responseFormatEnforced: false } : {}),
        },
        warnings: extraWarnings.length
          ? [...(originalRequest.metadata.warnings ?? []), ...extraWarnings]
          : originalRequest.metadata.warnings,
      },
      raw: response as unknown as Record<string, unknown>,
    };
  }

  /**
   * Execute non-streaming request.
   */
  async execute(request: IRChatRequest, signal?: AbortSignal): Promise<IRChatResponse> {
    request = withMediaWarning(request, this.metadata.name, {
      image: true,
      parameters: ['seed', 'frequencyPenalty', 'presencePenalty', 'stopSequences'],
    });
    const link = linkRequest(signal, this.config.timeout);
    try {
      const azureRequest = this.fromIR(request);
      azureRequest.stream = false;

      const deploymentId = this.getDeploymentId(request);
      const url = this.buildEndpointURL(deploymentId, '/chat/completions');

      const startTime = Date.now();
      const response = await safeFetch(url, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(azureRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      const data = (await response.json()) as AzureOpenAIResponse;
      return this.toIR(data, request, Date.now() - startTime);
    } catch (error) {
      throw requestError(error, 'Azure OpenAI', this.metadata.name, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Execute streaming request.
   */
  async *executeStream(request: IRChatRequest, signal?: AbortSignal): IRChatStream {
    request = withMediaWarning(request, this.metadata.name, {
      image: true,
      parameters: ['seed', 'frequencyPenalty', 'presencePenalty', 'stopSequences'],
    });
    let sequence = 0;
    const link = linkRequest(signal, this.config.timeout);
    try {
      const azureRequest = this.fromIR(request);
      azureRequest.stream = true;
      // Azure added this parameter in 2024-09-01-preview; older versions reject it.
      if (this.apiVersion >= '2024-09-01') {
        azureRequest.stream_options = { include_usage: true };
      }

      const streamingConfig = mergeStreamingConfig(this.config.streaming);
      const effectiveMode = getEffectiveStreamMode(request.streamMode, undefined, streamingConfig);
      const includeBoth = streamingConfig.includeBoth || effectiveMode === 'accumulated';

      const deploymentId = this.getDeploymentId(request);
      const url = this.buildEndpointURL(deploymentId, '/chat/completions');

      const response = await safeFetch(url, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(azureRequest),
        signal: link.signal,
      });

      if (!response.ok) {
        throw await httpError(response, { backend: this.metadata.name });
      }

      if (!response.body) {
        throw new StreamError({
          code: ErrorCode.STREAM_ERROR,
          message: 'No response body',
          provenance: { backend: this.metadata.name },
        });
      }
      let contentBuffer = '';
      const toolAssembler = new ToolCallAssembler();

      const answer = await peekModel(response.body, link.signal);
      link.started();
      yield {
        type: 'start',
        sequence: sequence++,
        metadata: {
          ...request.metadata,
          provenance: {
            ...request.metadata.provenance,
            backend: this.metadata.name,
            locality: 'external',
            servedModel: answer.model,
            requestedModel: this.getDeploymentId(request),
          },
        },
      };

      // Frame parsing, in-stream error events and malformed frames are handled
      // by the shared reader, so a failed or cut-off stream ends in an `error`
      // chunk instead of looking complete (#197).
      let doneYielded = false;
      for await (const event of readOpenAICompatChatSSE(answer.body, this.metadata.name)) {
        if (event.type === 'done') {
          continue;
        }
        if (event.type === 'failure') {
          yield streamFailureChunk(event, sequence++);
          return;
        }

        const chunk = event.value as AzureOpenAIStreamChunk;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;

        if (delta) {
          contentBuffer += delta;

          const contentChunk: IRStreamChunk = {
            type: 'content',
            sequence: sequence++,
            delta: delta,
            role: 'assistant',
          };

          if (includeBoth) {
            (contentChunk as any).accumulated = contentBuffer;
          }

          yield contentChunk;
        }

        yield* toolAssembler.ingest(choice?.delta?.tool_calls, () => sequence++);

        if (choice?.finish_reason && !doneYielded) {
          doneYielded = true;
          const doneChunk: IRStreamChunk = {
            type: 'done',
            sequence: sequence++,
            finishReason: mapOpenAICompatFinishReason(choice.finish_reason),
            message: buildStreamDoneMessage(contentBuffer, toolAssembler.calls),
            ...(event.usage && { usage: event.usage }),
            ...(event.interrupted && { interrupted: event.interrupted }),
          };

          // Include content filter results if present
          if (choice.content_filter_results) {
            (doneChunk as any).azure_content_filter = choice.content_filter_results;
          }

          yield doneChunk;
        }
      }

      // The body ended without a finish_reason: the connection was cut short.
      if (!doneYielded) {
        yield streamFailureChunk(
          streamInterruptedFailure(this.metadata.name, contentBuffer.length),
          sequence++
        );
      }
    } catch (error) {
      yield caughtErrorChunk(error, sequence++, signal);
    } finally {
      link.close();
    }
  }

  /**
   * Get HTTP headers.
   * Azure uses api-key header instead of Authorization Bearer.
   */
  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'api-key': this.config.apiKey, // Azure-specific header
    };

    return { ...headers, ...this.config.headers };
  }

  /**
   * Health check.
   */
  async healthCheck(): Promise<boolean> {
    try {
      // Azure doesn't have a /models endpoint; we'll check a specific deployment
      const url = this.buildEndpointURL(this.deploymentId, '/chat/completions');

      const response = await safeFetch(url, {
        baseURL: this.baseURL,
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        }),
        signal: AbortSignal.timeout(5000),
      });

      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Estimate cost at the prices of OpenAI, when the deployment has the name of its model.
   * Azure can have other prices for some time, and regional deployments cost more.
   */
  estimateCost(request: IRChatRequest): Promise<number | null> {
    const model = this.getDeploymentId(request).replace('gpt-35', 'gpt-3.5');
    return estimateListedCost('openai', model, request);
  }
}
