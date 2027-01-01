/**
 * Embeddings tests
 *
 * Covers the embedding utilities, Bridge.embed (chunking, dimension
 * normalization, middleware chain, unsupported-backend error), Router.embed
 * (candidate selection + fallback), the OpenAI-compatible backend embed
 * path, and the embedding middleware.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import * as backends from '@johnhenry/aimatey-backend';
import {
  OpenAIBackendAdapter,
  GroqBackendAdapter,
  TogetherAIBackendAdapter,
  NVIDIABackendAdapter,
  LMStudioBackendAdapter,
  OmniRouteBackendAdapter,
  DeepSeekBackendAdapter,
  MoonshotBackendAdapter,
  SambaNovaBackendAdapter,
  DashScopeBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { createErrorFromHttpResponse } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  chunkEmbedInputs,
  normalizeDimensions,
  cosineSimilarity,
  supportsEmbeddings,
  openaiEmbedRequestToIR,
  irToOpenAIEmbedResponse,
} from '@johnhenry/aimatey-utils';
import {
  createEmbeddingCachingMiddleware,
  createEmbeddingCostTrackingMiddleware,
} from '@johnhenry/aimatey-middleware';
import type {
  BackendAdapter,
  IREmbedRequest,
  IREmbedResponse,
  AdapterMetadata,
} from '@johnhenry/aimatey-types';

// ============================================================================
// Test helpers
// ============================================================================

function makeEmbedBackend(options: {
  name?: string;
  dimensions?: number;
  maxBatch?: number;
  nativeDimensions?: boolean;
  fail?: boolean;
}): BackendAdapter & { embedCalls: IREmbedRequest[] } {
  const dimensions = options.dimensions ?? 4;
  const embedCalls: IREmbedRequest[] = [];

  const metadata: AdapterMetadata = {
    name: options.name ?? 'mock-embed',
    version: '1.0.0',
    provider: 'Mock',
    capabilities: {
      streaming: false,
      multiModal: false,
      tools: false,
      embeddings: true,
      maxEmbeddingBatchSize: options.maxBatch,
      supportsEmbeddingDimensions: options.nativeDimensions ?? false,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: false,
    },
  };

  return {
    metadata,
    embedCalls,
    fromIR: () => ({}),
    toIR: () => {
      throw new Error('not used');
    },
    execute: () => {
      throw new Error('not used');
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock generator interface
    executeStream: async function* () {
      throw new Error('not used');
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- mock interface
    embed: async (request: IREmbedRequest): Promise<IREmbedResponse> => {
      if (options.fail) {
        throw new Error('embed failed');
      }
      embedCalls.push(request);
      const inputs = typeof request.input === 'string' ? [request.input] : request.input;
      return {
        embeddings: inputs.map((_, index) => ({
          index,
          vector: new Array<number>(dimensions).fill(0.5),
        })),
        model: request.parameters?.model ?? 'mock-embedding-model',
        dimensions,
        usage: { promptTokens: inputs.length * 3, totalTokens: inputs.length * 3 },
        metadata: request.metadata,
      };
    },
  };
}

function makeBridge(backend: BackendAdapter): Bridge {
  return new Bridge(new OpenAIFrontendAdapter(), backend);
}

// ============================================================================
// Utilities
// ============================================================================

describe('embedding utilities', () => {
  it('chunks inputs by batch size preserving order', () => {
    const batches = chunkEmbedInputs(['a', 'b', 'c', 'd', 'e'], { maxBatchSize: 2 });
    expect(batches).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
  });

  it('chunks by token budget when configured', () => {
    const batches = chunkEmbedInputs(['aaaa', 'bbbb', 'cc'], {
      maxBatchSize: 10,
      maxTokensPerBatch: 2,
      estimateTokens: (text) => Math.ceil(text.length / 4),
    });
    expect(batches).toEqual([['aaaa', 'bbbb'], ['cc']]);
  });

  it('truncates and re-normalizes vectors', () => {
    const normalized = normalizeDimensions([3, 4, 100], 2, 'truncate');
    expect(normalized).toHaveLength(2);
    const norm = Math.sqrt(normalized.reduce((sum, v) => sum + v * v, 0));
    expect(norm).toBeCloseTo(1);
  });

  it('pads short vectors with zeros', () => {
    expect(normalizeDimensions([1, 2], 4, 'pad')).toEqual([1, 2, 0, 0]);
  });

  it('computes cosine similarity', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(() => cosineSimilarity([1], [1, 2])).toThrow();
  });

  it('round-trips the OpenAI wire format', () => {
    const ir = openaiEmbedRequestToIR({ model: 'text-embedding-3-small', input: ['x', 'y'] });
    expect(ir.input).toEqual(['x', 'y']);
    expect(ir.parameters?.model).toBe('text-embedding-3-small');

    const wire = irToOpenAIEmbedResponse({
      embeddings: [{ index: 0, vector: [0.1, 0.2] }],
      model: 'text-embedding-3-small',
      dimensions: 2,
      usage: { promptTokens: 2, totalTokens: 2 },
      metadata: ir.metadata,
    });
    expect(wire.object).toBe('list');
    expect(wire.data[0]?.embedding).toEqual([0.1, 0.2]);
    expect(wire.usage.prompt_tokens).toBe(2);
  });

  it('detects embedding support including capability opt-out', () => {
    expect(supportsEmbeddings(makeEmbedBackend({}))).toBe(true);
    expect(supportsEmbeddings(new OpenAIBackendAdapter({ apiKey: 'k' }))).toBe(true);
    // Groq inherits embed() from the OpenAI adapter but opts out via capability
    expect(supportsEmbeddings(new GroqBackendAdapter({ apiKey: 'k' }))).toBe(false);
  });
});

// ============================================================================
// Bridge.embed
// ============================================================================

describe('Bridge.embed', () => {
  it('embeds a single input', async () => {
    const backend = makeEmbedBackend({});
    const response = await makeBridge(backend).embed('hello');

    expect(response.embeddings).toHaveLength(1);
    expect(response.dimensions).toBe(4);
    expect(backend.embedCalls).toHaveLength(1);
  });

  it('chunks batches beyond the backend limit and merges in order', async () => {
    const backend = makeEmbedBackend({ maxBatch: 2 });
    const response = await makeBridge(backend).embed(['a', 'b', 'c', 'd', 'e']);

    expect(backend.embedCalls).toHaveLength(3);
    expect(response.embeddings.map((e) => e.index)).toEqual([0, 1, 2, 3, 4]);
    // Usage summed across batches (3 tokens per input)
    expect(response.usage?.promptTokens).toBe(15);
  });

  it('normalizes dimensions client-side with a warning', async () => {
    const backend = makeEmbedBackend({ dimensions: 4, nativeDimensions: false });
    const response = await makeBridge(backend).embed('hello', { dimensions: 2 });

    expect(response.dimensions).toBe(2);
    expect(response.embeddings[0]?.vector).toHaveLength(2);
    expect(response.metadata.warnings?.[0]?.category).toBe('parameter-normalized');
  });

  it.each([0, -1, 1.5, NaN])('refuses %d dimensions (#652)', async (dimensions) => {
    for (const nativeDimensions of [true, false]) {
      const backend = makeEmbedBackend({ nativeDimensions });
      await expect(makeBridge(backend).embed('a', { dimensions })).rejects.toMatchObject({
        name: 'ValidationError',
        validationDetails: [{ field: 'dimensions' }],
      });
      expect(backend.embedCalls).toEqual([]);
    }
  });

  it('tells the real length if the vectors are shorter than wished (#652)', async () => {
    const bridge = makeBridge(makeEmbedBackend({ dimensions: 4 }));
    const short = await bridge.embed('a', { dimensions: 6 });
    expect(short.dimensions).toBe(4);
    expect(short.embeddings[0]!.vector).toHaveLength(4);
    expect(short.metadata.warnings).toMatchObject([
      { category: 'parameter-unsupported', field: 'dimensions' },
    ]);
    const padded = await bridge.embed('a', { dimensions: 6, dimensionStrategy: 'pad' });
    expect(padded.dimensions).toBe(6);
    expect(padded.embeddings[0]!.vector).toHaveLength(6);
  });

  it('throws native-only when the provider lacks dimensions support', async () => {
    const backend = makeEmbedBackend({ nativeDimensions: false });
    await expect(
      makeBridge(backend).embed('hello', { dimensions: 2, dimensionStrategy: 'native-only' })
    ).rejects.toThrow(/native embedding dimensions/);
  });

  it('throws UNSUPPORTED_FEATURE for non-embedding backends', async () => {
    const backend = new GroqBackendAdapter({ apiKey: 'k' });
    await expect(makeBridge(backend).embed('hello')).rejects.toThrow(/does not support embeddings/);
  });

  it('runs embed middleware around execution', async () => {
    const backend = makeEmbedBackend({});
    const order: string[] = [];
    const bridge = makeBridge(backend)
      .useEmbed(async (request, next) => {
        order.push('outer-before');
        const response = await next(request);
        order.push('outer-after');
        return response;
      })
      .useEmbed(async (request, next) => {
        order.push('inner-before');
        const response = await next(request);
        order.push('inner-after');
        return response;
      });

    await bridge.embed('hello');
    expect(order).toEqual(['outer-before', 'inner-before', 'inner-after', 'outer-after']);
  });
});

// ============================================================================
// Router.embed
// ============================================================================

describe('Router.embed', () => {
  it('routes to an embedding-capable backend', async () => {
    const chatOnly = new GroqBackendAdapter({ apiKey: 'k' });
    const embedder = makeEmbedBackend({ name: 'embedder' });

    const router = new Router();
    router.register('chat-only', chatOnly).register('embedder', embedder);

    const response = await router.embed({
      input: 'hello',
      metadata: { requestId: 'r1', timestamp: Date.now(), provenance: {} },
    });

    expect(response.embeddings).toHaveLength(1);
    expect(embedder.embedCalls).toHaveLength(1);
  });

  it('falls back to the next candidate on failure', async () => {
    const failing = makeEmbedBackend({ name: 'failing', fail: true });
    const working = makeEmbedBackend({ name: 'working' });

    const router = new Router({ fallbackStrategy: 'sequential' });
    router.register('failing', failing).register('working', working);
    router.setFallbackChain(['failing', 'working']);

    const response = await router.embed({
      input: 'hello',
      metadata: { requestId: 'r2', timestamp: Date.now(), provenance: {} },
    });

    expect(response.embeddings).toHaveLength(1);
    expect(working.embedCalls).toHaveLength(1);
  });

  it('keeps the texts from the next backend if the first one needs a model (#643)', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(url);
      return Promise.resolve(Response.json({ data: [{ index: 0, embedding: [1] }] }));
    });
    try {
      const router = new Router({
        fallbackStrategy: 'sequential',
        enableCircuitBreaker: true,
        circuitBreakerThreshold: 2,
      });
      router.register('local', new LMStudioBackendAdapter({}));
      router.register('cloud', new OpenAIBackendAdapter({ apiKey: 'k' }));
      router.setFallbackChain(['local', 'cloud']);
      const metadata = { requestId: 'r', timestamp: 0, provenance: {} };

      // More often than the circuit breaker allows failures
      for (let i = 0; i < 5; i++) {
        await expect(router.embed({ input: 'private', metadata })).rejects.toMatchObject({
          name: 'ValidationError',
          message: expect.stringContaining('set parameters.model') as string,
        });
      }
      expect(urls).toEqual([]);

      await router.embed({ input: 'private', metadata, parameters: { model: 'mine' } });
      expect(urls).toEqual(['http://localhost:1234/v1/embeddings']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports the earlier failures too when a later backend needs a model', async () => {
    const router = new Router({ fallbackStrategy: 'sequential' });
    const last = makeEmbedBackend({ name: 'last' });
    router.register('failing', makeEmbedBackend({ name: 'failing', fail: true }));
    router.register('local', new LMStudioBackendAdapter({})).register('last', last);
    router.setFallbackChain(['failing', 'local', 'last']);
    const error = await router
      .embed({ input: 'a', metadata: { requestId: 'r', timestamp: 0, provenance: {} } })
      .catch((e: Error) => e);
    expect((error as Error).message).toMatch(/^All backends failed: .*set parameters\.model/);
    expect(last.embedCalls).toEqual([]);
  });

  it('goes on after a ValidationError of a custom adapter with null in its details', async () => {
    const broken = makeEmbedBackend({ name: 'broken' });
    broken.embed = () =>
      Promise.reject(
        Object.assign(new Error('bad'), { name: 'ValidationError', validationDetails: [null] })
      );
    const working = makeEmbedBackend({ name: 'working' });
    const router = new Router({ fallbackStrategy: 'sequential' });
    router.register('broken', broken).register('working', working);
    router.setFallbackChain(['broken', 'working']);

    await router.embed({
      input: 'a',
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    });
    expect(working.embedCalls).toHaveLength(1);
  });

  describe('long inputs (#651)', () => {
    const texts = (count: number) => Array.from({ length: count }, (_, i) => String(i));

    /** Vectors that name their text, in reverse order. The limit is `maxBatch`. */
    function numbered(name: string, maxBatch: number, failAt?: number) {
      const backend = makeEmbedBackend({ name, maxBatch });
      const sizes: number[] = [];
      backend.embed = (request) => {
        const input = request.input as string[];
        sizes.push(input.length);
        if (sizes.length === failAt) {
          return Promise.reject(new Error(`${name} failed`));
        }
        return Promise.resolve({
          embeddings: input.map((text, index) => ({ index, vector: [Number(text)] })).reverse(),
          model: name,
          dimensions: 1,
          usage: { promptTokens: input.length, totalTokens: input.length * 2 },
          metadata: request.metadata,
        });
      };
      return { backend, sizes };
    }

    it('splits by the limit of the backend, in order, with the usage of all parts', async () => {
      const { backend, sizes } = numbered('one', 2);
      const router = new Router().register('one', backend);
      const response = await makeBridge(router).embed(texts(5));
      expect(sizes).toEqual([2, 2, 1]);
      expect(response.embeddings).toEqual(texts(5).map((t, index) => ({ index, vector: [+t] })));
      expect(response.usage).toEqual({ promptTokens: 5, totalTokens: 10 });
      expect(router.getBackendStats('one')).toMatchObject({
        totalRequests: 1,
        successfulRequests: 1,
      });
    });

    it('maxBatchSize lowers the limit, but does not raise it', async () => {
      const { backend, sizes } = numbered('one', 3);
      const bridge = makeBridge(new Router().register('one', backend));
      await bridge.embed(texts(4), { maxBatchSize: 2 });
      await bridge.embed(texts(4), { maxBatchSize: 100 });
      expect(sizes).toEqual([2, 2, 3, 1]);
    });

    it('gives the whole input to the next backend if a part fails', async () => {
      const first = numbered('first', 2, 2);
      const second = numbered('second', 3);
      const router = new Router({ enableCircuitBreaker: true, circuitBreakerThreshold: 2 })
        .register('first', first.backend)
        .register('second', second.backend);
      const bridge = makeBridge(router);
      const response = await bridge.embed(texts(5));
      expect(first.sizes).toEqual([2, 2]);
      expect(second.sizes).toEqual([3, 2]);
      expect(response.model).toBe('second');
      expect(response.embeddings.map(({ vector }) => vector[0])).toEqual([0, 1, 2, 3, 4]);
      expect(response.usage?.promptTokens).toBe(5);
      expect(response.metadata.warnings).toMatchObject([{ category: 'model-substituted' }]);

      // One failure for the breaker, and the part that worked before does not reset it
      expect(router.getBackendStats('first')).toMatchObject({
        totalRequests: 1,
        successfulRequests: 0,
        failedRequests: 1,
      });
      expect(router.getBackendInfo('first')?.circuitBreakerState).toBe('closed');
    });

    it("fails with fallbackStrategy 'none'", async () => {
      const first = numbered('first', 2, 2);
      const second = numbered('second', 2);
      const router = new Router({ fallbackStrategy: 'none' })
        .register('first', first.backend)
        .register('second', second.backend);
      await expect(makeBridge(router).embed(texts(5))).rejects.toThrow('first failed');
      expect(second.sizes).toEqual([]);
    });

    it('an abort between two parts ends the request, and is no failure of the backend', async () => {
      const controller = new AbortController();
      const first = numbered('first', 2);
      const second = numbered('second', 2);
      const embed = first.backend.embed!;
      first.backend.embed = async (request) => {
        const response = await embed(request);
        controller.abort();
        return response;
      };
      const router = new Router({ enableCircuitBreaker: true, circuitBreakerThreshold: 1 })
        .register('first', first.backend)
        .register('second', second.backend);
      const { signal } = controller;
      await expect(makeBridge(router).embed(texts(5), { signal })).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(first.sizes).toEqual([2]);
      expect(second.sizes).toEqual([]);
      expect(router.getBackendStats('first')).toMatchObject({ failedRequests: 0 });
      expect(router.getBackendInfo('first')?.circuitBreakerState).toBe('closed');
    });

    it('the bridge refuses parts of two backends from a router of someone else', async () => {
      const [one, two] = [numbered('one', 2), numbered('two', 2)];
      const foreign = makeEmbedBackend({ name: 'foreign', maxBatch: 2 });
      let calls = 0;
      foreign.embed = (request) => (calls++ ? two : one).backend.embed!(request);
      await expect(makeBridge(foreign).embed(texts(4))).rejects.toThrow(/do not fit together/);
    });

    it.each([
      ['qwen3.7-text-embedding', undefined, [20, 5]],
      ['text-embedding-v4', undefined, [10, 10, 5]],
      [undefined, undefined, [10, 10, 5]],
      ['some-new-model', undefined, [10, 10, 5]],
      ['qwen3.7-text-embedding', 15, [15, 10]],
      ['text-embedding-v4', 15, [10, 10, 5]],
    ])(
      'DashScope: %s with maxBatchSize %s gets %j texts',
      async (model, maxBatchSize, expected) => {
        const sizes: number[] = [];
        vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
          const { input } = JSON.parse(init.body) as { input: string[] };
          sizes.push(input.length);
          const data = input.map((_, index) => ({ index, embedding: [1] }));
          return Promise.resolve(Response.json({ data }));
        });
        try {
          const adapter = new DashScopeBackendAdapter({ apiKey: 'k' });
          const response = await makeBridge(adapter).embed(texts(25), { model, maxBatchSize });
          expect(response.embeddings).toHaveLength(25);
          await makeBridge(new Router().register('one', adapter)).embed(texts(25), {
            model,
            maxBatchSize,
          });
          expect(sizes).toEqual([...expected, ...expected]);
        } finally {
          vi.unstubAllGlobals();
        }
      }
    );

    it.each([0, -1, 1.5, NaN])('refuses a maxBatchSize of %d', async (maxBatchSize) => {
      const { backend, sizes } = numbered('one', 2);
      const router = new Router().register('one', backend);
      const refused = { name: 'ValidationError', validationDetails: [{ field: 'maxBatchSize' }] };
      for (const target of [backend, router]) {
        await expect(makeBridge(target).embed(texts(3), { maxBatchSize })).rejects.toMatchObject(
          refused
        );
      }
      const metadata = { requestId: 'r', timestamp: 0, provenance: {} };
      await expect(
        router.embed({ input: texts(3), parameters: { maxBatchSize }, metadata })
      ).rejects.toMatchObject(refused);
      expect(sizes).toEqual([]);

      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      try {
        const dashScope = new DashScopeBackendAdapter({ apiKey: 'k' });
        await expect(
          dashScope.embed({ input: texts(3), parameters: { maxBatchSize }, metadata })
        ).rejects.toMatchObject(refused);
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
      expect(router.getBackendStats('one')).toMatchObject({ failedRequests: 0 });
    });

    it.each([
      [
        'throws',
        () => {
          throw new Error('hook');
        },
      ],
      ['rejects', () => Promise.reject(new Error('hook'))],
    ])('keeps the answer if onWarning %s', async (_name, onWarning) => {
      const hook = vi.fn(onWarning as () => void);
      const router = new Router({ onWarning: hook })
        .register('first', makeEmbedBackend({ name: 'first', fail: true }))
        .register('second', makeEmbedBackend({ name: 'second' }));
      const response = await makeBridge(router).embed('a');
      expect(response.embeddings).toHaveLength(1);
      expect(hook).toHaveBeenCalledTimes(1);
      expect(router.getBackendStats('second')).toMatchObject({ failedRequests: 0 });
    });

    it('counts the cost of the parts that were answered before a failure (#656)', async () => {
      const { backend: one } = numbered('one', 2, 3);
      const { backend: two } = numbered('two', 4);
      for (const backend of [one, two]) {
        backend.estimateEmbedCost = (request) => Promise.resolve(request.input.length);
      }
      const router = new Router({ trackCost: true }).register('one', one).register('two', two);
      await makeBridge(router).embed(texts(10));
      expect(router.getBackendStats('one')).toMatchObject({ averageCost: 4, failedRequests: 1 });
      expect(router.getBackendStats('two')).toMatchObject({ averageCost: 10 });
    });

    it('keeps the answer if the cost cannot be estimated', async () => {
      const { backend, sizes } = numbered('one', 2);
      backend.estimateEmbedCost = () => Promise.reject(new Error('no price'));
      const router = new Router({ trackCost: true }).register('one', backend);
      expect((await makeBridge(router).embed(texts(3))).embeddings).toHaveLength(3);
      expect(sizes).toEqual([2, 1]);
      expect(router.getBackendStats('one')).toMatchObject({ failedRequests: 0 });
    });

    it.each(
      Object.entries(backends)
        .filter(([name]) => name.endsWith('BackendAdapter'))
        .flatMap(([name, value]) => {
          try {
            const Adapter = value as unknown as new (config: object) => BackendAdapter;
            const adapter = new Adapter({ apiKey: 'k' });
            const limit = adapter.metadata.capabilities.maxEmbeddingBatchSize;
            return limit && supportsEmbeddings(adapter) ? [[name, limit, adapter] as const] : [];
          } catch {
            return []; // needs another config, and has no embeddings
          }
        })
    )('%s gets at most %i texts in one request', async (_name, limit, adapter) => {
      const sizes: number[] = [];
      vi.stubGlobal('fetch', (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as Record<string, unknown[]>;
        const { length } = body.input ?? body.requests ?? body.texts!;
        sizes.push(length);
        const all = Array.from({ length }, (_, index) => ({ index, embedding: [1], values: [1] }));
        const float = all.map(() => [1]);
        return Promise.resolve(
          Response.json({ data: all, embeddings: body.texts ? { float } : all })
        );
      });
      try {
        const router = new Router().register('one', adapter);
        const input = texts(limit * 2 + 1);
        const response = await makeBridge(router).embed(input, { model: 'm' });
        expect(sizes).toEqual([limit, limit, 1]);
        expect(response.embeddings.map(({ index }) => index)).toEqual(input.map(Number));
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe('a part that the provider has no time for (#655)', () => {
    const input = ['0', '1', '2', '3', '4'];
    const answer = (status: number, retryAfter?: number) =>
      createErrorFromHttpResponse(
        status,
        '',
        undefined,
        {},
        {
          ...(retryAfter !== undefined && { 'retry-after': String(retryAfter) }),
        }
      );

    /** Takes 2 texts at once. `errors` has what it answers to its first requests, if not vectors. */
    function busy(name: string, errors: (Error | undefined)[]) {
      const backend = makeEmbedBackend({ name, maxBatch: 2 });
      const parts: unknown[] = [];
      backend.embed = (request) => {
        const texts = request.input as string[];
        parts.push(texts.join());
        expect(request.parameters).not.toHaveProperty('retries');
        const error = errors[parts.length - 1];
        return error
          ? Promise.reject(error)
          : Promise.resolve({
              embeddings: texts.map((text, index) => ({ index, vector: [Number(text)] })),
              model: name,
              dimensions: 1,
              metadata: request.metadata,
            });
      };
      return { backend, parts };
    }

    /** The outcome, and how many milliseconds it took. */
    async function run(target: BackendAdapter, retries: number | undefined, signal?: AbortSignal) {
      const start = Date.now();
      const bridge = new Bridge(new OpenAIFrontendAdapter(), target, { retries });
      const outcome = bridge.embed(input, { model: 'm', signal }).then(
        (response) => ({ response, error: undefined, ms: Date.now() - start }),
        (error: unknown) => ({ response: undefined, error, ms: Date.now() - start })
      );
      await vi.runAllTimersAsync();
      return outcome;
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it.each([
      ['429', answer(429), 1000 + 2000],
      ['429 with retry-after', answer(429, 3), 3000 + 3000],
      ['503 with retry-after', answer(503, 1), 1000 + 2000],
    ])('is tried again after a %s', async (_, error, ms) => {
      const errors = [undefined, error, error];
      const alone = busy('one', errors);
      expect(await run(alone.backend, 2)).toMatchObject({ ms, response: { model: 'one' } });

      const one = busy('one', errors);
      const two = busy('two', []);
      const router = new Router().register('one', one.backend).register('two', two.backend);
      const { response, ms: waited } = await run(router, 2);
      expect(response?.embeddings.map(({ vector }) => vector[0])).toEqual([0, 1, 2, 3, 4]);
      expect(response).toMatchObject({ model: 'one' });
      expect(waited).toBe(ms);
      expect(one.parts).toEqual(['0,1', '2,3', '2,3', '2,3', '4']);
      expect(two.parts).toEqual([]);
      expect(router.getBackendStats('one')).toMatchObject({ totalRequests: 1, failedRequests: 0 });
    });

    it.each([
      ['no retries are set', undefined, [undefined, answer(429)], 2, 0],
      ['the retries are used up', 1, [undefined, answer(429), answer(429)], 3, 1000],
      ['it is the first part', 2, [answer(429)], 1, 0],
      ['it is a 503 without retry-after', 2, [undefined, answer(503)], 2, 0],
      ['it is a 500', 2, [undefined, answer(500, 1)], 2, 0],
      ['it is no error of a provider', 2, [undefined, new Error('bug')], 2, 0],
      ['the wait is too long', 2, [undefined, answer(429, 61)], 2, 0],
      ['all waits are too long', 9, [undefined, ...Array(9).fill(answer(429, 25))], 4, 50_000],
    ])('goes to the next backend if %s', async (_, retries, errors, requests, ms) => {
      const one = busy('one', errors);
      const two = busy('two', []);
      const router = new Router().register('one', one.backend).register('two', two.backend);
      expect(await run(router, retries)).toMatchObject({ ms, response: { model: 'two' } });
      expect(one.parts).toHaveLength(requests);
      expect(two.parts).toEqual(['0,1', '2,3', '4']);
    });

    it('waits as usual if an adapter gives a broken retryAfter', async () => {
      const broken = Object.assign(new Error('busy'), {
        isRetryable: true,
        statusCode: 429,
        details: { retryAfter: NaN },
      });
      const one = busy('one', [undefined, broken, broken]);
      expect(await run(one.backend, 2)).toMatchObject({ ms: 3000, response: { model: 'one' } });
    });

    it('stops to wait when the caller aborts', async () => {
      for (const routed of [false, true]) {
        const one = busy('one', [undefined, answer(429, 30)]);
        const two = busy('two', []);
        const target = routed
          ? new Router().register('one', one.backend).register('two', two.backend)
          : one.backend;
        const controller = new AbortController();
        const reason = new Error('stop');
        setTimeout(() => controller.abort(reason), 5000);
        expect(await run(target, 3, controller.signal)).toMatchObject({ ms: 5000, error: reason });
        expect(one.parts).toHaveLength(2);
        expect(two.parts).toEqual([]);
      }
    });

    it('is tried again by an adapter that splits itself', async () => {
      const bodies: { input: string[]; retries?: number }[] = [];
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as { input: string[] };
        bodies.push(body);
        return Promise.resolve(
          bodies.length === 2
            ? new Response('{}', { status: 429, headers: { 'retry-after': '7' } })
            : Response.json({
                model: 'm',
                data: body.input.map((_text, index) => ({ index, embedding: [index] })),
              })
        );
      });
      const adapter = new DashScopeBackendAdapter({ apiKey: 'k' });
      const outcome = new Bridge(new OpenAIFrontendAdapter(), adapter, { retries: 1 }).embed(
        Array.from({ length: 11 }, String)
      );
      await vi.advanceTimersByTimeAsync(6999);
      expect(bodies).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect((await outcome).embeddings).toHaveLength(11);
      expect(bodies.map(({ input: texts }) => texts.length)).toEqual([10, 1, 1]);
      expect(bodies.some((body) => 'retries' in body)).toBe(false);
    });
  });

  describe('the token limit of a provider (#654)', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** How many texts each request had. */
    async function sizes(target: (adapter: BackendAdapter) => BackendAdapter, baseURL?: string) {
      const requests: number[] = [];
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
        const { input } = JSON.parse(init.body as string) as { input: string[] };
        requests.push(input.length);
        return Promise.resolve(
          Response.json({
            model: 'm',
            data: input.map((text, index) => ({ index, embedding: [text.length] })),
          })
        );
      });
      const bridge = makeBridge(target(new OpenAIBackendAdapter({ apiKey: 'k', baseURL })));
      // 600,000 bytes are about 300,000 tokens
      const latin = await bridge.embed(Array(100).fill('a'.repeat(10_000)), { model: 'm' });
      expect(latin.embeddings).toHaveLength(100);
      const chinese = await bridge.embed(Array(100).fill('\u4e2d'.repeat(5_000)), { model: 'm' });
      expect(chinese.embeddings.map(({ index }) => index)).toEqual([...Array(100).keys()]);
      await bridge.embed(['a', 'b'.repeat(700_000), 'c'], { model: 'm' });
      return requests;
    }

    it('splits by it, with a margin, for OpenAI', async () => {
      const expected = [60, 40, 28, 28, 28, 16, 1, 1, 1];
      expect(await sizes((adapter) => adapter)).toEqual(expected);
      expect(await sizes((adapter) => new Router().register('one', adapter))).toEqual(expected);
    });

    it.each([
      ['Armenian', '\u0561'.repeat(5000)],
      ['Georgian', '\u10d0'.repeat(3334)],
      ['Telugu', '\u0c05'.repeat(3334)],
      ['digits', '7'.repeat(10_000)],
      ['emoji', '\u{1f600}'.repeat(2500)],
      ['Greek capitals', '\u0391'.repeat(5000)],
      ['Russian capitals', '\u0416'.repeat(5000)],
      ['phonetic letters', '\u0259'.repeat(5000)],
    ])('counts about one token for each byte of %s', async (_, text) => {
      const requests: number[] = [];
      const backend = makeEmbedBackend({ dimensions: 1 });
      Object.assign(backend.metadata.capabilities, { maxEmbeddingTokens: 300_000 });
      const { embed } = backend;
      backend.embed = (request) => {
        requests.push(request.input.length);
        return embed!.call(backend, request);
      };
      await makeBridge(backend).embed(Array(60).fill(text));
      // 10,000 bytes and a margin of 10%
      expect(requests).toEqual([27, 27, 6]);
    });

    it('is only for OpenAI itself', async () => {
      expect(await sizes((adapter) => adapter, 'http://localhost:8000/v1')).toEqual([100, 100, 3]);
      for (const Adapter of [
        NVIDIABackendAdapter,
        LMStudioBackendAdapter,
        OmniRouteBackendAdapter,
        TogetherAIBackendAdapter,
      ]) {
        const { capabilities } = new Adapter({ apiKey: 'k' }).metadata;
        expect(capabilities.maxEmbeddingTokens).toBeUndefined();
      }
    });
  });

  it('throws when no backend supports embeddings', async () => {
    const router = new Router();
    router.register('chat-only', new GroqBackendAdapter({ apiKey: 'k' }));

    await expect(
      router.embed({
        input: 'hello',
        metadata: { requestId: 'r3', timestamp: Date.now(), provenance: {} },
      })
    ).rejects.toThrow(/No registered backend supports embeddings/);
  });
});

