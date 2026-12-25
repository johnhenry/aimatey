/**
 * Tests for streaming.ts
 *
 * Tests for stream utilities including accumulation, transformation,
 * collection, validation, and backpressure handling.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  IRChatStream,
  IRStreamChunk,
  StreamContentChunk,
  StreamDoneChunk,
  StreamErrorChunk,
  IRMetadata,
} from '@johnhenry/aimatey-types';
import {
  // Stream Accumulation
  createStreamAccumulator,
  accumulateChunk,
  accumulatorToMessage,
  accumulatorToResponse,
  // Stream Transformation
  transformStream,
  filterStream,
  mapStream,
  tapStream,
  // Stream Collection
  collectStream,
  streamToResponse,
  streamToText,
  // Error Handling
  catchStreamErrors,
  streamWithTimeout,
  // Stream Utilities
  isContentChunk,
  isDoneChunk,
  isErrorChunk,
  getContentDeltas,
  // Stream Validation
  validateChunkSequence,
  validateStream,
  assembleStreamChunks,
  createStreamError,
  // Backpressure
  rateLimitStream,
  // Stream Splitting
  splitStream,
} from '@johnhenry/aimatey-utils';

// ============================================================================
// Test Helpers
// ============================================================================

/**
 * Create a mock async generator stream from chunks.
 */
async function* createMockStream(chunks: IRStreamChunk[]): IRChatStream {
  for (const chunk of chunks) {
    yield chunk;
  }
}

/**
 * Collect all items from an async generator.
 */
async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of gen) {
    items.push(item);
  }
  return items;
}

// ============================================================================
// createStreamAccumulator Tests
// ============================================================================

describe('createStreamAccumulator', () => {
  it('should create an empty accumulator', () => {
    const acc = createStreamAccumulator();

    expect(acc.content).toBe('');
    expect(acc.role).toBe('assistant');
    expect(acc.sequence).toBe(0);
    expect(acc.metadata).toBeUndefined();
  });

  it('should create independent accumulators', () => {
    const acc1 = createStreamAccumulator();
    const acc2 = createStreamAccumulator();

    acc1.content = 'modified';
    acc1.sequence = 5;

    expect(acc2.content).toBe('');
    expect(acc2.sequence).toBe(0);
  });
});

// ============================================================================
// accumulateChunk Tests
// ============================================================================

describe('accumulateChunk', () => {
  it('should accumulate content chunks', () => {
    const acc = createStreamAccumulator();
    const chunk: StreamContentChunk = {
      type: 'content',
      delta: 'Hello',
      sequence: 0,
    };

    const result = accumulateChunk(acc, chunk);

    expect(result.content).toBe('Hello');
    expect(result.sequence).toBe(0);
  });

  it('should accumulate multiple content chunks', () => {
    let acc = createStreamAccumulator();
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: ' ', sequence: 1 },
      { type: 'content', delta: 'World', sequence: 2 },
    ];

    for (const chunk of chunks) {
      acc = accumulateChunk(acc, chunk);
    }

    expect(acc.content).toBe('Hello World');
    expect(acc.sequence).toBe(2);
  });

  it('should accumulate metadata chunks', () => {
    let acc = createStreamAccumulator();
    const metadataChunk: IRStreamChunk = {
      type: 'metadata',
      sequence: 0,
      metadata: { model: 'test-model', provider: 'test' },
    };

    acc = accumulateChunk(acc, metadataChunk);

    expect(acc.metadata).toEqual({ model: 'test-model', provider: 'test' });
  });

  it('should accumulate tool_use chunks into assembled tool calls', () => {
    let acc = createStreamAccumulator();
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Checking.', sequence: 0 },
      {
        type: 'tool_use',
        sequence: 1,
        id: 'call_1',
        name: 'get_weather',
        inputDelta: '',
        index: 0,
      },
      {
        type: 'tool_use',
        sequence: 2,
        id: 'call_1',
        name: 'get_weather',
        inputDelta: '{"loc',
        index: 0,
      },
      {
        type: 'tool_use',
        sequence: 3,
        id: 'call_1',
        name: 'get_weather',
        inputDelta: 'ation":"SF"}',
        index: 0,
      },
    ];

    for (const chunk of chunks) {
      acc = accumulateChunk(acc, chunk);
    }

    const message = accumulatorToMessage(acc);
    expect(message.content).toEqual([
      { type: 'text', text: 'Checking.' },
      { type: 'tool_use', id: 'call_1', name: 'get_weather', input: { location: 'SF' } },
    ]);
  });

  it('should keep string content when no tool calls were streamed', () => {
    let acc = createStreamAccumulator();
    acc = accumulateChunk(acc, { type: 'content', delta: 'Hello', sequence: 0 });

    expect(accumulatorToMessage(acc).content).toBe('Hello');
  });

  it('should degrade malformed accumulated tool args to empty object', () => {
    let acc = createStreamAccumulator();
    acc = accumulateChunk(acc, {
      type: 'tool_use',
      sequence: 0,
      id: 'call_1',
      name: 'get_weather',
      inputDelta: '{"broken',
      index: 0,
    });

    expect(accumulatorToMessage(acc).content).toEqual([
      { type: 'tool_use', id: 'call_1', name: 'get_weather', input: {} },
    ]);
  });

  it('should merge multiple metadata chunks', () => {
    let acc = createStreamAccumulator();
    const metadata1: IRStreamChunk = {
      type: 'metadata',
      sequence: 0,
      metadata: { model: 'test-model' },
    };
    const metadata2: IRStreamChunk = {
      type: 'metadata',
      sequence: 1,
      metadata: { provider: 'test' },
    };

    acc = accumulateChunk(acc, metadata1);
    acc = accumulateChunk(acc, metadata2);

    expect(acc.metadata).toEqual({ model: 'test-model', provider: 'test' });
  });

  it('should handle non-accumulating chunk types', () => {
    const acc = createStreamAccumulator();
    const startChunk: IRStreamChunk = {
      type: 'start',
      sequence: 0,
      model: 'test',
    };

    const result = accumulateChunk(acc, startChunk);

    expect(result.content).toBe('');
    expect(result.sequence).toBe(0);
  });

  it('should not mutate original accumulator', () => {
    const acc = createStreamAccumulator();
    const chunk: StreamContentChunk = {
      type: 'content',
      delta: 'Hello',
      sequence: 0,
    };

    const result = accumulateChunk(acc, chunk);

    expect(acc.content).toBe('');
    expect(result.content).toBe('Hello');
  });
});

