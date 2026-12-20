/**
 * gpt-5+ / o-series reasoning models require `max_completion_tokens`
 * instead of the legacy `max_tokens` parameter (#19).
 */

import { describe, it, expect } from 'vitest';
import { OpenAIBackendAdapter, requiresMaxCompletionTokens } from '@johnhenry/aimatey-backend';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

function makeRequest(model: string, maxTokens = 200): IRChatRequest {
  return {
    messages: [{ role: 'user', content: 'hello' }],
    parameters: { model, maxTokens },
    metadata: { requestId: 'req-1', timestamp: Date.now(), provenance: {} },
  };
}

describe('requiresMaxCompletionTokens', () => {
  it.each([
    ['gpt-5.4-nano', true],
    ['gpt-5', true],
    ['gpt-5-mini', true],
    ['o1', true],
    ['o1-preview', true],
    ['o3', true],
    ['o3-mini', true],
    ['o4-mini', true],
    // Later generations (#292): gpt-6 and anything numbered above 5.
    ['gpt-6-luna', true],
    ['gpt-6.1-sol', true],
    ['gpt-6-astra', true],
    ['gpt-7', true],
    ['gpt-10-mini', true],
    ['o5', true],
    ['o5-mini', true],
    ['o10', true],
    ['openai/gpt-6-luna', true],
    ['ft:gpt-5-mini:acme::abc123', true],
    ['ft:o4-mini:acme::abc123', true],
    ['GPT-6-LUNA', true],
    // Legacy families keep max_tokens.
    ['gpt-4.1-nano', false],
    ['gpt-4.5-preview', false],
    ['gpt-4-turbo', false],
    ['chatgpt-4o-latest', false],
    ['ft:gpt-4o-mini:acme::abc123', false],
    ['gpt-3.5-turbo-0125', false],
    // Not OpenAI families: OpenAI-compatible servers keep max_tokens.
    ['llama-3.1-70b', false],
    ['mistral-large-latest', false],
    ['gpt-oss-120b', false],
    ['deepseek-v4', false],
    ['qwen3.7', false],
    ['o', false],
    ['gpt-4o-mini', false],
    ['gpt-4', false],
    ['gpt-3.5-turbo', false],
  ])('%s -> %s', (model, expected) => {
    expect(requiresMaxCompletionTokens(model)).toBe(expected);
  });

  it('does not false-positive on unrelated model names containing "o3"', () => {
    // Guards the o1/o3/o4 regex against matching random substrings.
    expect(requiresMaxCompletionTokens('foo3-bar')).toBe(false);
  });
});

describe('OpenAI backend max_tokens vs max_completion_tokens mapping', () => {
  const adapter = new OpenAIBackendAdapter({ apiKey: 'test-key' });

  it('sends max_completion_tokens for gpt-6 models, which reject max_tokens (#292)', () => {
    for (const model of ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-astra']) {
      const req = adapter.fromIR(makeRequest(model, 150));
      expect(req.max_completion_tokens).toBe(150);
      expect(req.max_tokens).toBeUndefined();
    }
  });

  it('sends max_tokens to an OpenAI-compatible server model', () => {
    const req = adapter.fromIR(makeRequest('llama-3.1-70b', 150));
    expect(req.max_tokens).toBe(150);
    expect(req.max_completion_tokens).toBeUndefined();
  });

  it('sends max_completion_tokens for gpt-5.x models', () => {
    const req = adapter.fromIR(makeRequest('gpt-5.4-nano', 200));
    expect(req.max_completion_tokens).toBe(200);
    expect(req.max_tokens).toBeUndefined();
  });

  it('sends max_completion_tokens for o-series reasoning models', () => {
    const req = adapter.fromIR(makeRequest('o3-mini', 500));
    expect(req.max_completion_tokens).toBe(500);
    expect(req.max_tokens).toBeUndefined();
  });

  it('sends max_tokens for gpt-4.x models', () => {
    const req = adapter.fromIR(makeRequest('gpt-4.1-nano', 300));
    expect(req.max_tokens).toBe(300);
    expect(req.max_completion_tokens).toBeUndefined();
  });

  it('sends max_tokens for the fallback default model', () => {
    // Default model is 'gpt-5.6-luna' when neither the request nor config
    // specify one - it must also take the max_completion_tokens path.
    const req = adapter.fromIR({
      messages: [{ role: 'user', content: 'hi' }],
      parameters: { maxTokens: 100 },
      metadata: { requestId: 'req-1', timestamp: Date.now(), provenance: {} },
    });
    expect(req.model).toBe('gpt-5.6-luna');
    expect(req.max_completion_tokens).toBe(100);
    expect(req.max_tokens).toBeUndefined();
  });
});