// ============================================================================
// OpenAI-compatible backend embed path
// ============================================================================

describe('OpenAI backend embed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('POSTs to /embeddings and normalizes the response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          object: 'list',
          data: [
            { object: 'embedding', index: 1, embedding: [0.3, 0.4] },
            { object: 'embedding', index: 0, embedding: [0.1, 0.2] },
          ],
          model: 'text-embedding-3-small',
          usage: { prompt_tokens: 4, total_tokens: 4 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const backend = new OpenAIBackendAdapter({ apiKey: 'test-key' });
    const response = await backend.embed!({
      input: ['first', 'second'],
      parameters: { dimensions: 2 },
      metadata: { requestId: 'r4', timestamp: Date.now(), provenance: {} },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/embeddings');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('text-embedding-3-small');
    expect(body.dimensions).toBe(2);

    // Sorted by index despite out-of-order provider response
    expect(response.embeddings.map((e) => e.index)).toEqual([0, 1]);
    expect(response.embeddings[0]?.vector).toEqual([0.1, 0.2]);
    expect(response.usage?.promptTokens).toBe(4);
  });
});

describe('Together AI backend embed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Together removed its old default model, and lists no other for everyone.
  it('asks for a model, and sends the one that the request names', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }] })))
    );
    vi.stubGlobal('fetch', fetchMock);
    const backend = new TogetherAIBackendAdapter({ apiKey: 'k' });
    const request: IREmbedRequest = {
      input: ['a'],
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    };
    await expect(backend.embed(request)).rejects.toMatchObject({
      name: 'ValidationError',
      code: 'INVALID_REQUEST',
      isRetryable: false,
      message: expect.stringContaining('set parameters.model') as string,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await backend.embed({ ...request, parameters: { model: 'mine' } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'mine', input: ['a'] });
  });
});