// ============================================================================
// accumulatorToMessage Tests
// ============================================================================

describe('accumulatorToMessage', () => {
  it('should convert accumulator to message', () => {
    const acc = createStreamAccumulator();
    acc.content = 'Hello, World!';

    const message = accumulatorToMessage(acc);

    expect(message.role).toBe('assistant');
    expect(message.content).toBe('Hello, World!');
  });

  it('should handle empty content', () => {
    const acc = createStreamAccumulator();

    const message = accumulatorToMessage(acc);

    expect(message.role).toBe('assistant');
    expect(message.content).toBe('');
  });
});

// ============================================================================
// accumulatorToResponse Tests
// ============================================================================

describe('accumulatorToResponse', () => {
  it('should convert accumulator to complete response', () => {
    const acc = createStreamAccumulator();
    acc.content = 'Hello!';
    acc.sequence = 5;

    const doneChunk: StreamDoneChunk = {
      type: 'done',
      sequence: 6,
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    };

    const metadata: IRMetadata = {
      model: 'test-model',
      provider: 'test',
    };

    const response = accumulatorToResponse(acc, doneChunk, metadata);

    expect(response.message.content).toBe('Hello!');
    expect(response.message.role).toBe('assistant');
    expect(response.finishReason).toBe('stop');
    expect(response.usage).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    expect(response.metadata.model).toBe('test-model');
    expect(response.metadata.provider).toBe('test');
  });

  it('should merge accumulator metadata with request metadata', () => {
    const acc = createStreamAccumulator();
    acc.content = 'Test';
    acc.metadata = { streamId: 'abc123' };

    const doneChunk: StreamDoneChunk = {
      type: 'done',
      sequence: 1,
      finishReason: 'stop',
    };

    const metadata: IRMetadata = {
      model: 'test-model',
      provider: 'test',
    };

    const response = accumulatorToResponse(acc, doneChunk, metadata);

    expect(response.metadata).toEqual({
      model: 'test-model',
      provider: 'test',
      streamId: 'abc123',
    });
  });
});

// ============================================================================
// transformStream Tests
// ============================================================================

describe('transformStream', () => {
  it('should transform chunks', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'hello', sequence: 0 },
      { type: 'content', delta: 'world', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const transformed = transformStream(stream, (chunk) => {
      if (chunk.type === 'content') {
        return { ...chunk, delta: chunk.delta.toUpperCase() };
      }
      return chunk;
    });

    const result = await collectStream(transformed);

    expect((result[0] as StreamContentChunk).delta).toBe('HELLO');
    expect((result[1] as StreamContentChunk).delta).toBe('WORLD');
  });

  it('should filter out null results', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'keep', sequence: 0 },
      { type: 'content', delta: 'remove', sequence: 1 },
      { type: 'content', delta: 'keep', sequence: 2 },
    ];

    const stream = createMockStream(chunks);
    const transformed = transformStream(stream, (chunk) => {
      if (chunk.type === 'content' && chunk.delta === 'remove') {
        return null;
      }
      return chunk;
    });

    const result = await collectStream(transformed);

    expect(result.length).toBe(2);
    expect((result[0] as StreamContentChunk).delta).toBe('keep');
    expect((result[1] as StreamContentChunk).delta).toBe('keep');
  });
});

