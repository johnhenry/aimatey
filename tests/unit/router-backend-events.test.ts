/**
 * `backend:selected` and `backend:failover`: a bridge reports each backend that its
 * router tries (#439).
 */

import { describe, expect, it, vi } from 'vitest';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { AdapterError, ErrorCode, RateLimitError } from '@johnhenry/aimatey-errors';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type {
  BackendAdapter,
  BackendEvent,
  BridgeConfig,
  IRChatRequest,
  IRStreamChunk,
  RouterConfig,
} from '@johnhenry/aimatey-types';

const SECRET = 'sk-secret-in-an-error';
const PROMPT = 'the text of the message';
const request = { model: 'm', messages: [{ role: 'user' as const, content: PROMPT }] };

/** How a backend fails, if it does. In a stream, `chunk` fails with an error chunk. */
type Failure = { throws: () => unknown; chunk?: Record<string, unknown>; after?: boolean };

const limited = (): Failure => ({
  throws: () => new RateLimitError({ message: SECRET, isRetryable: true, provenance: {} }),
});
const failed = (code: ErrorCode = ErrorCode.PROVIDER_ERROR, isRetryable = true): Failure => ({
  throws: () => new AdapterError({ code, message: SECRET, isRetryable, provenance: {} }),
});

function backend(name: string, failure?: Failure): BackendAdapter {
  return {
    metadata: {
      name: `${name}-adapter`,
      version: '1.0.0',
      provider: 'Mock',
      capabilities: {
        streaming: true,
        multiModal: false,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
      },
    },
    execute: async (ir: IRChatRequest) => {
      if (failure) throw failure.throws();
      return {
        message: { role: 'assistant', content: name },
        finishReason: 'stop',
        metadata: { ...ir.metadata, provenance: { backend: name } },
      };
    },
    executeStream: async function* (ir: IRChatRequest): AsyncGenerator<IRStreamChunk> {
      yield { type: 'start', sequence: 0, metadata: ir.metadata };
      if (failure?.after) yield { type: 'content', sequence: 1, delta: 'Hel' };
      if (failure?.chunk) {
        const error = { code: 'X', message: SECRET, ...failure.chunk };
        yield { type: 'error', sequence: 2, error } as IRStreamChunk;
        return;
      }
      if (failure) throw failure.throws();
      yield { type: 'content', sequence: 1, delta: name };
      yield { type: 'done', sequence: 2, finishReason: 'stop' };
    },
  } as BackendAdapter;
}

function setup(
  backends: Record<string, Failure | undefined>,
  config: Partial<RouterConfig> = {},
  bridgeConfig?: Partial<BridgeConfig>
) {
  const router = new Router({ defaultBackend: Object.keys(backends)[0], ...config });
  for (const [name, failure] of Object.entries(backends)) {
    router.register(name, backend(name, failure));
  }
  const bridge = new Bridge(new OpenAIFrontendAdapter(), router, bridgeConfig);
  const events: BackendEvent[] = [];
  const all: Array<{ type: string; requestId?: string }> = [];
  bridge.on('backend:selected', (event) => void events.push(event as BackendEvent));
  bridge.on('backend:failover', (event) => void events.push(event as BackendEvent));
  bridge.on('*', (event) => void all.push(event));
  return { router, bridge, events, all };
}

/** `+a` for a selected backend, `a>b CODE` for a failover. */
const short = (events: readonly BackendEvent[]): string[] =>
  events.map((e) =>
    e.type === 'backend:selected'
      ? `+${e.backend}`
      : `${e.previousBackend ?? ''}>${e.backend} ${e.reason}`
  );