describe('embed() of the adapters that extend the one of OpenAI (#643)', () => {
  const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }] })))
  );
  const sent = () => JSON.parse(fetchMock.mock.calls.at(-1)![1].body as string) as object;
  const request: IREmbedRequest = {
    input: ['a'],
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  };
  const none = [
    DeepSeekBackendAdapter,
    GroqBackendAdapter,
    MoonshotBackendAdapter,
    SambaNovaBackendAdapter,
  ] as const;

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(none.map((Adapter) => [Adapter.name, Adapter] as const))(
    '%s: the provider has no embeddings',
    async (_name, Adapter) => {
      const backend = new Adapter({ apiKey: 'k' });
      expect(supportsEmbeddings(backend)).toBe(false);
      await expect(backend.embed(request)).rejects.toMatchObject({
        code: 'UNSUPPORTED_FEATURE',
        isRetryable: false,
        message: expect.stringContaining('has no embeddings') as string,
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await backend.estimateEmbedCost(request)).toBeNull();
    }
  );

  it('LM Studio: the request has to name a model', async () => {
    const backend = new LMStudioBackendAdapter({});
    expect(backend.metadata.capabilities.embeddings).toBe(true);
    await expect(backend.embed(request)).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('set parameters.model') as string,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await backend.estimateEmbedCost(request)).toBeNull();
  });

  // OmniRoute finds the provider of this name itself.
  it('OmniRoute keeps the model of OpenAI', async () => {
    await new OmniRouteBackendAdapter({}).embed(request);
    expect(sent()).toMatchObject({ model: 'text-embedding-3-small' });
  });

  it.each(
    [...none, LMStudioBackendAdapter, OmniRouteBackendAdapter, NVIDIABackendAdapter].map(
      (Adapter) => [Adapter.name, Adapter] as const
    )
  )('%s: a request that names its model is sent as it is', async (_name, Adapter) => {
    const backend = new Adapter({ apiKey: 'k', baseURL: 'https://my-server.example/v1' });
    const parameters = { model: 'mine', custom: { extra: 1 } };
    await backend.embed({ ...request, parameters });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://my-server.example/v1/embeddings');
    expect(sent()).toEqual({ model: 'mine', input: ['a'], extra: 1 });
  });

  it('NVIDIA has a default model, which needs an input_type', async () => {
    const backend = new NVIDIABackendAdapter({ apiKey: 'k' });
    const model = 'nvidia/nemotron-3.5-embed-1b';
    const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
    const assumed = await bridge.embed(['a']);
    expect(sent()).toEqual({ model, input: ['a'], input_type: 'passage' });
    expect(assumed.metadata.warnings).toMatchObject([{ field: 'inputType' }]);
    expect(await backend.estimateEmbedCost(request)).toBeNull();

    const query = await bridge.embed(['a'], { model, inputType: 'query' });
    expect(sent()).toEqual({ model, input: ['a'], input_type: 'query' });
    expect(query.metadata.warnings ?? []).toEqual([]);

    const parameters = { model: 'other', inputType: 'document', truncate: false } as const;
    await backend.embed({ ...request, parameters });
    expect(sent()).toEqual({
      model: 'other',
      input: ['a'],
      input_type: 'passage',
      truncate: 'NONE',
    });

    await backend.embed({ ...request, parameters: { custom: { input_type: 'query' } } });
    expect(sent()).toMatchObject({ input_type: 'query' });
  });
});

