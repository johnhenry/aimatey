---
title: "Testing Guide"
description: "Testing aimatey integrations with mock adapters, test bridges, and the @johnhenry/aimatey-testing utilities."
---

Comprehensive testing strategy and practices for aimatey applications.

:::success Test Coverage
- **Test Suite**: 14 integration applications + unit tests
- **Overall Pass Rate**: 100% (core packages)
- **Production Validation**: ✅ Complete
:::

## Test Coverage Overview

### Package Test Status

| Package | Unit Tests | Integration Tests | Pass Rate | Status |
|---------|------------|-------------------|-----------|--------|
| @johnhenry/aimatey-core | ✅ Yes | ✅ Yes (4/4) | 100% | Production-ready |
| @johnhenry/aimatey-backend | ✅ Yes | ✅ Yes (24 providers) | 100% | Production-ready |
| @johnhenry/aimatey-frontend | ✅ Yes | ✅ Yes (7 adapters) | 100% | Production-ready |
| @johnhenry/aimatey-middleware | ✅ Yes | ✅ Yes (4/4 types) | 100% | Production-ready |
| @johnhenry/aimatey-http | ✅ Yes | ✅ Yes (6/6 tests) | 100% | Production-ready |
| @johnhenry/aimatey-wrapper | ✅ Yes | ✅ Yes (28/28) | 100% | Production-ready |
| @johnhenry/aimatey-cli | ✅ Yes | ✅ Yes (9/9) | 100% | Production-ready |
| @johnhenry/aimatey-react-hooks | ✅ Yes | ✅ Yes (build) | 100% | Production-ready |
| @johnhenry/aimatey-utils | ✅ Yes | ✅ Yes (50+ utils) | 100% | Production-ready |
| @johnhenry/aimatey-types | ✅ Yes | ✅ Yes | 100% | Production-ready |

## Testing Strategy

### 1. Unit Testing

Test individual components in isolation with mocked dependencies.

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser/mock';

describe('Bridge', () => {
  it('should process chat requests', async () => {
    const mockBackend = new MockBackendAdapter({
      defaultResponse: 'Mock response',
    });

    const bridge = new Bridge(
      new OpenAIFrontendAdapter(),
      mockBackend
    );

    const response = await bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [{ role: 'user', content: 'Hello' }]
    });

    expect(response.choices[0].message.content).toBe('Mock response');
  });
});
```

### 2. Integration Testing

Test multiple components working together.

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';

describe('OpenAI Integration', () => {
  it('should make real API calls', async () => {
    const bridge = new Bridge(
      new OpenAIFrontendAdapter(),
      new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY })
    );

    const response = await bridge.chat({
      model: 'gpt-6-luna',
      messages: [{ role: 'user', content: 'Say hello' }],
      max_tokens: 2000
    });

    expect(response.choices).toHaveLength(1);
    expect(response.choices[0].message.content).toBeTruthy();
  });
});
```

### 3. End-to-End Testing

Test complete user flows with real services.

```typescript
import request from 'supertest';
import { app } from '../server';

describe('HTTP API E2E', () => {
  it('should handle chat requests', async () => {
    const response = await request(app)
      .post('/v1/chat/completions')
      .send({
        model: 'gpt-6.2-sol',
        messages: [{ role: 'user', content: 'Test' }]
      })
      .expect(200);

    expect(response.body.choices).toBeDefined();
  });
});
```

## Mock Backend Adapter

Use the packaged `MockBackendAdapter` for deterministic tests - it implements the
real `BackendAdapter` interface, so a `Bridge` drives it exactly like a live
provider. (A hand-rolled mock with `chat()` / `chatStream()` methods will never be
called: the bridge invokes `execute()` / `executeStream()`.)

```typescript
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser/mock';

const backend = new MockBackendAdapter({
  defaultResponse: 'Default mock response',
  modelResponses: {
    'gpt-6.2-sol': 'A response only gpt-6.2-sol gets',
  },
  simulateStreaming: true,
  streamChunkDelay: 0,
});
```

Per-request control goes through `responseGenerator`, which sees the IR request:

```typescript
const backend = new MockBackendAdapter({
  responseGenerator: (request) => {
    const lastMessage = request.messages[request.messages.length - 1];
    return JSON.stringify(lastMessage?.content).includes('weather')
      ? 'It is sunny.'
      : 'I do not know.';
  },
});
```

## Record and replay