// ============================================================================
// filterStream Tests
// ============================================================================

describe('filterStream', () => {
  it('should filter chunks by predicate', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'start', sequence: 1, model: 'test' },
      { type: 'content', delta: 'World', sequence: 2 },
    ];

    const stream = createMockStream(chunks);
    const filtered = filterStream(stream, (chunk) => chunk.type === 'content');

    const result = await collectStream(filtered);

    expect(result.length).toBe(2);
    expect(result[0].type).toBe('content');
    expect(result[1].type).toBe('content');
  });

  it('should pass through all chunks when predicate always returns true', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'done', sequence: 1, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);
    const filtered = filterStream(stream, () => true);

    const result = await collectStream(filtered);

    expect(result.length).toBe(2);
  });

  it('should return empty stream when predicate always returns false', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const filtered = filterStream(stream, () => false);

    const result = await collectStream(filtered);

    expect(result.length).toBe(0);
  });
});

// ============================================================================
// mapStream Tests
// ============================================================================

describe('mapStream', () => {
  it('should map chunks to different type', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const mapped = mapStream(stream, (chunk) => chunk.sequence);

    const result = await collect(mapped);

    expect(result).toEqual([0, 1]);
  });

  it('should extract specific properties', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const mapped = mapStream(stream, (chunk) => (chunk.type === 'content' ? chunk.delta : ''));

    const result = await collect(mapped);

    expect(result).toEqual(['Hello', 'World']);
  });
});

// ============================================================================
// tapStream Tests
// ============================================================================

describe('tapStream', () => {
  it('should call callback for each chunk without modifying stream', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
    ];

    const tappedChunks: IRStreamChunk[] = [];
    const stream = createMockStream(chunks);
    const tapped = tapStream(stream, (chunk) => {
      tappedChunks.push(chunk);
    });

    const result = await collectStream(tapped);

    expect(result).toEqual(chunks);
    expect(tappedChunks).toEqual(chunks);
  });

  it('should handle async callbacks', async () => {
    const chunks: IRStreamChunk[] = [{ type: 'content', delta: 'Hello', sequence: 0 }];

    let callbackExecuted = false;
    const stream = createMockStream(chunks);
    const tapped = tapStream(stream, async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      callbackExecuted = true;
    });

    await collectStream(tapped);

    expect(callbackExecuted).toBe(true);
  });
});

// ============================================================================
// collectStream Tests
// ============================================================================

describe('collectStream', () => {
  it('should collect all chunks into array', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'start', sequence: 0, model: 'test' },
      { type: 'content', delta: 'Hello', sequence: 1 },
      { type: 'done', sequence: 2, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);
    const result = await collectStream(stream);

    expect(result).toEqual(chunks);
  });

  it('should handle empty streams', async () => {
    const stream = createMockStream([]);
    const result = await collectStream(stream);

    expect(result).toEqual([]);
  });
});

// ============================================================================
// streamToResponse Tests
// ============================================================================

describe('streamToResponse', () => {
  it('should convert stream to complete response', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: ' World', sequence: 1 },
      {
        type: 'done',
        sequence: 2,
        finishReason: 'stop',
        usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
      },
    ];

    const metadata: IRMetadata = { model: 'test', provider: 'test' };
    const stream = createMockStream(chunks);
    const response = await streamToResponse(stream, metadata);

    expect(response.message.content).toBe('Hello World');
    expect(response.finishReason).toBe('stop');
    expect(response.usage).toEqual({ promptTokens: 5, completionTokens: 2, totalTokens: 7 });
  });

  it('should create default done chunk if missing', async () => {
    const chunks: IRStreamChunk[] = [{ type: 'content', delta: 'Hello', sequence: 0 }];

    const metadata: IRMetadata = { model: 'test', provider: 'test' };
    const stream = createMockStream(chunks);
    const response = await streamToResponse(stream, metadata);

    expect(response.message.content).toBe('Hello');
    expect(response.finishReason).toBe('stop');
  });
});

// ============================================================================
// streamToText Tests
// ============================================================================

describe('streamToText', () => {
  it('should extract text from content chunks', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: ' World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const text = await streamToText(stream);

    expect(text).toBe('Hello World');
  });

  it('should ignore non-content chunks', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'start', sequence: 0, model: 'test' },
      { type: 'content', delta: 'Hello', sequence: 1 },
      { type: 'done', sequence: 2, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);
    const text = await streamToText(stream);

    expect(text).toBe('Hello');
  });

  it('should return empty string for empty stream', async () => {
    const stream = createMockStream([]);
    const text = await streamToText(stream);

    expect(text).toBe('');
  });
});