// ============================================================================
// Embedding middleware
// ============================================================================

describe('embedding middleware', () => {
  it('caches identical requests from the same caller', async () => {
    const backend = makeEmbedBackend({});
    const bridge = makeBridge(backend).useEmbed(createEmbeddingCachingMiddleware());

    await bridge.embed('same input', { principal: 'user-a' });
    await bridge.embed('same input', { principal: 'user-a' });
    await bridge.embed('different input', { principal: 'user-a' });

    expect(backend.embedCalls).toHaveLength(2);
  });

  it('keeps requests with other custom or truncate parameters apart (#647)', async () => {
    const backend = makeEmbedBackend({});
    const middleware = createEmbeddingCachingMiddleware({ unidentified: 'share' });
    const embed = (parameters: IREmbedRequest['parameters']) => {
      const metadata = { requestId: 'r', timestamp: 0, provenance: {} };
      return middleware({ input: 'same input', parameters, metadata }, (r) => backend.embed!(r));
    };

    for (let i = 0; i < 2; i++) {
      await embed({ model: 'm' });
      await embed({ model: 'm', custom: { input_type: 'query' } });
      await embed({ model: 'm', truncate: false });
    }

    expect(backend.embedCalls).toHaveLength(3);
  });

  it('caches the vectors of the backend, and shortens them for each request (#649)', async () => {
    const backend = makeEmbedBackend({ dimensions: 4 });
    const bridge = makeBridge(backend).useEmbed(
      createEmbeddingCachingMiddleware({ unidentified: 'share' })
    );
    const lengths: number[] = [];
    for (const options of [
      { dimensions: 2 },
      {},
      { dimensions: 6, dimensionStrategy: 'pad' },
      { dimensions: 2 },
    ] as const) {
      const response = await bridge.embed('same', options);
      expect(response.dimensions).toBe(response.embeddings[0]!.vector.length);
      lengths.push(response.dimensions);
    }
    expect(lengths).toEqual([2, 4, 6, 2]);
    expect(backend.embedCalls).toHaveLength(1);
  });

  it('keeps the backends of bridges that share the cache apart (#649)', async () => {
    const cache = createEmbeddingCachingMiddleware({ unidentified: 'share' });
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(new URL(url).host);
      return Promise.resolve(Response.json({ data: [{ index: 0, embedding: [1] }] }));
    });
    try {
      const at = (host: string) =>
        makeBridge(
          new OpenAIBackendAdapter({ apiKey: 'k', baseURL: `https://${host}/v1` })
        ).useEmbed(cache);
      await at('a.test').embed('same', { model: 'm' });
      await at('b.test').embed('same', { model: 'm' });
      // Another adapter for the same server may use the entry, if the model is named
      await at('a.test').embed('same', { model: 'm' });
      expect(urls).toEqual(['a.test', 'b.test']);

      await at('a.test').embed('same');
      await at('a.test').embed('same');
      expect(urls).toHaveLength(4);
    } finally {
      vi.unstubAllGlobals();
    }

    // Without a baseURL, only the instance tells them apart
    const [one, two] = [makeEmbedBackend({ dimensions: 4 }), makeEmbedBackend({ dimensions: 8 })];
    const first = makeBridge(one).useEmbed(cache);
    const second = makeBridge(two).useEmbed(cache);
    for (let i = 0; i < 2; i++) {
      expect((await first.embed('same', { model: 'm' })).dimensions).toBe(4);
      expect((await second.embed('same', { model: 'm' })).dimensions).toBe(8);
    }
    expect(one.embedCalls).toHaveLength(1);
    expect(two.embedCalls).toHaveLength(1);
  });

  it('does not keep the vectors of a fallback (#649)', async () => {
    const preferred = makeEmbedBackend({ name: 'preferred', dimensions: 4 });
    const other = makeEmbedBackend({ name: 'other', dimensions: 8 });
    const working = preferred.embed!;
    const down = () => Promise.reject(new Error('down'));
    const onWarning = vi.fn();
    const router = new Router({
      enableCircuitBreaker: true,
      circuitBreakerThreshold: 1,
      onWarning,
    });
    router.register('other', other).register('preferred', preferred);
    router.setFallbackChain(['preferred', 'other']);
    const bridge = makeBridge(router).useEmbed(
      createEmbeddingCachingMiddleware({ unidentified: 'share' })
    );

    preferred.embed = down;
    // First a failure, then the circuit is open and the router does not ask it at all
    for (let i = 0; i < 2; i++) {
      const response = await bridge.embed('same', { model: 'm' });
      expect(response.dimensions).toBe(8);
      expect(response.metadata.warnings).toMatchObject([
        { category: 'model-substituted', details: { from: 'preferred', to: 'other' } },
      ]);
    }

    expect(onWarning).toHaveBeenCalledTimes(2);

    preferred.embed = working;
    router.closeCircuitBreaker('preferred');
    const response = await bridge.embed('same', { model: 'm' });
    expect(response.dimensions).toBe(4);
    expect(response.metadata.warnings ?? []).toEqual([]);

    // The cached vector is one of the preferred backend, so it is right while that is down too
    router.openCircuitBreaker('preferred');
    expect((await bridge.embed('same', { model: 'm' })).dimensions).toBe(4);
    expect(other.embedCalls).toHaveLength(2);

    // Another order is another preferred backend
    router.setFallbackChain(['other', 'preferred']);
    expect((await bridge.embed('same', { model: 'm' })).dimensions).toBe(8);
  });

  it.each([{ unidentified: 'share' }, {}, { keyGenerator: () => 'key' }] as const)(
    'an abort ends the question what a backend can do, with %o (#649)',
    async (config) => {
      const backend = makeEmbedBackend({});
      backend.discoverCapabilities = (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      backend.embed = (_request, signal) => {
        signal?.throwIfAborted();
        throw new Error('not reached');
      };
      const bridge = makeBridge(new Router().register('one', backend)).useEmbed(
        createEmbeddingCachingMiddleware(config)
      );
      const signal = AbortSignal.timeout(50);
      await expect(bridge.embed('t', { model: 'm', signal })).rejects.toThrow();
    },
    1000
  );

  it('does not ask for the source if nothing is cached (#649)', async () => {
    const backend = makeEmbedBackend({});
    backend.embedSource = vi.fn(() => 'mine');
    const bridge = makeBridge(backend).useEmbed(createEmbeddingCachingMiddleware());
    await bridge.embed('t');
    expect(backend.embedSource).not.toHaveBeenCalled();
    await bridge.embed('t', { principal: 'user' });
    expect(backend.embedSource).toHaveBeenCalled();
  });

  it('does not serve one caller the embedding cached for another (#44)', async () => {
    // A single shared middleware instance -- i.e. one process serving two
    // users. Identical input, different principal: the second caller must
    // reach the backend rather than be handed the first caller's vector.
    const backend = makeEmbedBackend({});
    const bridge = makeBridge(backend).useEmbed(createEmbeddingCachingMiddleware());

    await bridge.embed('same input', { principal: 'user-a' });
    await bridge.embed('same input', { principal: 'user-b' });

    expect(backend.embedCalls).toHaveLength(2);
  });

  it('does not cache at all when the request carries no caller identity (#44)', async () => {
    // The safe default: with nothing to scope on, an entry written now
    // could only be read later by somebody unknown, so none is written.
    const backend = makeEmbedBackend({});
    const bridge = makeBridge(backend).useEmbed(createEmbeddingCachingMiddleware());

    await bridge.embed('same input');
    const second = await bridge.embed('same input');

    expect(backend.embedCalls).toHaveLength(2);
    expect(second.metadata.warnings?.map((w) => w.category)).toContain('cache-bypassed');
  });

  it("unidentified: 'share' keeps the single-tenant shared cache working", async () => {
    // One process, one audience: sharing every entry is the reason caching
    // was switched on, and saying so restores the pre-#44 behaviour.
    const backend = makeEmbedBackend({});
    const bridge = makeBridge(backend).useEmbed(
      createEmbeddingCachingMiddleware({ unidentified: 'share' })
    );

    await bridge.embed('same input');
    const second = await bridge.embed('same input');

    expect(backend.embedCalls).toHaveLength(1);
    expect(second.metadata.warnings?.map((w) => w.category) ?? []).not.toContain('cache-bypassed');
  });

  it('scopeKey prevents cross-tenant cache collisions for identical input on a shared cache', async () => {
    // Regression test for the cache-key-collision fix: with a single shared
    // middleware instance (i.e. a shared cache), distinct scopeKey values
    // for otherwise-identical requests must produce distinct cache entries,
    // so one tenant never receives another tenant's cached embedding.
    const backend = makeEmbedBackend({});
    let currentTenant = 'tenant-a';
    const sharedCachingMiddleware = createEmbeddingCachingMiddleware({
      scopeKey: () => currentTenant,
    });
    const bridge = makeBridge(backend).useEmbed(sharedCachingMiddleware);

    currentTenant = 'tenant-a';
    await bridge.embed('same input');

    currentTenant = 'tenant-b';
    await bridge.embed('same input');

    expect(backend.embedCalls).toHaveLength(2);
  });

  it('tracks cost from usage and registry pricing', async () => {
    const backend = makeEmbedBackend({});
    const costs: number[] = [];
    const bridge = makeBridge(backend).useEmbed(
      createEmbeddingCostTrackingMiddleware({
        costPer1M: 1.0,
        onCost: (record) => costs.push(record.costUSD),
      })
    );

    await bridge.embed(['a', 'b']); // 6 tokens at $1/1M
    expect(costs).toHaveLength(1);
    expect(costs[0]).toBeCloseTo(6 / 1_000_000);
  });
});