A mock answers what you tell it to. A recording answers what the real backend answered. `createReplayBackend` from `@johnhenry/aimatey-testing` wraps any `BackendAdapter`: run a suite once in `record` mode against the real backend, commit the recording (a *cassette*), and from then on run it in `replay` mode, offline, with the wrapped backend never called. It covers `execute` (chat), `executeStream`, `decide` and `embed`.

```typescript
import { describe, expect, it } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser/mock';
import { ReplayMissError, createReplayBackend } from '@johnhenry/aimatey-testing/replay';
import { createFileReplayStore } from '@johnhenry/aimatey-testing/replay/file-store';

const RECORD = process.env.RECORD === '1';
const CASSETTE = new URL('./cassettes/gate.json', import.meta.url).pathname;

// The backend to record from. Only built when recording; a mock stands in for a provider here.
const realBackend = () => new MockBackendAdapter({ defaultResponse: 'The gate stays shut.' });

function createBridge() {
  const backend = createReplayBackend({
    mode: RECORD ? 'record' : 'replay',
    backend: RECORD ? realBackend() : undefined, // replay needs no backend at all
    store: createFileReplayStore(CASSETTE),
  });
  return { backend, bridge: new Bridge(new OpenAIFrontendAdapter(), backend) };
}

describe('gate', () => {
  it('answers from the cassette', async () => {
    const { backend, bridge } = createBridge();

    const response = await bridge.chat({
      model: 'mock-model',
      messages: [{ role: 'user', content: 'Open the gate.' }],
    });

    expect(JSON.stringify(response)).toContain('The gate stays shut.');
    expect(backend.stats).toEqual(
      RECORD ? { replayed: 0, recorded: 1, misses: 0 } : { replayed: 1, recorded: 0, misses: 0 }
    );
  });

  it.skipIf(RECORD)('fails on a request that was never recorded', async () => {
    const { backend, bridge } = createBridge();

    // decide() and direct backend calls reject with the ReplayMissError itself.
    await expect(
      bridge.decide('state', { open: { type: 'noul', instructions: 'Should the gate open?' } })
    ).rejects.toBeInstanceOf(ReplayMissError);

    // chat() wraps backend errors: the miss is the AdapterError's `cause`.
    const error = await bridge
      .chat({ model: 'mock-model', messages: [{ role: 'user', content: 'Something else.' }] })
      .catch((caught: unknown) => caught);
    expect((error as Error).cause).toBeInstanceOf(ReplayMissError);
    expect(backend.stats.misses).toBe(2);
  });
});
```

```bash
RECORD=1 npx vitest run   # calls the backend, writes cassettes/gate.json
npx vitest run            # replays; no key, no network
```

The root of `@johnhenry/aimatey-testing` exports the same names, but it needs Node, as it also has helpers that read and write files. Import from the subpaths, as above, in code that also runs in a browser: `@johnhenry/aimatey-testing/replay` is browser-safe; `@johnhenry/aimatey-testing/replay/file-store` is Node only.

### Modes

| Mode | Behaviour |
| --- | --- |
| `replay` (default) | Never calls anything. A request with no recording throws `ReplayMissError`. |
| `record` | Always calls the wrapped backend and stores the outcome. The first recording made for a request replaces whatever the store held for it, so re-recording leaves nothing stale. |
| `auto` | Replays when a recording exists, otherwise calls the wrapped backend and appends the result. |

### How a request is matched

A recording is filed under the SHA-256 of the canonical JSON of `{ kind, request }`, where `kind` is `chat`, `stream`, `decide` or `embed`. Object key order never matters; array order does. Before hashing, the `stream` flag and every `metadata` field except `metadata.custom` are removed (`requestId`, `timestamp` and the like), because they change between runs and do not change the answer. The `trust` label of a chat message is removed too, because no adapter sends it. Everything else is part of the key: the model, the messages, the parameters, the tools.

So a cassette goes stale when the request changes, and that is the point. Edit a prompt and the next replay run fails with a miss that names the request:

```text
Replay miss for chat request 59a6455c…: no recording exists for it.
  request: chat model=mock-model messages=2 last=user:"Open the gate."
  Record it by running once with mode 'record' (or 'auto').
```

`ReplayMissError` has `code: 'REPLAY_MISS'` and carries `hash`, `kind`, `index`, `recorded`, the normalized `request` and the one-line `summary`. Where it surfaces depends on the call: `bridge.decide()` and direct backend calls reject with it, while `bridge.chat()` wraps backend errors in an `AdapterError` and the miss is its `cause`.