// ============================================================================
// catchStreamErrors Tests
// ============================================================================

describe('catchStreamErrors', () => {
  it('should pass through chunks when no error occurs', async () => {
    const chunks: IRStreamChunk[] = [{ type: 'content', delta: 'Hello', sequence: 0 }];

    const stream = createMockStream(chunks);
    const wrapped = catchStreamErrors(stream, () => null);

    const result = await collectStream(wrapped);

    expect(result).toEqual(chunks);
  });

  it('should catch errors and yield error chunk', async () => {
    async function* errorStream(): IRChatStream {
      yield { type: 'content', delta: 'Hello', sequence: 0 };
      throw new Error('Stream error');
    }

    const onError = (error: Error): IRStreamChunk => ({
      type: 'error',
      sequence: 1,
      error: { code: 'STREAM_ERROR', message: error.message },
    });

    const wrapped = catchStreamErrors(errorStream(), onError);
    const result = await collectStream(wrapped);

    expect(result.length).toBe(2);
    expect(result[0].type).toBe('content');
    expect(result[1].type).toBe('error');
    expect((result[1] as StreamErrorChunk).error.message).toBe('Stream error');
  });

  it('should not yield anything when onError returns null', async () => {
    async function* errorStream(): IRChatStream {
      throw new Error('Silent error');
    }

    const wrapped = catchStreamErrors(errorStream(), () => null);
    const result = await collectStream(wrapped);

    expect(result.length).toBe(0);
  });
});

// ============================================================================
// streamWithTimeout Tests
// ============================================================================