describe.each(['chat', 'chatStream'] as const)('the backends of a %s', (method) => {
  const send = async (bridge: Bridge, options?: { backend?: string; signal?: AbortSignal }) => {
    if (method === 'chat') {
      await bridge.chat(request, options).catch(() => {});
    } else {
      try {
        for await (const _ of bridge.chatStream(request, options));
      } catch {
        // The events are what counts.
      }
    }
  };

  it('one selected for one attempt', async () => {
    const { bridge, events } = setup({ a: undefined, b: undefined });
    await send(bridge);
    expect(short(events)).toEqual(['+a']);
  });

  it('a failover and a selected for each next attempt, with its own reason', async () => {
    const { bridge, events } = setup({ a: limited(), b: failed(), c: undefined, d: undefined });
    await send(bridge);
    expect(short(events)).toEqual([
      '+a',
      'a>b RATE_LIMIT_EXCEEDED',
      '+b',
      'b>c PROVIDER_ERROR',
      '+c',
    ]);
  });

  it('come between the start and the end of the request, with its id', async () => {
    const { bridge, all } = setup({ a: limited(), b: undefined });
    await send(bridge);
    const [start, end] =
      method === 'chat'
        ? ['request:start', 'request:success']
        : ['stream:start', 'stream:complete'];
    expect(all.map((e) => e.type)).toEqual([
      start,
      'backend:selected',
      'backend:failover',
      'backend:selected',
      end,
    ]);
    expect(all[0]!.requestId).toBeTruthy();
    expect(new Set(all.map((e) => e.requestId)).size).toBe(1);
  });

  it('have names and codes only', async () => {
    const { bridge, events } = setup({ a: limited(), b: undefined });
    await send(bridge);
    expect(events.map((e) => Object.keys(e).sort())).toEqual([
      ['backend', 'requestId', 'timestamp', 'type'],
      ['backend', 'previousBackend', 'reason', 'requestId', 'timestamp', 'type'],
      ['backend', 'requestId', 'timestamp', 'type'],
    ]);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(JSON.stringify(events)).not.toContain(PROMPT);
  });

  it.each([
    ['a code that is not ours', () => Object.assign(new Error(SECRET), { code: SECRET })],
    ['a name of an object member', () => Object.assign(new Error(SECRET), { code: 'toString' })],
    ['no error at all', () => SECRET],
    ['nothing', () => undefined],
  ])('the reason is UNKNOWN_ERROR for %s', async (_, throws) => {
    const { bridge, events } = setup({ a: { throws }, b: undefined });
    await send(bridge);
    expect(short(events)).toEqual(['+a', 'a>b UNKNOWN_ERROR', '+b']);
  });

  it('the reason of a timeout is PROVIDER_TIMEOUT', async () => {
    const throws = () => new DOMException(SECRET, 'TimeoutError');
    const { bridge, events } = setup({ a: { throws }, b: undefined });
    await send(bridge);
    expect(short(events)).toEqual(['+a', 'a>b PROVIDER_TIMEOUT', '+b']);
  });

  it.each<[string, Partial<RouterConfig>, string]>([
    ['explicit', {}, 'b'],
    ['model-based', {}, 'b'],
    // No costs are known, so it is the default.
    ['cost-optimized', {}, 'b'],
    ['latency-optimized', {}, 'a'],
    ['round-robin', {}, 'a'],
    ['random', {}, 'c'],
    ['custom', { customRouter: async () => 'c' }, 'c'],
  ])('routing strategy %s', async (routingStrategy, config, first) => {
    const { bridge, router, events } = setup({ a: failed(), b: failed(), c: failed() }, {
      ...config,
      routingStrategy,
      defaultBackend: 'b',
    } as Partial<RouterConfig>);
    router.setModelMapping({ m: 'b' });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    await send(bridge);
    random.mockRestore();

    const seen = short(events);
    expect(seen[0]).toBe(`+${first}`);
    // Each of the three once, and each after the first with where it comes from.
    const order = events.filter((e) => e.type === 'backend:selected').map((e) => e.backend);
    expect([...order].sort()).toEqual(['a', 'b', 'c']);
    expect(seen).toEqual([
      `+${order[0]}`,
      `${order[0]}>${order[1]} PROVIDER_ERROR`,
      `+${order[1]}`,
      `${order[1]}>${order[2]} PROVIDER_ERROR`,
      `+${order[2]}`,
    ]);
  });

  it('no failover with fallbackStrategy none', async () => {
    const { bridge, events } = setup({ a: failed(), b: undefined }, { fallbackStrategy: 'none' });
    await send(bridge);
    expect(short(events)).toEqual(['+a']);
  });

  it('fallbackStrategy parallel', async () => {
    const { bridge, events } = setup(
      { a: failed(), b: failed(ErrorCode.NETWORK_ERROR), c: undefined },
      { fallbackStrategy: 'parallel' }
    );
    await send(bridge);
    expect(short(events)).toEqual([
      '+a',
      'a>b PROVIDER_ERROR',
      '+b',
      // A stream is never raced: here c takes over from b.
      method === 'chat' ? 'a>c PROVIDER_ERROR' : 'b>c NETWORK_ERROR',
      '+c',
    ]);
  });

  it('fallbackStrategy custom', async () => {
    const { bridge, events } = setup(
      { a: failed(), b: undefined, c: undefined },
      { fallbackStrategy: 'custom', customFallback: async () => 'c' }
    );
    await send(bridge);
    expect(short(events)).toEqual(['+a', 'a>c PROVIDER_ERROR', '+c']);
  });

  it('a failover from nowhere when no backend could be selected', async () => {
    const { bridge, events } = setup(
      { a: undefined },
      {
        routingStrategy: 'custom',
        customRouter: async () => {
          throw new Error(SECRET);
        },
      }
    );
    await send(bridge);
    expect(short(events)).toEqual(['>a UNKNOWN_ERROR', '+a']);
    expect(events[0]!.previousBackend).toBeUndefined();
  });

  it('a backend whose circuit is open is reported as the reason', async () => {
    const { bridge, router, events } = setup(
      { a: undefined, b: undefined },
      { enableCircuitBreaker: true }
    );
    router.openCircuitBreaker('a');
    await send(bridge);
    expect(short(events)).toEqual(['+a', 'a>b PROVIDER_UNAVAILABLE', '+b']);
  });

  it('no failover for a request that was aborted', async () => {
    const controller = new AbortController();
    const throws = () => {
      controller.abort();
      return new Error('cut');
    };
    const { bridge, events } = setup({ a: { throws }, b: undefined });
    await send(bridge, { signal: controller.signal });
    expect(short(events)).toEqual(['+a']);
  });

  it('a listener that throws changes nothing', async () => {
    const { bridge, events, all } = setup({ a: failed(), b: undefined });
    for (const type of ['backend:selected', 'backend:failover'] as const) {
      bridge.on(type, () => {
        throw new Error('listener');
      });
    }
    await send(bridge);
    expect(short(events)).toEqual(['+a', 'a>b PROVIDER_ERROR', '+b']);
    expect(all.at(-1)!.type).toMatch(/success|complete/);
  });

  it('each of two bridges on one router hears of its own requests', async () => {
    const { bridge, router, events } = setup({ a: undefined, b: undefined });
    const other = new Bridge(new OpenAIFrontendAdapter(), router);
    const heard: BackendEvent[] = [];
    other.on('*', (event) => {
      if (event.type === 'backend:selected') heard.push(event as BackendEvent);
    });
    await Promise.all([send(bridge, { backend: 'a' }), send(other, { backend: 'b' })]);
    expect([short(events), short(heard)]).toEqual([['+a'], ['+b']]);
  });

  it('a single backend has no such events', async () => {
    const bridge = new Bridge(new OpenAIFrontendAdapter(), backend('a'));
    const types: string[] = [];
    bridge.on('*', (event) => void types.push(event.type));
    await send(bridge);
    expect(types.filter((type) => type.startsWith('backend:'))).toEqual([]);
  });

  it('a backend is called as before when nobody listens', async () => {
    const adapter = backend('a');
    const name = method === 'chat' ? 'execute' : 'executeStream';
    const call = vi.spyOn(adapter, name);
    await send(new Bridge(new OpenAIFrontendAdapter(), adapter));
    expect(call.mock.calls[0]).toHaveLength(2);
  });
});