To key on less, pass `normalize(request, { kind, defaultNormalize })`. `backend.hashRequest(kind, request)` returns the hash a request would be filed under.

Each hash holds a sequence: the Nth identical call made through one backend gets the Nth recording. Running past the end is a miss, unless `onExhausted: 'last'` keeps serving the last one. `backend.reset()` starts the counts over, and `backend.stats` counts `replayed`, `recorded` and `misses`.

### What is stored

- **One JSON file per cassette**, with keys sorted at every level, so a re-record is one reviewable diff and the bytes do not depend on call order. Use one cassette per suite. `createMemoryReplayStore(cassette?)` holds the same format in memory, for browsers.
- **Responses as recorded**, including their `metadata.requestId` and `timestamp`. In `record` and `auto` mode the caller is handed the stored form, so the JSON of a recording run and of a replay run are the same bytes.
- **Streams** as their chunk list, replayed in order. No timing is recorded; `streamChunkDelayMs` paces them.
- **Errors** pass through unrecorded by default. With `recordErrors: true` a thrown error is stored and replayed by throwing a `ReplayedError`. Aborts are never recorded.
- **Secrets** under keys such as `authorization`, `x-api-key`, `apiKey`, `password` and `cookie` (`DEFAULT_SECRET_KEYS`) are replaced by `"[REDACTED]"` before anything is hashed or stored. Add keys with `secretKeys`, or rewrite any stored value with `redact(value, { kind, part })`. Redaction is by key, not by scanning text: a secret pasted into a message body is content and is recorded. Read a cassette before you commit it.

### Making other things repeatable

A cassette pins the model's answers. For the whole run to be repeatable, whatever builds the request must be deterministic too:

- `bridge.runTools()` stamps each request with an id and a timestamp. They are not part of the replay key, but pass `generateId` and `clock` if your assertions read them.
- [`takeTurn`](/packages/interactions/#taking-a-turn) assembles its context from the world on every turn, so the same world gives the same request. Set `onDeciderError: 'throw'` in tests; with the default a miss is swallowed and the agent takes its fallback action.
- A [simulation](/packages/simulation/#reproducibility) with the same seed, the same stimuli and a replayed decider produces the same event log.

The [village example](https://github.com/johnhenry/aimatey/tree/main/examples/village) tests six scenarios this way, and the [village guard tutorial](/tutorials/village-guard/#step-6-record-a-cassette) records a cassette step by step. The full option list is in the [testing package readme](https://github.com/johnhenry/aimatey/blob/main/packages/aimatey-testing/readme.md).

## Testing Patterns

### Testing Streaming

```typescript
it('should handle streaming responses', async () => {
  const stream = bridge.chatStream({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: 'Count to 5' }],
    stream: true
  });

  let fullText = '';
  for await (const chunk of stream) {
    if (chunk.choices?.[0]?.delta?.content) {
      fullText += chunk.choices[0].delta.content;
    }
  }

  expect(fullText.length).toBeGreaterThan(0);
});
```

### Testing Error Handling

A `MockResponse` may carry an `error`, which the adapter throws instead of
responding:

```typescript
it('should handle backend errors gracefully', async () => {
  const failingBackend = new MockBackendAdapter({
    defaultResponse: { error: new Error('API Error') },
  });

  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    failingBackend
  );

  await expect(
    bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [{ role: 'user', content: 'Hello' }]
    })
  ).rejects.toThrow('API Error');
});
```

### Testing Middleware

```typescript
it('should execute middleware in order', async () => {
  const order: string[] = [];

  const middleware1: Middleware = async (context, next) => {
    order.push('before-1');
    const response = await next();
    order.push('after-1');
    return response;
  };

  const middleware2: Middleware = async (context, next) => {
    order.push('before-2');
    const response = await next();
    order.push('after-2');
    return response;
  };

  bridge.use(middleware1);
  bridge.use(middleware2);

  await bridge.chat({ /* ... */ });

  expect(order).toEqual([
    'before-1',
    'before-2',
    'after-2',
    'after-1'
  ]);
});
```

### Testing Router Failover

A `Router` takes only a config object - backends are added with `register()`, and
requests still go through a `Bridge`, since the router is itself a backend
adapter and has no `chat()` of its own. Ordered failover is a fallback chain plus
`fallbackStrategy: 'sequential'`; there is no `'priority'` strategy.

```typescript
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser/mock';

it('should failover to secondary backend', async () => {
  const primary = new MockBackendAdapter({
    responseGenerator: () => {
      throw new Error('Primary failed');
    }
  });

  const secondary = new MockBackendAdapter({
    defaultResponse: 'Fallback response'
  });

  const router = new Router({
    routingStrategy: 'explicit',
    defaultBackend: 'primary',
    fallbackStrategy: 'sequential'
  });

  router.register('primary', primary);
  router.register('secondary', secondary);
  router.setFallbackChain(['primary', 'secondary']);

  const bridge = new Bridge(new OpenAIFrontendAdapter(), router);

  const response = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: 'Test' }]
  });

  expect(response.choices[0].message.content).toBe('Fallback response');
});
```

## Test Utilities

### Request Assertion Helper

```typescript
function assertChatRequest(request: any) {
  expect(request).toBeDefined();
  expect(request.model).toBeTruthy();
  expect(request.messages).toBeInstanceOf(Array);
  expect(request.messages.length).toBeGreaterThan(0);

  request.messages.forEach((msg: any) => {
    expect(msg.role).toMatch(/^(system|user|assistant|tool)$/);
    expect(msg.content).toBeTruthy();
  });
}
```

### Response Assertion Helper

```typescript
function assertChatResponse(response: any) {
  expect(response).toBeDefined();
  expect(response.id).toBeTruthy();
  expect(response.choices).toBeInstanceOf(Array);
  expect(response.choices.length).toBeGreaterThan(0);

  const choice = response.choices[0];
  expect(choice.message).toBeDefined();
  expect(choice.message.role).toBe('assistant');
  expect(choice.message.content).toBeTruthy();
}
```

## Best Practices

### 1. Use Environment Variables

```typescript
// test.env
OPENAI_API_KEY=sk-test-...
ANTHROPIC_API_KEY=sk-ant-test-...

// test setup
import dotenv from 'dotenv';
dotenv.config({ path: '.env.test' });
```

### 2. Mock External Dependencies

```typescript
jest.mock('@johnhenry/aimatey-backend/openai', () => ({
  OpenAIBackendAdapter: jest.fn().mockImplementation(() => ({
    chat: jest.fn().mockResolvedValue({ /* mock response */ })
  }))
}));
```

### 3. Test Rate Limiting

```typescript
it('should respect rate limits', async () => {
  const limiter = new RateLimiter({ maxRequests: 5, windowMs: 1000 });

  const requests = Array(10).fill(null).map(() =>
    limiter.execute(async () => 'done')
  );

  const startTime = Date.now();
  await Promise.all(requests);
  const duration = Date.now() - startTime;

  // Should take at least 1 second (due to rate limit)
  expect(duration).toBeGreaterThanOrEqual(1000);
});
```

### 4. Test Cleanup

```typescript
afterEach(async () => {
  // Clear caches
  await cache.clear();

  // Close connections
  await db.close();

  // Reset mocks
  jest.clearAllMocks();
});
```

## Performance Testing

### Latency Testing

```typescript
it('should meet latency requirements', async () => {
  const start = Date.now();

  await bridge.chat({
    model: 'gpt-6-luna',
    messages: [{ role: 'user', content: 'Quick test' }],
    max_tokens: 2000
  });

  const duration = Date.now() - start;

  expect(duration).toBeLessThan(5000); // <5s
});
```

### Throughput Testing

```typescript
it('should handle high throughput', async () => {
  const requests = 100;
  const startTime = Date.now();

  await Promise.all(
    Array(requests).fill(null).map(() =>
      bridge.chat({ /* ... */ })
    )
  );

  const duration = (Date.now() - startTime) / 1000;
  const rps = requests / duration;

  expect(rps).toBeGreaterThan(10); // >10 req/s
});
```

## Continuous Integration

### GitHub Actions Example

```yaml
name: Test

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest

    steps:
      - uses: actions/checkout@v3

      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '18'

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        run: npm test
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}

      - name: Upload coverage
        uses: codecov/codecov-action@v3
```

## See Also

- [Record and replay](#record-and-replay)
- [Testing decision code](/guides/decisions/#testing-decision-code)
- [Testing Patterns Example](https://github.com/johnhenry/aimatey/tree/main/packages/aimatey-docs/examples/07-advanced-patterns)