describe('streamWithTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should pass through chunks when no timeout', async () => {
    const chunks: IRStreamChunk[] = [{ type: 'content', delta: 'Hello', sequence: 0 }];

    const stream = createMockStream(chunks);
    const timeoutStream = streamWithTimeout(stream, 1000, () => ({
      type: 'error',
      sequence: 999,
      error: { code: 'TIMEOUT', message: 'Timeout' },
    }));

    const collectPromise = collectStream(timeoutStream);
    await vi.advanceTimersByTimeAsync(0);
    const result = await collectPromise;

    expect(result).toEqual(chunks);
  });

  it('should yield timeout chunk when stream times out', async () => {
    async function* slowStream(): IRChatStream {
      yield { type: 'content', delta: 'Hello', sequence: 0 };
      await new Promise((resolve) => setTimeout(resolve, 5000)); // Takes 5 seconds
      yield { type: 'content', delta: 'World', sequence: 1 };
    }

    const timeoutStream = streamWithTimeout(slowStream(), 100, () => ({
      type: 'error',
      sequence: 999,
      error: { code: 'TIMEOUT', message: 'Stream timeout' },
    }));

    const collectPromise = collectStream(timeoutStream);

    // Advance past the timeout
    await vi.advanceTimersByTimeAsync(150);

    const result = await collectPromise;

    expect(result.length).toBe(2);
    expect(result[0].type).toBe('content');
    expect(result[1].type).toBe('error');
    expect((result[1] as StreamErrorChunk).error.code).toBe('TIMEOUT');
  });

  /** A source that sends `chunks` and then waits until `fail` is called; `stopped` says whether it ended. */
  function silentSource(chunks: number) {
    const source = { stopped: false, fail: (_error: Error) => {}, stream: undefined as never };
    const wait = new Promise<never>((_, reject) => (source.fail = reject));
    async function* generate(): IRChatStream {
      try {
        for (let sequence = 0; sequence < chunks; sequence++) {
          yield { type: 'content', delta: 'Hi', sequence };
        }
        await wait;
      } finally {
        source.stopped = true;
      }
    }
    return Object.assign(source, { stream: generate() });
  }
  const timedOut = (): IRStreamChunk => ({
    type: 'error',
    sequence: 999,
    error: { code: 'TIMEOUT', message: 'Timeout' },
  });

  it('stops the source at the timeout, without waiting for it (#357)', async () => {
    const source = silentSource(1);
    const returned = vi.spyOn(source.stream, 'return');
    const collected = collectStream(streamWithTimeout(source.stream, 100, timedOut));
    await vi.advanceTimersByTimeAsync(100);
    expect(await collected).toHaveLength(2);
    expect(returned).toHaveBeenCalledOnce();
  });

  it('lets onTimeout abort the request of the source (#357)', async () => {
    const source = silentSource(1);
    const collected = collectStream(
      streamWithTimeout(source.stream, 100, () => {
        source.fail(new Error('aborted'));
        return timedOut();
      })
    );
    await vi.advanceTimersByTimeAsync(100);
    expect((await collected).at(-1)).toEqual(timedOut());
    expect(source.stopped).toBe(true);
  });

  it('stops the source when the consumer stops, and leaves no timer (#357)', async () => {
    const source = silentSource(2);
    for await (const _ of streamWithTimeout(source.stream, 100, timedOut)) break;
    expect(source.stopped).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes on an error of the source, whatever its text, and leaves no timer (#357)', async () => {
    const source = silentSource(0);
    const collected = collectStream(streamWithTimeout(source.stream, 100, timedOut));
    source.fail(new Error('Stream timeout'));
    await expect(collected).rejects.toThrow('Stream timeout');
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ============================================================================
// Type Guard Tests
// ============================================================================

describe('isContentChunk', () => {
  it('should return true for content chunks', () => {
    const chunk: IRStreamChunk = { type: 'content', delta: 'Hello', sequence: 0 };
    expect(isContentChunk(chunk)).toBe(true);
  });

  it('should return false for non-content chunks', () => {
    const startChunk: IRStreamChunk = { type: 'start', sequence: 0, model: 'test' };
    const doneChunk: IRStreamChunk = { type: 'done', sequence: 1, finishReason: 'stop' };

    expect(isContentChunk(startChunk)).toBe(false);
    expect(isContentChunk(doneChunk)).toBe(false);
  });
});

describe('isDoneChunk', () => {
  it('should return true for done chunks', () => {
    const chunk: IRStreamChunk = { type: 'done', sequence: 0, finishReason: 'stop' };
    expect(isDoneChunk(chunk)).toBe(true);
  });

  it('should return false for non-done chunks', () => {
    const contentChunk: IRStreamChunk = { type: 'content', delta: 'Hello', sequence: 0 };
    expect(isDoneChunk(contentChunk)).toBe(false);
  });
});

describe('isErrorChunk', () => {
  it('should return true for error chunks', () => {
    const chunk: IRStreamChunk = {
      type: 'error',
      sequence: 0,
      error: { code: 'ERROR', message: 'Error' },
    };
    expect(isErrorChunk(chunk)).toBe(true);
  });

  it('should return false for non-error chunks', () => {
    const contentChunk: IRStreamChunk = { type: 'content', delta: 'Hello', sequence: 0 };
    expect(isErrorChunk(contentChunk)).toBe(false);
  });
});

// ============================================================================
// getContentDeltas Tests
// ============================================================================

describe('getContentDeltas', () => {
  it('should extract just the delta strings', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'start', sequence: 0, model: 'test' },
      { type: 'content', delta: 'Hello', sequence: 1 },
      { type: 'content', delta: ' World', sequence: 2 },
      { type: 'done', sequence: 3, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);
    const deltas = getContentDeltas(stream);
    const result = await collect(deltas);

    expect(result).toEqual(['Hello', ' World']);
  });
});

// ============================================================================
// validateChunkSequence Tests
// ============================================================================

describe('validateChunkSequence', () => {
  it('should return valid for sequential chunks', () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
      { type: 'done', sequence: 2, finishReason: 'stop' },
    ];

    const result = validateChunkSequence(chunks);

    expect(result.valid).toBe(true);
    expect(result.gaps).toEqual([]);
    expect(result.duplicates).toEqual([]);
    expect(result.outOfOrder).toBe(false);
    expect(result.expectedNext).toBe(3);
  });

  it('should detect gaps in sequence', () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 3 }, // Gap: 1, 2 missing
    ];

    const result = validateChunkSequence(chunks);

    expect(result.valid).toBe(false);
    expect(result.gaps).toEqual([1, 2]);
  });

  it('should detect duplicate sequences', () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 0 }, // Duplicate
    ];

    const result = validateChunkSequence(chunks);

    expect(result.valid).toBe(false);
    expect(result.duplicates).toEqual([0]);
  });

  it('should detect out-of-order chunks', () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 1 },
      { type: 'content', delta: 'World', sequence: 0 }, // Out of order
    ];

    const result = validateChunkSequence(chunks);

    expect(result.valid).toBe(false);
    expect(result.outOfOrder).toBe(true);
  });

  it('should handle chunks without sequence numbers', () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello' } as IRStreamChunk,
      { type: 'content', delta: 'World' } as IRStreamChunk,
    ];

    const result = validateChunkSequence(chunks);

    // No sequence numbers = valid but expectedNext is 0
    expect(result.gaps).toEqual([]);
    expect(result.duplicates).toEqual([]);
    expect(result.expectedNext).toBe(0);
  });
});

// ============================================================================
// validateStream Tests
// ============================================================================