describe('a stream', () => {
  const drain = async (bridge: Bridge): Promise<void> => {
    for await (const _ of bridge.chatStream(request));
  };

  it.each([
    [{ code: 'RATE_LIMIT_EXCEEDED' }, 'RATE_LIMIT_EXCEEDED'],
    // The adapters put the name of the error in `code`, and its code in the details.
    [{ code: 'ProviderError', details: { errorCode: 'MODEL_LOADING' } }, 'MODEL_LOADING'],
    [{ code: 'TimeoutError' }, 'PROVIDER_TIMEOUT'],
    [{ code: SECRET, details: { errorCode: SECRET } }, 'PROVIDER_ERROR'],
  ])('takes the reason from the error chunk %j', async (chunk, reason) => {
    const { bridge, events } = setup({ a: { throws: () => undefined, chunk }, b: undefined });
    await drain(bridge);
    expect(short(events)).toEqual(['+a', `a>b ${reason}`, '+b']);
  });

  it('that fails after its first text is not failed over', async () => {
    const { bridge, events } = setup({ a: { ...failed(), after: true }, b: undefined });
    await drain(bridge);
    expect(short(events)).toEqual(['+a']);
  });
});

it('a retry of the bridge is a new attempt', async () => {
  vi.useFakeTimers();
  try {
    const { bridge, events } = setup({ a: failed() }, { fallbackStrategy: 'none' }, { retries: 1 });
    const result = bridge.chat(request).catch(() => {});
    await vi.runAllTimersAsync();
    await result;
    expect(short(events)).toEqual(['+a', '+a']);
  } finally {
    vi.useRealTimers();
  }
});

it('executeIR stays silent', async () => {
  const { bridge, all } = setup({ a: undefined });
  await bridge.executeIR({
    messages: [{ role: 'user', content: 'hi' }],
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  });
  expect(all).toEqual([]);
});

it('a router without a bridge reports to `onBackendEvent`', async () => {
  const { router } = setup({ a: limited(), b: undefined });
  const events: BackendEvent[] = [];
  await router.execute(
    {
      messages: [{ role: 'user', content: 'hi' }],
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    },
    undefined,
    {
      onBackendEvent: (event) => {
        events.push(event);
        throw new Error('ignored');
      },
    }
  );
  expect(short(events)).toEqual(['+a', 'a>b RATE_LIMIT_EXCEEDED', '+b']);
  expect(events[0]!.requestId).toBe('r');
});
