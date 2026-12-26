/**
 * Cost tracking through a Bridge, where the backend that answered decides about the price.
 */

import { describe, expect, it, vi } from 'vitest';
import { FunctionBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  createCostTrackingMiddleware,
  createStreamingCostTrackingMiddleware,
  type CostCalculation,
  type CostTrackingConfig,
} from '@johnhenry/aimatey-middleware';
import type { IRStreamChunk } from '@johnhenry/aimatey-types';

const usage = { promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 };

const backend = (name: string) =>
  new FunctionBackendAdapter({
    metadata: { name },
    execute: async ({ metadata }) => ({
      message: { role: 'assistant', content: 'Hi' },
      finishReason: 'stop',
      usage,
      metadata: { ...metadata, provenance: { backend: name } },
    }),
    executeStream: async function* ({ metadata }): AsyncGenerator<IRStreamChunk> {
      yield {
        type: 'start',
        sequence: 0,
        metadata: { ...metadata, provenance: { backend: name } },
      };
      yield { type: 'done', sequence: 1, finishReason: 'stop', usage };
    },
  });

/** The cost records of one request, not streamed or streamed. */
async function costsOf(
  target: ConstructorParameters<typeof Bridge>[1],
  model: string,
  config: CostTrackingConfig = {},
  stream = false
): Promise<CostCalculation[]> {
  const costs: CostCalculation[] = [];
  const bridge = new Bridge(new OpenAIFrontendAdapter(), target);
  const options = { onCost: (cost: CostCalculation) => void costs.push(cost), ...config };
  const messages = [{ role: 'user' as const, content: 'Hi' }];
  if (stream) {
    bridge.useStreaming(createStreamingCostTrackingMiddleware(options));
    for await (const _ of bridge.chatStream({ model, messages, stream: true })) {
      // Only the usage at the end matters.
    }
  } else {
    bridge.use(createCostTrackingMiddleware(options));
    await bridge.chat({ model, messages });
  }
  return costs;
}

describe.each([
  ['chat', false],
  ['stream', true],
])('cost tracking of a %s request', (_name, stream) => {
  it('uses the default rate of the provider for an unknown model', async () => {
    const [cost] = await costsOf(backend('groq-backend'), 'some/model', {}, stream);
    expect(cost).toMatchObject({ provider: 'groq-backend', metadata: { costSource: 'pricing' } });
    expect(cost!.totalCost).toBeCloseTo(0.33 + 0.71);
  });

  it.each(['own', 'own-backend', 'own:some/model'])(
    'uses the price that the application set for %s',
    async (key) => {
      const providers = { [key]: { inputCostPer1M: 1, outputCostPer1M: 2 } };
      const [cost] = await costsOf(backend('own-backend'), 'some/model', { providers }, stream);
      expect(cost!.totalCost).toBeCloseTo(3);
    }
  );

  it('uses the backend that the router chose', async () => {
    const router = new Router({ defaultBackend: 'deepseek' });
    router.register('deepseek', backend('deepseek'));
    const [cost] = await costsOf(router, 'some/model', {}, stream);
    expect(cost).toMatchObject({ provider: 'deepseek' });
    expect(cost!.totalCost).toBeCloseTo(0.3 + 1.2);
  });

  it('counts toward the thresholds', async () => {
    const onThresholdExceeded = vi.fn();
    const limits = { requestThreshold: 1, dailyThreshold: 1, onThresholdExceeded };
    await costsOf(backend('groq-backend'), 'some/model', limits, stream);
    expect(onThresholdExceeded).toHaveBeenCalledTimes(2);
  });

  it('records a model without any price at $0, and says so', async () => {
    const warn = vi.fn();
    const logger = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() };
    const [cost] = await costsOf(backend('own-backend'), 'some/model', { logger }, stream);
    expect(cost).toMatchObject({ totalCost: 0, metadata: { costSource: 'none' } });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain("No price for model 'some/model'");
  });
});

it('logs a model without a price only once', async () => {
  const warn = vi.fn();
  const logger = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() };
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend('own-backend'));
  bridge.use(createCostTrackingMiddleware({ logger }));
  for (const model of ['a', 'a', 'b']) {
    await bridge.chat({ model, messages: [{ role: 'user', content: 'Hi' }] });
  }
  expect(warn).toHaveBeenCalledTimes(2);
});

it.each([
  ['2026-12-31T23:59:59Z', 0.75 + 3.75],
  ['2027-01-01T00:00:00Z', 1.5 + 7.5],
])('uses the default rate of Gemini that is valid at %s', async (now, total) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  try {
    const [cost] = await costsOf(backend('gemini-backend'), 'some/model');
    expect(cost!.totalCost).toBeCloseTo(total);
  } finally {
    vi.restoreAllMocks();
  }
});
