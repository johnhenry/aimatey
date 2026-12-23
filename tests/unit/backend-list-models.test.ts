/**
 * Backend listModels() Tests
 *
 * Comprehensive tests for all backend providers' listModels() implementations.
 * Following TDD approach - tests written before implementation.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  GeminiBackendAdapter,
  MistralBackendAdapter,
  CohereBackendAdapter,
  OllamaBackendAdapter,
  AI21BackendAdapter,
  AnthropicBackendAdapter,
} from '@johnhenry/aimatey-backend';
import {
  DEFAULT_GEMINI_MODELS,
  DEFAULT_MISTRAL_MODELS,
  DEFAULT_COHERE_MODELS,
  DEFAULT_AI21_MODELS,
  DEFAULT_ANTHROPIC_MODELS,
} from '../../packages/backend/src/shared.js';

// ============================================================================
// Test Helpers
// ============================================================================

const mockFetch = (response: any) => {
  global.fetch = vi.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => response,
  });
};

const mockFetchMultiple = (...responses: any[]) => {
  const mock = vi.fn();
  responses.forEach((response) => {
    mock.mockResolvedValueOnce({
      ok: true,
      json: async () => response,
    });
  });
  global.fetch = mock;
  return mock;
};

const mockFetchError = (error: Error) => {
  global.fetch = vi.fn().mockRejectedValueOnce(error);
};

// ============================================================================
// Gemini Backend Tests
// ============================================================================

describe('GeminiBackendAdapter.listModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Clear cache to ensure test isolation
    new GeminiBackendAdapter({ apiKey: 'test' }).invalidateModelCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should return static config models when provided', async () => {
    const adapter = new GeminiBackendAdapter({
      apiKey: 'test-key',
      models: ['gemini-pro', 'gemini-flash'],
    });

    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toHaveLength(2);
    expect(result.models[0].id).toBe('gemini-pro');
  });

  it('should fetch from API and cache result', async () => {
    mockFetch({
      models: [
        {
          name: 'models/gemini-2.0-flash',
          displayName: 'Gemini 2.0 Flash',
          description: 'Fast model',
          inputTokenLimit: 1000000,
          outputTokenLimit: 8192,
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    });

    const adapter = new GeminiBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('remote');
    expect(result.models).toHaveLength(1);
    expect(result.models[0].id).toBe('gemini-2.0-flash');
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Second call should use cache
    const cachedResult = await adapter.listModels();
    expect(cachedResult.source).toBe('remote');
    expect(global.fetch).toHaveBeenCalledTimes(1); // No additional call
  });

  it('should fallback to DEFAULT_GEMINI_MODELS on API error', async () => {
    mockFetchError(new Error('Network error'));

    const adapter = new GeminiBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toEqual(DEFAULT_GEMINI_MODELS);
  });

  it('should respect forceRefresh option', async () => {
    const fetchMock = mockFetchMultiple(
      { models: [{ name: 'models/test-1', supportedGenerationMethods: ['generateContent'] }] },
      { models: [{ name: 'models/test-2', supportedGenerationMethods: ['generateContent'] }] }
    );
    const adapter = new GeminiBackendAdapter({ apiKey: 'test-key' });

    await adapter.listModels(); // Fill cache
    await adapter.listModels({ forceRefresh: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should filter models by capabilities', async () => {
    const adapter = new GeminiBackendAdapter({
      apiKey: 'test-key',
      models: DEFAULT_GEMINI_MODELS,
    });

    const result = await adapter.listModels({
      filter: { supportsVision: true },
    });

    expect(result.models.every((m) => m.capabilities?.supportsVision)).toBe(true);
  });

  it('should have invalidateModelCache method', () => {
    const adapter = new GeminiBackendAdapter({ apiKey: 'test-key' });

    expect(adapter.invalidateModelCache).toBeDefined();
    const result = adapter.invalidateModelCache();
    expect(result).toBe(adapter); // Should return this for chaining
  });
});

// ============================================================================
// Mistral Backend Tests
// ============================================================================

describe('MistralBackendAdapter.listModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Clear cache to ensure test isolation
    new MistralBackendAdapter({ apiKey: 'test' }).invalidateModelCache();
  });

  it('should return static config models when provided', async () => {
    const adapter = new MistralBackendAdapter({
      apiKey: 'test-key',
      models: ['mistral-small', 'mistral-large'],
    });

    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toHaveLength(2);
  });

  it('should fetch from API and cache result', async () => {
    mockFetch({
      object: 'list',
      data: [
        {
          id: 'mistral-small-2501',
          object: 'model',
          created: 1234567890,
          owned_by: 'mistralai',
        },
      ],
    });

    const adapter = new MistralBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('remote');
    expect(result.models).toHaveLength(1);
    expect(result.models[0].id).toBe('mistral-small-2501');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('should fallback to DEFAULT_MISTRAL_MODELS on API error', async () => {
    mockFetchError(new Error('API error'));

    const adapter = new MistralBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toEqual(DEFAULT_MISTRAL_MODELS);
  });

  it('should invalidate cache', async () => {
    const fetchMock = mockFetchMultiple(
      { object: 'list', data: [{ id: 'mistral-1', object: 'model' }] },
      { object: 'list', data: [{ id: 'mistral-2', object: 'model' }] }
    );
    const adapter = new MistralBackendAdapter({ apiKey: 'test-key' });

    await adapter.listModels();
    adapter.invalidateModelCache();
    await adapter.listModels();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ============================================================================
// Cohere Backend Tests
// ============================================================================

describe('CohereBackendAdapter.listModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Clear cache to ensure test isolation
    new CohereBackendAdapter({ apiKey: 'test' }).invalidateModelCache();
  });

  it('should return static config models when provided', async () => {
    const adapter = new CohereBackendAdapter({
      apiKey: 'test-key',
      models: ['command-r', 'command-r-plus'],
    });

    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toHaveLength(2);
  });

  it('should fetch from API and cache result', async () => {
    mockFetch({
      models: [
        {
          name: 'command-r7b',
          endpoints: ['chat'],
        },
      ],
    });

    const adapter = new CohereBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('remote');
    expect(result.models.length).toBeGreaterThan(0);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('should fallback to DEFAULT_COHERE_MODELS on API error', async () => {
    mockFetchError(new Error('Network error'));

    const adapter = new CohereBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toEqual(DEFAULT_COHERE_MODELS);
  });
});

// ============================================================================
// Ollama Backend Tests
// ============================================================================

describe('OllamaBackendAdapter.listModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('should return static config models when provided', async () => {
    const adapter = new OllamaBackendAdapter({
      models: ['llama3.2', 'mistral'],
    });

    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toHaveLength(2);
  });

  it('should fetch from local API', async () => {
    mockFetch({
      models: [
        {
          name: 'llama3.2:latest',
          modified_at: '2024-12-01T12:00:00Z',
          size: 1234567890,
          details: {
            format: 'gguf',
            family: 'llama',
            parameter_size: '3B',
            quantization_level: 'Q4_0',
          },
        },
      ],
    });

    const adapter = new OllamaBackendAdapter({});
    const result = await adapter.listModels();

    expect(result.source).toBe('remote');
    expect(result.models).toHaveLength(1);
    expect(result.models[0].id).toBe('llama3.2:latest');
  });

  it('should handle API error gracefully', async () => {
    mockFetchError(new Error('Ollama not running'));

    const adapter = new OllamaBackendAdapter({});
    const result = await adapter.listModels();

    // Ollama should return empty list when no local models
    expect(result.source).toBe('static');
    expect(result.models).toEqual([]);
  });
});

// ============================================================================
// AI21 Backend Tests (Already Implemented)
// ============================================================================

describe('AI21BackendAdapter.listModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('should return static config models when provided', async () => {
    const adapter = new AI21BackendAdapter({
      apiKey: 'test-key',
      models: ['jamba-mini', 'jamba-large'],
    });

    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toHaveLength(2);
  });

  it('should return DEFAULT_AI21_MODELS when no config', async () => {
    const adapter = new AI21BackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toEqual(DEFAULT_AI21_MODELS);
  });

  it('should filter models by capabilities', async () => {
    const adapter = new AI21BackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels({
      filter: { supportsTools: true },
    });

    expect(result.models.every((m) => m.capabilities?.supportsTools)).toBe(true);
  });
});

// ============================================================================
// Anthropic Backend Tests
// ============================================================================

describe('AnthropicBackendAdapter.listModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    new AnthropicBackendAdapter({ apiKey: 'test' }).invalidateModelCache();
    mockFetchError(new Error('offline'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches every page of /v1/models (#205)', async () => {
    const fetchMock = mockFetchMultiple(
      {
        data: [{ type: 'model', id: 'claude-x', display_name: 'X', max_tokens: 1000 }],
        has_more: true,
        last_id: 'claude-x',
      },
      { data: [{ type: 'model', id: 'claude-y', display_name: 'Y' }], has_more: false }
    );
    const adapter = new AnthropicBackendAdapter({ apiKey: 'k' });
    const result = await adapter.listModels({ forceRefresh: true });

    expect(result.source).toBe('remote');
    expect(result.models.map((m) => m.id)).toEqual(['claude-x', 'claude-y']);
    expect(result.models[0].name).toBe('X');
    expect(result.models[0].capabilities?.maxTokens).toBe(1000);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(fetchMock.mock.calls[1][0]).toContain('after_id=claude-x');
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'x-api-key': 'k',
      'anthropic-version': '2023-06-01',
    });

    // Cached: no third request.
    expect((await adapter.listModels()).source).toBe('remote');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws on forceRefresh when the API cannot be read', async () => {
    const adapter = new AnthropicBackendAdapter({ apiKey: 'k' });
    await expect(adapter.listModels({ forceRefresh: true })).rejects.toThrow('offline');
  });

  it('should return updated DEFAULT_ANTHROPIC_MODELS', async () => {
    const adapter = new AnthropicBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    expect(result.source).toBe('static');
    expect(result.models).toEqual(DEFAULT_ANTHROPIC_MODELS);

    // Verify Claude 4 models are included
    const modelIds = result.models.map((m) => m.id);
    expect(modelIds).toContain('claude-opus-4.5-20251124');
    expect(modelIds).toContain('claude-sonnet-4.5-20250929');
  });

  it('should include 8 models total', async () => {
    const adapter = new AnthropicBackendAdapter({ apiKey: 'test-key' });
    const result = await adapter.listModels();

    // Fable 5.1 + Fable 5 + Opus 5 + Opus 4.8 + Sonnet 5 + Haiku 4.5 + Opus 4.5 + Sonnet 4.5
    expect(result.models).toHaveLength(8);
  });
});