describe('validateStream', () => {
  it('should pass through valid streams', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const validated = validateStream(stream);
    const result = await collectStream(validated);

    expect(result).toEqual(chunks);
  });

  it('should throw on duplicate sequences when rejectDuplicates is true', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 0 }, // Duplicate
    ];

    const stream = createMockStream(chunks);
    const validated = validateStream(stream, { rejectDuplicates: true });

    await expect(collectStream(validated)).rejects.toThrow('Duplicate sequence number: 0');
  });

  it('should throw on sequence gaps when strictSequence is true', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 5 }, // Gap of 5
    ];

    const stream = createMockStream(chunks);
    const validated = validateStream(stream, { strictSequence: true, maxGap: 0 });

    await expect(collectStream(validated)).rejects.toThrow('Sequence gap detected');
  });

  it('should allow gaps up to maxGap', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 2 }, // Gap of 2
    ];

    const stream = createMockStream(chunks);
    const validated = validateStream(stream, { strictSequence: true, maxGap: 3 });
    const result = await collectStream(validated);

    expect(result.length).toBe(2);
  });

  it('should call onWarning instead of throwing when strict is false', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 0 }, // Duplicate
    ];

    const warnings: string[] = [];
    const stream = createMockStream(chunks);
    const validated = validateStream(stream, {
      rejectDuplicates: false,
      strictSequence: false, // Also disable strict sequence (prevents out-of-order error)
      onWarning: (msg) => warnings.push(msg),
    });

    await collectStream(validated);

    // Should get warnings for both duplicate and out-of-order
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.some((w) => w.includes('Duplicate sequence number'))).toBe(true);
  });

  it('should pass through chunks without sequence numbers', async () => {
    const chunks: IRStreamChunk[] = [{ type: 'content', delta: 'Hello' } as IRStreamChunk];

    const stream = createMockStream(chunks);
    const validated = validateStream(stream);
    const result = await collectStream(validated);

    expect(result).toEqual(chunks);
  });
});

// ============================================================================
// assembleStreamChunks Tests
// ============================================================================

describe('assembleStreamChunks', () => {
  it('should assemble content into complete text', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: ' World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    const text = await assembleStreamChunks(stream);

    expect(text).toBe('Hello World');
  });
});

// ============================================================================
// createStreamError Tests
// ============================================================================

describe('createStreamError', () => {
  it('should create a properly formatted error chunk', () => {
    const errorChunk = createStreamError('RATE_LIMIT', 'Rate limit exceeded', 5);

    expect(errorChunk.type).toBe('error');
    expect(errorChunk.sequence).toBe(5);
    expect(errorChunk.error.code).toBe('RATE_LIMIT');
    expect(errorChunk.error.message).toBe('Rate limit exceeded');
    expect(errorChunk.error.details).toBeUndefined();
  });

  it('should include optional details', () => {
    const errorChunk = createStreamError('RATE_LIMIT', 'Rate limit exceeded', 5, {
      retryAfter: 60,
      limit: 100,
    });

    expect(errorChunk.error.details).toEqual({
      retryAfter: 60,
      limit: 100,
    });
  });
});

// ============================================================================
// rateLimitStream Tests
// ============================================================================

describe('rateLimitStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should add delay between chunks', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: 'World', sequence: 1 },
    ];

    const stream = createMockStream(chunks);
    // 10 chunks per second = 100ms delay
    const rateLimited = rateLimitStream(stream, 10);

    const results: IRStreamChunk[] = [];
    const collectPromise = (async () => {
      for await (const chunk of rateLimited) {
        results.push(chunk);
      }
    })();

    // First chunk should come immediately
    await vi.advanceTimersByTimeAsync(0);
    expect(results.length).toBe(1);

    // Second chunk after 100ms
    await vi.advanceTimersByTimeAsync(100);
    expect(results.length).toBe(2);

    await collectPromise;
  });
});

// ============================================================================
// Integration Tests
// ============================================================================

describe('Streaming Integration', () => {
  it('should chain multiple stream operations', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'start', sequence: 0, model: 'test' },
      { type: 'content', delta: 'hello', sequence: 1 },
      { type: 'content', delta: 'world', sequence: 2 },
      { type: 'done', sequence: 3, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);

    // Filter to content only, then transform to uppercase
    const filtered = filterStream(stream, (c) => c.type === 'content');
    const transformed = transformStream(filtered, (c) => {
      if (c.type === 'content') {
        return { ...c, delta: c.delta.toUpperCase() };
      }
      return c;
    });

    const result = await collectStream(transformed);

    expect(result.length).toBe(2);
    expect((result[0] as StreamContentChunk).delta).toBe('HELLO');
    expect((result[1] as StreamContentChunk).delta).toBe('WORLD');
  });

  it('should accumulate, transform, and collect', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'Hello', sequence: 0 },
      { type: 'content', delta: ' ', sequence: 1 },
      { type: 'content', delta: 'World', sequence: 2 },
      { type: 'done', sequence: 3, finishReason: 'stop' },
    ];

    const metadata: IRMetadata = { model: 'test', provider: 'test' };
    const stream = createMockStream(chunks);
    const response = await streamToResponse(stream, metadata);

    expect(response.message.content).toBe('Hello World');
    expect(response.finishReason).toBe('stop');
  });
});

