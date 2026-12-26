/**
 * The cost-optimized strategy and the cost statistics of the router when a backend does not
 * know what a request costs (issue #401).
 */

import { describe, expect, it } from 'vitest';
import { Router } from '@johnhenry/aimatey-core';
import { FunctionBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import { OllamaBackendAdapter } from '@johnhenry/aimatey-backend';
import { collectRouterMetrics } from '@johnhenry/aimatey-http-core';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

type Cost = number | null;

const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'Hi' }],
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
};

/** A router whose backends cost what `costs` says: always, or one after the other. */
function routerWith(costs: Record<string, Cost | Cost[]>, trackCost = true) {
  const router = new Router({ routingStrategy: 'cost-optimized', trackCost });
  for (const [name, cost] of Object.entries(costs)) {
    const next = Array.isArray(cost) ? [...cost] : undefined;
    router.register(
      name,
      new FunctionBackendAdapter({
        execute: async ({ metadata }) => {
          if (metadata.custom?.fail) {
            throw new Error('failed');
          }
          return {
            message: { role: 'assistant', content: name },
            finishReason: 'stop',
            metadata: { ...metadata, provenance: { backend: name } },
          };
        },
        estimateCost: async () => (next ? next.shift()! : (cost as Cost)),
        metadata: { name },
      })
    );
  }
  const send = async (times = 1): Promise<string[]> => {
    const used: string[] = [];
    for (let i = 0; i < times; i++) {
      used.push((await router.execute(request)).message.content as string);
    }
    return used;
  };
  return { router, send };
}

const costMetric = (router: Router): Record<string, number> =>
  Object.fromEntries(
    collectRouterMetrics(router)
      .filter(({ name }) => name === 'ai_matey_backend_cost_usd_total')
      .map(({ labels, value }) => [labels!.backend, value])
  );

describe('cost-optimized routing', () => {
  it('tries each backend once, then uses the cheapest with a known cost', async () => {
    const { send } = routerWith({ unknown: null, dear: 0.5, cheap: 0.1 });
    expect(await send(5)).toEqual(['unknown', 'dear', 'cheap', 'cheap', 'cheap']);
  });

  it.each([undefined, NaN, Infinity])('takes a cost of %s for unknown', async (cost) => {
    const { router, send } = routerWith({ custom: cost as never, known: 0.5 });
    expect(await send(4)).toEqual(['custom', 'known', 'known', 'known']);
    expect(router.getBackendStats('custom')?.totalCost).toBeUndefined();
    expect(router.getBackendStats('known')?.averageCost).toBe(0.5);
  });

  it('prefers a free backend to one of unknown cost', async () => {
    const { send } = routerWith({ unknown: null, free: 0 });
    expect(await send(4)).toEqual(['unknown', 'free', 'free', 'free']);
  });

  it('uses the first backend when no cost is known', async () => {
    const { send } = routerWith({ a: null, b: null });
    expect(await send(4)).toEqual(['a', 'b', 'a', 'a']);
  });

  it('averages only the requests with a known cost', async () => {
    const { router, send } = routerWith({ a: [0.4, null, null] });
    await send(3);
    expect(router.getBackendStats('a')).toMatchObject({
      totalRequests: 3,
      totalCost: 0.4,
      averageCost: 0.4,
    });
  });
});

describe('cost statistics', () => {
  it('are undefined when no answered request had a known cost', async () => {
    const { router, send } = routerWith({ unknown: null, known: 0.25 });
    expect(router.getBackendStats('unknown')).toMatchObject({ totalCost: 0, averageCost: 0 });
    await send(3);
    expect(router.getBackendStats('unknown')?.totalCost).toBeUndefined();
    expect(router.getBackendStats('unknown')?.averageCost).toBeUndefined();
    expect(router.getBackendStats('known')).toMatchObject({ totalCost: 0.5, averageCost: 0.25 });
    expect(costMetric(router)).toEqual({ known: 0.5 });
  });

  it('do not count a failed request', async () => {
    const { router, send } = routerWith({ a: 0.25 });
    await send();
    const failing = { ...request, metadata: { ...request.metadata, custom: { fail: true } } };
    await expect(router.execute(failing)).rejects.toThrow();
    expect(router.getBackendStats('a')).toMatchObject({ totalRequests: 2, averageCost: 0.25 });
  });

  it('stay with a clone, and are 0 after a reset', async () => {
    const { router, send } = routerWith({ unknown: null, known: 0.25 });
    await send(2);
    const clone = router.clone({});
    expect(clone.getBackendStats('unknown')?.totalCost).toBeUndefined();
    expect(clone.getBackendStats('known')?.averageCost).toBe(0.25);
    router.resetStats();
    expect(router.getBackendStats('unknown')?.totalCost).toBe(0);
    expect(router.getBackendStats('known')?.averageCost).toBe(0);
  });

  it('have no metric when the cost is not tracked', async () => {
    const { router, send } = routerWith({ a: 0.25 }, false);
    await send();
    expect(costMetric(router)).toEqual({});
  });
});

it('Ollama is free', async () => {
  expect(await new OllamaBackendAdapter({}).estimateCost(request)).toBe(0);
});