// ============================================================================
// splitStream Tests
// ============================================================================

describe('splitStream', () => {
  it('should deliver all chunks to a split that starts consuming late', async () => {
    // Regression test: splitStream() previously defaulted each consumer's
    // resolver to a truthy no-op (`() => {}`), so the eager producer would
    // immediately shift-and-discard chunks into that no-op before any real
    // consumer had started iterating. A consumer that begins consuming only
    // after another split has already been fully drained would see its
    // chunks silently dropped.
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'a', sequence: 0 },
      { type: 'content', delta: 'b', sequence: 1 },
      { type: 'content', delta: 'c', sequence: 2 },
      { type: 'done', sequence: 3, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);
    const [first, second] = splitStream(stream, 2);

    // Fully drain the first split before touching the second at all.
    const firstResult = await collect(first);
    expect(firstResult).toEqual(chunks);

    // The second split must still yield every chunk, not a truncated/empty
    // result -- chunks must have been queued for it, not discarded.
    const secondResult = await collect(second);
    expect(secondResult).toEqual(chunks);
  });

  it('should buffer chunks emitted before a second split ever subscribed', async () => {
    // Pins the documented semantics (#37): a split that starts iterating late
    // receives buffered history, back to the stream's first chunk. It is not a
    // live subscription, and subscribing late is not an error.
    //
    // Emission is driven one chunk at a time by the test, and each `next()`
    // that resolves is proof the producer already pulled and distributed that
    // chunk -- so "two chunks were emitted before the second split subscribed"
    // is established by happens-before, not by a delay.
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'a', sequence: 0 },
      { type: 'content', delta: 'b', sequence: 1 },
      { type: 'content', delta: 'c', sequence: 2 },
      { type: 'done', sequence: 3, finishReason: 'stop' },
    ];

    const gates = chunks.map(() => {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { promise, release };
    });

    async function* gatedSource(): IRChatStream {
      for (let i = 0; i < chunks.length; i++) {
        await gates[i]!.promise;
        yield chunks[i]!;
      }
    }

    const [first, second] = splitStream(gatedSource(), 2);

    // Push exactly two chunks through, reading them from the FIRST split only.
    gates[0]!.release();
    expect((await first!.next()).value).toEqual(chunks[0]);
    gates[1]!.release();
    expect((await first!.next()).value).toEqual(chunks[1]);

    // Only now does the second split begin iterating. Chunks 0 and 1 were
    // emitted and distributed before this point.
    const secondReceived: IRStreamChunk[] = [];
    const secondDrain = (async () => {
      for await (const chunk of second!) {
        secondReceived.push(chunk);
      }
    })();

    gates[2]!.release();
    gates[3]!.release();

    const firstReceived: IRStreamChunk[] = [chunks[0]!, chunks[1]!];
    for await (const chunk of first!) {
      firstReceived.push(chunk);
    }
    await secondDrain;

    expect(firstReceived).toEqual(chunks);
    // The whole stream, including the prefix it was not around for.
    expect(secondReceived).toEqual(chunks);
  });

  it('should deliver all chunks when both splits consume concurrently', async () => {
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'x', sequence: 0 },
      { type: 'content', delta: 'y', sequence: 1 },
      { type: 'done', sequence: 2, finishReason: 'stop' },
    ];

    const stream = createMockStream(chunks);
    const [first, second] = splitStream(stream, 2);

    const [firstResult, secondResult] = await Promise.all([collect(first), collect(second)]);

    expect(firstResult).toEqual(chunks);
    expect(secondResult).toEqual(chunks);
  });

  // ==========================================================================
  // #101 -- source errors must reach consumers, and must not escape unhandled
  // ==========================================================================

  it('should rethrow a source error into every split rather than ending cleanly', async () => {
    // Regression test (#101): the producer IIFE was `try`/`finally` with no
    // `catch`, so a source error ran the `finally`, set `streamDone` and
    // resolved every parked consumer with `{ done: true }`. A truncated stream
    // was therefore indistinguishable from a complete one -- the caller
    // committed a partial response as if it were whole.
    //
    // `teeStream` already captures the error and rethrows it into each
    // consumer; `splitStream` must agree.
    const boom = new Error('upstream exploded');

    async function* failingSource(): IRChatStream {
      yield { type: 'content', delta: 'a', sequence: 0 };
      yield { type: 'content', delta: 'b', sequence: 1 };
      throw boom;
    }

    const [first, second] = splitStream(failingSource(), 2);

    // Both splits must surface the failure. `collect` iterates to completion,
    // so a clean end of stream would resolve instead of reject.
    await expect(collect(first!)).rejects.toThrow('upstream exploded');
    await expect(collect(second!)).rejects.toThrow('upstream exploded');
  });

  it('should deliver the chunks that did arrive before rethrowing the source error', async () => {
    // Truncation is signalled, but the prefix that genuinely arrived is not
    // discarded: a split yields what it got, then throws.
    async function* failingSource(): IRChatStream {
      yield { type: 'content', delta: 'a', sequence: 0 };
      yield { type: 'content', delta: 'b', sequence: 1 };
      throw new Error('upstream exploded');
    }

    const [first] = splitStream(failingSource(), 2);

    const received: IRStreamChunk[] = [];
    let thrown: unknown;
    try {
      for await (const chunk of first!) {
        received.push(chunk);
      }
    } catch (error) {
      thrown = error;
    }

    expect(received).toEqual([
      { type: 'content', delta: 'a', sequence: 0 },
      { type: 'content', delta: 'b', sequence: 1 },
    ]);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('upstream exploded');
  });

  it('should not leave the source error as an unhandled rejection', async () => {
    // Regression test (#101), second failure mode -- distinct from the
    // truncation above and not covered by it. The producer is invoked as
    // `void (async () => { ... })()`, so with no `catch` the rejection has no
    // handler at all. Under Node's default `--unhandled-rejections=throw` that
    // terminates the process, and it happens whether or not anyone is
    // consuming.
    //
    // Nothing iterates either split here, so the *only* thing that could
    // report the error is an unhandled rejection.
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      seen.push(reason);
    };

    // Vitest installs its own listener; adding ours does not remove it, and
    // `process.on` fires every registered listener.
    process.on('unhandledRejection', onUnhandled);
    try {
      async function* failingSource(): IRChatStream {
        yield { type: 'content', delta: 'a', sequence: 0 };
        throw new Error('unobserved upstream failure');
      }

      // Deliberately abandon both splits.
      splitStream(failingSource(), 2);

      // Node emits `unhandledRejection` once the microtask queue has drained
      // and the rejection is still unhandled. Two macrotask turns is well past
      // that point.
      await new Promise((resolve) => setTimeout(resolve, 20));
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    expect(seen).toEqual([]);
  });

  // ==========================================================================
  // #102 -- an abandoned split must deregister
  // ==========================================================================

  it('should stop draining the source once every split has been abandoned', async () => {
    // Regression test (#102): `activeConsumers` was a `const`, so it never
    // counted and there was no deregistration path at all. The producer drained
    // the entire source and pushed every chunk into the queue of a split nobody
    // would ever read again, growing without bound.
    //
    // With a real reference count, a split that breaks out of its `for await`
    // finalises its generator and deregisters; once none are left the producer
    // stops pulling. `pulled` is the externally observable proof.
    let pulled = 0;

    async function* countingSource(): IRChatStream {
      for (let i = 0; i < 10_000; i++) {
        pulled++;
        yield { type: 'content', delta: String(i), sequence: i };
        // Yield to the event loop so the test can observe a partial drain
        // rather than the whole source being consumed in one synchronous burst.
        await Promise.resolve();
      }
    }

    const [first, second] = splitStream(countingSource(), 2);

    // Both splits take exactly one chunk and walk away.
    for await (const _chunk of first!) {
      break;
    }
    for await (const _chunk of second!) {
      break;
    }

    // Let the producer run for a while with nobody listening.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterAbandon = pulled;
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The producer must have stopped. Without the fix it races to 10,000.
    expect(pulled).toBe(afterAbandon);
    expect(pulled).toBeLessThan(10_000);
  });

  it('should keep serving a live split after its sibling is abandoned', async () => {
    // Deregistering an abandoned split must not disturb the ones still reading.
    const chunks: IRStreamChunk[] = [
      { type: 'content', delta: 'a', sequence: 0 },
      { type: 'content', delta: 'b', sequence: 1 },
      { type: 'content', delta: 'c', sequence: 2 },
      { type: 'done', sequence: 3, finishReason: 'stop' },
    ];

    const [first, second] = splitStream(createMockStream(chunks), 2);

    // Abandon the first split after a single chunk.
    for await (const _chunk of first!) {
      break;
    }

    // The second split still receives the whole stream, prefix included.
    expect(await collect(second!)).toEqual(chunks);
  });
});
