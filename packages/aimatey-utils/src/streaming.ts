/**
 * General Stream Utilities
 *
 * This module provides general-purpose stream transformation utilities.
 * Use these for mapping, filtering, collecting, and error handling in streams.
 *
 * For delta/accumulated mode conversion, see ./streaming-modes.ts
 *
 * @example Accumulating stream content
 * ```typescript
 * import { createStreamAccumulator, accumulateChunk } from '@johnhenry/aimatey-utils';
 *
 * const accumulator = createStreamAccumulator();
 * for await (const chunk of stream) {
 *   const updated = accumulateChunk(accumulator, chunk);
 *   console.log('Accumulated so far:', updated.content);
 * }
 * ```
 *
 * @module streaming
 */

import type {
  IRChatStream,
  IRStreamChunk,
  StreamContentChunk,
  StreamDoneChunk,
  StreamErrorChunk,
  IRMessage,
  MessageContent,
  TextContent,
  IRChatResponse,
  IRMetadata,
  IRUsage,
  FinishReason,
} from '@johnhenry/aimatey-types';

// ============================================================================
// Stream Accumulation
// ============================================================================

/**
 * A tool call being assembled from streamed deltas.
 */
export interface AccumulatedToolCall {
  id: string;
  name: string;
  /** Concatenated raw JSON argument fragments. */
  args: string;
  /** Zero-based position of the tool call within the message. */
  index: number;
}

/**
 * Accumulated stream state.
 */
export interface StreamAccumulator {
  content: string;
  role: 'assistant';
  sequence: number;
  metadata?: Partial<IRMetadata>;
  /** Tool calls assembled from tool_use chunks, keyed by tool-call id. */
  toolCalls?: Map<string, AccumulatedToolCall>;
}

/**
 * Create a new stream accumulator.
 *
 * @returns Empty accumulator
 */
export function createStreamAccumulator(): StreamAccumulator {
  return {
    content: '',
    role: 'assistant',
    sequence: 0,
  };
}

/**
 * Accumulate a stream chunk.
 *
 * @param accumulator Current accumulator state
 * @param chunk Stream chunk to accumulate
 * @returns Updated accumulator
 */
export function accumulateChunk(
  accumulator: StreamAccumulator,
  chunk: IRStreamChunk
): StreamAccumulator {
  const updated = { ...accumulator, sequence: chunk.sequence };

  switch (chunk.type) {
    case 'content':
      updated.content += chunk.delta;
      break;

    case 'tool_use': {
      const toolCalls = new Map(updated.toolCalls);
      const existing = toolCalls.get(chunk.id);
      if (existing) {
        toolCalls.set(chunk.id, {
          ...existing,
          args: existing.args + (chunk.inputDelta ?? ''),
        });
      } else {
        toolCalls.set(chunk.id, {
          id: chunk.id,
          name: chunk.name,
          args: chunk.inputDelta ?? '',
          index: chunk.index ?? toolCalls.size,
        });
      }
      updated.toolCalls = toolCalls;
      break;
    }

    case 'metadata':
      updated.metadata = {
        ...updated.metadata,
        ...chunk.metadata,
      };
      break;

    default:
      // Other chunk types don't affect accumulation
      break;
  }

  return updated;
}

/**
 * Convert accumulated state to IR message.
 *
 * Returns plain string content when no tool calls were streamed (backward
 * compatible); otherwise structured content blocks: optional leading text
 * followed by one tool_use block per call in index order. A call whose
 * arguments are not a JSON object is left out: it was cut short, and a tool must
 * not run with input that the model did not send.
 *
 * @param accumulator Stream accumulator
 * @returns IR message
 */
export function accumulatorToMessage(accumulator: StreamAccumulator): IRMessage {
  const { role, content: text } = accumulator;
  const calls = [...(accumulator.toolCalls?.values() ?? [])]
    .sort((a, b) => a.index - b.index)
    .flatMap(({ id, name, args }) => {
      const input = parseToolArguments(args);
      return input ? [{ type: 'tool_use' as const, id, name, input }] : [];
    });
  return {
    role,
    content:
      calls.length > 0 ? [...(text ? [{ type: 'text' as const, text }] : []), ...calls] : text,
  };
}

/**
 * The input of a tool call from its arguments: JSON text, or an object, which some
 * servers send instead. No arguments (nothing, blank text or `null`) are `{}`, for a
 * tool that takes none. `undefined` means that they are not a JSON object, so the
 * call must not run: they were cut short, or the model wrote them wrongly.
 */
export function parseToolArguments(
  args: string | object | null | undefined
): Record<string, unknown> | undefined {
  if (typeof args === 'string' && !args.trim()) {
    return {};
  }
  try {
    const parsed: unknown = typeof args === 'string' ? JSON.parse(args) : (args ?? null);
    if (parsed === null) {
      return {};
    }
    return typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Convert accumulated state and done chunk to IR response.
 *
 * @param accumulator Stream accumulator
 * @param doneChunk Done chunk with finish reason and usage
 * @param requestMetadata Original request metadata
 * @returns IR chat response
 */
export function accumulatorToResponse(
  accumulator: StreamAccumulator,
  doneChunk: StreamDoneChunk,
  requestMetadata: IRMetadata
): IRChatResponse {
  return {
    message: accumulatorToMessage(accumulator),
    finishReason: doneChunk.finishReason,
    usage: doneChunk.usage,
    metadata: {
      ...requestMetadata,
      ...accumulator.metadata,
    },
  };
}

// ============================================================================
// Stream Transformation
// ============================================================================

/**
 * Transform stream chunks.
 *
 * @param stream Original stream
 * @param transformer Transform function
 * @returns Transformed stream
 */
export async function* transformStream(
  stream: IRChatStream,
  transformer: (chunk: IRStreamChunk) => IRStreamChunk | null
): IRChatStream {
  for await (const chunk of stream) {
    const transformed = transformer(chunk);
    if (transformed !== null) {
      yield transformed;
    }
  }
}

/**
 * Change the text of a stream, chunk by chunk. `accumulated` and the message of
 * the `done` chunk follow, so the text in them is the changed one too. Citations
 * are left out, because they quote the old text.
 *
 * @param stream Original stream
 * @param transform Gets the text of a chunk and returns the new one
 * @returns Stream with the new text
 * @throws {TypeError} When the function returns something else than a string
 */
export async function* transformStreamText(
  stream: IRChatStream,
  transform: (text: string) => string
): IRChatStream {
  let text: string | undefined;
  for await (const chunk of stream) {
    if (chunk.type === 'content') {
      const delta = newText(transform, chunk.delta);
      text = (text ?? '') + delta;
      yield { ...chunk, delta, ...(chunk.accumulated !== undefined && { accumulated: text }) };
    } else if (chunk.type === 'done' && chunk.message) {
      const content = replaceText(chunk.message.content, (old) => text ?? newText(transform, old));
      yield { ...chunk, message: { ...chunk.message, content } };
    } else if (!isCitation(chunk)) {
      yield chunk;
    }
  }
}

/**
 * Change the text of a whole answer. The function gets all text of the message at once.
 * `raw`, the answer of the provider, and citations are left out, because they have the old
 * text in them.
 *
 * @param response Original response
 * @param transform Gets the text and returns the new one
 * @returns Response with the new text
 * @throws {TypeError} When the function returns something else than a string
 */
export function transformResponseText(
  { raw: _raw, ...response }: IRChatResponse,
  transform: (text: string) => string
): IRChatResponse {
  const content = replaceText(response.message.content, (old) => newText(transform, old));
  return { ...response, message: { ...response.message, content } };
}

/** The result of the function, which JavaScript does not check. The error must not have the text. */
function newText(transform: (text: string) => string, old: string): string {
  const text: unknown = transform(old);
  if (typeof text === 'string') {
    return text;
  }
  const isPromise = typeof (text as PromiseLike<unknown> | undefined)?.then === 'function';
  if (isPromise) {
    // Nobody waits for it, and its failure must not end the process.
    void Promise.resolve(text).catch(() => {});
  }
  const got = isPromise ? 'a promise' : text === null ? 'null' : typeof text;
  throw new TypeError(
    `The function that changes the text must return a string, but returned ${got}`
  );
}

/** Whether the chunk only brings a citation of the Anthropic API. */
function isCitation(chunk: IRStreamChunk): boolean {
  const { event } = ((chunk.type === 'metadata' && chunk.providerMetadata?.anthropic) || {}) as {
    event?: { delta?: { type?: string } };
  };
  return event?.delta?.type === 'citations_delta';
}

/** The block without its citations: they belong to the old text, and quote it. */
function withoutCitations({ providerMetadata, ...block }: TextContent): TextContent {
  const { anthropic, ...others } = providerMetadata ?? {};
  const { citations: _citations, ...kept } = (anthropic ?? {}) as { citations?: unknown };
  const metadata = { ...others, ...(Object.keys(kept).length > 0 && { anthropic: kept }) };
  return { ...block, ...(Object.keys(metadata).length > 0 && { providerMetadata: metadata }) };
}

/**
 * Replace all text of a message; the new text takes the place of the first text block.
 * Citations are left out.
 */
function replaceText(
  content: IRMessage['content'],
  replace: (text: string) => string
): IRMessage['content'] {
  if (typeof content === 'string') {
    return replace(content);
  }
  const first = content.find((block): block is TextContent => block.type === 'text');
  if (!first) {
    return content;
  }
  const text = replace(content.map((block) => (block.type === 'text' ? block.text : '')).join(''));
  return content.flatMap((block): MessageContent[] =>
    block === first ? [{ ...withoutCitations(first), text }] : block.type === 'text' ? [] : [block]
  );
}

/**
 * Filter stream chunks.
 *
 * @param stream Original stream
 * @param predicate Filter predicate
 * @returns Filtered stream
 */
export async function* filterStream(
  stream: IRChatStream,
  predicate: (chunk: IRStreamChunk) => boolean
): IRChatStream {
  for await (const chunk of stream) {
    if (predicate(chunk)) {
      yield chunk;
    }
  }
}

/**
 * Map stream chunks.
 *
 * @param stream Original stream
 * @param mapper Mapping function
 * @returns Mapped stream
 */
export async function* mapStream<T>(
  stream: IRChatStream,
  mapper: (chunk: IRStreamChunk) => T
): AsyncGenerator<T, void, undefined> {
  for await (const chunk of stream) {
    yield mapper(chunk);
  }
}

/**
 * Tap into stream without modifying it.
 *
 * @param stream Original stream
 * @param callback Function to call for each chunk
 * @returns Same stream
 */
export async function* tapStream(
  stream: IRChatStream,
  callback: (chunk: IRStreamChunk) => void | Promise<void>
): IRChatStream {
  for await (const chunk of stream) {
    await callback(chunk);
    yield chunk;
  }
}

// ============================================================================
// Stream Collection
// ============================================================================

/**
 * Collect all chunks from a stream.
 *
 * @param stream Stream to collect
 * @returns Array of all chunks
 */
export async function collectStream(stream: IRChatStream): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

/**
 * Collect stream into a complete response.
 *
 * @param stream Stream to collect
 * @param requestMetadata Original request metadata
 * @returns Complete IR response
 */
export async function streamToResponse(
  stream: IRChatStream,
  requestMetadata: IRMetadata
): Promise<IRChatResponse> {
  let accumulator = createStreamAccumulator();
  let doneChunk: StreamDoneChunk | undefined;

  for await (const chunk of stream) {
    if (chunk.type === 'done') {
      doneChunk = chunk;
    } else {
      accumulator = accumulateChunk(accumulator, chunk);
    }
  }

  if (!doneChunk) {
    // Stream ended without done chunk - create default
    doneChunk = {
      type: 'done',
      sequence: accumulator.sequence + 1,
      finishReason: 'stop',
    };
  }

  return accumulatorToResponse(accumulator, doneChunk, requestMetadata);
}

/**
 * Collect just the content text from a stream.
 *
 * @param stream Stream to collect
 * @returns Complete text content
 */
export async function streamToText(stream: IRChatStream): Promise<string> {
  let text = '';
  for await (const chunk of stream) {
    if (chunk.type === 'content') {
      text += chunk.delta;
    }
  }
  return text;
}

// ============================================================================
// Stream Splitting/Merging
// ============================================================================

/**
 * Split a stream into multiple consumers.
 *
 * The source is drained eagerly, as fast as it produces, independently of how
 * fast any split is read. Each returned split gets its own queue, and every
 * chunk is appended to all of them.
 *
 * **A split that starts iterating late still receives the whole stream from
 * its first chunk.** Splits are not live subscriptions: chunks produced before
 * a split was ever iterated are buffered for it, not dropped. Draining one
 * split to completion before touching another is therefore well defined, and
 * both see identical sequences:
 *
 * ```ts
 * const [ui, log] = splitStream(source, 2);
 * for await (const chunk of ui) render(chunk); // drains the source
 * for await (const chunk of log) persist(chunk); // still gets every chunk
 * ```
 *
 * This is deliberate, and matches {@link teeStream}. A split exists to fan one
 * stream out to consumers whose start times the caller does not control -- a
 * renderer plus a background writer, say -- and there is no subscribe step to
 * hook, only a first `next()`. Treating a late first `next()` as an error would
 * make the main use case unexpressible; silently dropping the chunks (which is
 * what this function did before #37) is worse still, because the late split
 * ends cleanly having quietly lost its prefix.
 *
 * The cost is memory: unread chunks are retained for every split that has not
 * consumed them, so a split that is never iterated pins the entire stream until
 * the whole array is released. Do not split a long stream "just in case" -- take
 * only the splits that will be read.
 *
 * A split that *stops* reading, however, is released. Finalising a split's
 * generator -- `break`ing out of a `for await`, an early `return`, or an error
 * thrown in the consuming loop -- deregisters it: its queue is dropped and the
 * producer stops enqueuing for it. Once every split has finalised the producer
 * stops pulling from the source altogether, since no split can be read again
 * after its generator has completed (#102).
 *
 * **A source error is delivered to every split, not swallowed.** Each split
 * yields whatever chunks genuinely arrived and then throws the source's error,
 * so a truncated stream is distinguishable from a complete one. This matches
 * {@link teeStream}; before #101 the error ended every split cleanly *and*
 * surfaced as an unhandled rejection.
 *
 * @param stream Original stream
 * @param consumerCount Number of consumers
 * @returns Array of streams, one per consumer
 * @throws The source stream's error, into every split, if the source fails.
 */
export function splitStream(stream: IRChatStream, consumerCount: number): IRChatStream[] {
  const consumers: Array<{
    resolve: ((chunk: IteratorResult<IRStreamChunk>) => void) | null;
    queue: IRStreamChunk[];
    active: boolean;
  }> = Array.from({ length: consumerCount }, () => ({
    // Null, not a no-op function: the producer below treats a non-null
    // resolver as "a consumer is parked waiting for this chunk". A truthy
    // no-op default made it hand chunks to nobody before any real consumer
    // had started iterating, losing them (#37).
    resolve: null,
    queue: [],
    // Cleared when this split's generator finalises. A split that has not
    // started iterating yet is still active -- it is entitled to the whole
    // buffered history (#37) -- so this only ever goes true -> false.
    active: true,
  }));

  let streamDone = false;
  // A real reference count, not the `const` it used to be (#102). Only the
  // producer reads it; a split must not stop because its siblings did.
  let activeConsumers = consumerCount;
  // Captured rather than swallowed, then rethrown into each split (#101).
  let sourceError: Error | null = null;

  // Start consuming the source stream
  void (async () => {
    try {
      for await (const chunk of stream) {
        // Every split has finalised, so nothing can ever read again. Stop
        // pulling and let the source be released (#102).
        if (activeConsumers === 0) {
          break;
        }

        // Distribute to all consumers that are still reading
        for (const consumer of consumers) {
          if (!consumer.active) {
            continue;
          }
          consumer.queue.push(chunk);
          if (consumer.resolve) {
            const resolver = consumer.resolve;
            consumer.resolve = null;
            resolver({ value: consumer.queue.shift()!, done: false });
          }
        }
      }
    } catch (e) {
      // Without this the rejection had no handler at all -- the IIFE is
      // `void`-ed -- and every consumer saw a clean end of stream (#101).
      sourceError = e instanceof Error ? e : new Error(String(e));
    } finally {
      streamDone = true;
      // Wake every parked consumer. Each then drains its queue and, if the
      // source failed, throws.
      for (const consumer of consumers) {
        if (consumer.resolve) {
          consumer.resolve({ value: undefined, done: true });
        }
      }
    }
  })();

  // Create consumer streams
  return consumers.map((consumer) => {
    return (async function* () {
      try {
        // Not `while (activeConsumers > 0)`: that condition was invariant, and
        // a split must keep serving its own buffered chunks regardless of how
        // many siblings are left.
        while (true) {
          if (consumer.queue.length > 0) {
            yield consumer.queue.shift()!;
          } else if (streamDone) {
            if (sourceError) {
              throw sourceError;
            }
            return;
          } else {
            // Wait for next chunk
            await new Promise<void>((resolve) => {
              consumer.resolve = (result) => {
                if (!result.done && result.value) {
                  consumer.queue.push(result.value);
                }
                resolve();
              };
            });
          }
        }
      } finally {
        // Fires on every exit path a generator has -- running to completion,
        // `break`, an early `return`, or a throw in the consuming loop -- which
        // is precisely the deregistration hook #102 said was missing.
        consumer.active = false;
        consumer.resolve = null;
        consumer.queue.length = 0;
        activeConsumers--;
      }
    })();
  });
}

// ============================================================================
// Stream Error Handling
// ============================================================================

/**
 * Wrap stream with error handling.
 *
 * @param stream Original stream
 * @param onError Error handler
 * @returns Wrapped stream
 */
export async function* catchStreamErrors(
  stream: IRChatStream,
  onError: (error: Error) => IRStreamChunk | null
): IRChatStream {
  try {
    for await (const chunk of stream) {
      yield chunk;
    }
  } catch (error) {
    const errorChunk = onError(error as Error);
    if (errorChunk) {
      yield errorChunk;
    }
  }
}

/**
 * Add timeout to stream.
 *
 * The source is stopped when the timeout occurs and when the consumer stops early.
 * A source that is waiting for its provider at the timeout can only stop once the
 * provider sends something. To close the connection at once, abort the request in
 * `onTimeout`:
 *
 * ```typescript
 * const controller = new AbortController();
 * const stream = backend.executeStream(request, controller.signal);
 * const limited = streamWithTimeout(stream, 30000, () => {
 *   controller.abort();
 *   return { type: 'error', sequence: 0, error: { code: 'TIMEOUT', message: 'Timed out' } };
 * });
 * ```
 *
 * @param stream Original stream
 * @param timeoutMs Timeout in milliseconds, for each chunk
 * @param onTimeout Callback when timeout occurs; returns the last chunk of the stream
 * @returns Stream with timeout
 */
export async function* streamWithTimeout(
  stream: IRChatStream,
  timeoutMs: number,
  onTimeout: () => IRStreamChunk
): IRChatStream {
  const iterator = stream[Symbol.asyncIterator]();
  let sourceEnded = false;

  try {
    while (true) {
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<undefined>((resolve) => {
        timeoutId = setTimeout(() => resolve(undefined), timeoutMs);
      });

      let result: IteratorResult<IRStreamChunk> | undefined;
      try {
        result = await Promise.race([iterator.next(), timeout]);
      } catch (error) {
        sourceEnded = true;
        throw error;
      } finally {
        clearTimeout(timeoutId);
      }

      if (!result) {
        // Not awaited: a generator settles this only after its pending next().
        sourceEnded = true;
        void Promise.resolve(iterator.return?.()).catch(() => {});
        yield onTimeout();
        return;
      }

      if (result.done) {
        sourceEnded = true;
        return;
      }

      yield result.value;
    }
  } finally {
    if (!sourceEnded) {
      await iterator.return?.();
    }
  }
}

// ============================================================================
// Stream Utilities
// ============================================================================

/**
 * Check if a chunk is a content chunk.
 */
export function isContentChunk(chunk: IRStreamChunk): chunk is StreamContentChunk {
  return chunk.type === 'content';
}

/**
 * Check if a chunk is a done chunk.
 */
export function isDoneChunk(chunk: IRStreamChunk): chunk is StreamDoneChunk {
  return chunk.type === 'done';
}

/**
 * Check if a chunk is an error chunk.
 */
export function isErrorChunk(chunk: IRStreamChunk): chunk is StreamErrorChunk {
  return chunk.type === 'error';
}

/**
 * Get content deltas from stream.
 *
 * @param stream Stream to process
 * @returns Stream of just content deltas
 */
export async function* getContentDeltas(
  stream: IRChatStream
): AsyncGenerator<string, void, undefined> {
  for await (const chunk of stream) {
    if (chunk.type === 'content') {
      yield chunk.delta;
    }
  }
}

/**
 * Convert an IR stream to a simple text iterator.
 * Yields content deltas as strings and throws on errors.
 *
 * @example
 * ```typescript
 * for await (const text of streamToTextIterator(stream)) {
 *   process.stdout.write(text);
 * }
 * ```
 */
export async function* streamToTextIterator(
  stream: IRChatStream
): AsyncGenerator<string, void, undefined> {
  for await (const chunk of stream) {
    if (chunk.type === 'content') {
      yield chunk.delta;
    } else if (chunk.type === 'error') {
      throw new Error(chunk.error.message);
    }
  }
}

// ============================================================================
// Stream Validation
// ============================================================================

/**
 * Validate chunk sequence numbers.
 *
 * Detects gaps or out-of-order chunks in a stream.
 *
 * @param chunks Array of chunks to validate
 * @returns Validation result
 */
export interface SequenceValidationResult {
  valid: boolean;
  gaps: number[];
  duplicates: number[];
  outOfOrder: boolean;
  expectedNext: number;
}

export function validateChunkSequence(chunks: IRStreamChunk[]): SequenceValidationResult {
  const sequences = chunks.map((c) => c.sequence).filter((s): s is number => s !== undefined);
  const gaps: number[] = [];
  const duplicates: number[] = [];
  let outOfOrder = false;

  const seen = new Set<number>();
  let expectedSequence = 0;

  for (let i = 0; i < sequences.length; i++) {
    const seq = sequences[i];
    if (seq === undefined) {
      continue;
    }

    // Check for duplicates
    if (seen.has(seq)) {
      duplicates.push(seq);
    }
    seen.add(seq);

    // Check for out-of-order
    if (seq < expectedSequence) {
      outOfOrder = true;
    }

    // Check for gaps
    if (seq > expectedSequence) {
      for (let missing = expectedSequence; missing < seq; missing++) {
        if (!seen.has(missing)) {
          gaps.push(missing);
        }
      }
    }

    expectedSequence = Math.max(expectedSequence, seq + 1);
  }

  return {
    valid: gaps.length === 0 && duplicates.length === 0 && !outOfOrder,
    gaps,
    duplicates,
    outOfOrder,
    expectedNext: expectedSequence,
  };
}

/**
 * Create a validating stream wrapper.
 *
 * Validates chunk sequences and throws errors on invalid streams.
 *
 * @param stream Original stream
 * @param options Validation options
 * @returns Validated stream
 */
export interface StreamValidationOptions {
  /**
   * Throw error on sequence gaps.
   * @default true
   */
  strictSequence?: boolean;

  /**
   * Throw error on duplicate sequences.
   * @default true
   */
  rejectDuplicates?: boolean;

  /**
   * Maximum allowed gap before error.
   * @default 0
   */
  maxGap?: number;

  /**
   * Callback for validation warnings.
   */
  onWarning?: (message: string) => void;
}

export async function* validateStream(
  stream: IRChatStream,
  options: StreamValidationOptions = {}
): IRChatStream {
  const { strictSequence = true, rejectDuplicates = true, maxGap = 0, onWarning } = options;

  let expectedSequence = 0;
  const seen = new Set<number>();

  for await (const chunk of stream) {
    const seq = chunk.sequence;
    if (seq === undefined) {
      yield chunk;
      continue;
    }

    // Check for duplicates
    if (seen.has(seq)) {
      const message = `Duplicate sequence number: ${seq}`;
      if (rejectDuplicates) {
        throw new Error(message);
      } else if (onWarning) {
        onWarning(message);
      }
    }
    seen.add(seq);

    // Check for gaps
    const gap = seq - expectedSequence;
    if (gap > maxGap) {
      const message = `Sequence gap detected: expected ${expectedSequence}, got ${seq} (gap: ${gap})`;
      if (strictSequence) {
        throw new Error(message);
      } else if (onWarning) {
        onWarning(message);
      }
    }

    // Check for out-of-order
    if (seq < expectedSequence) {
      const message = `Out-of-order chunk: sequence ${seq} after ${expectedSequence}`;
      if (strictSequence) {
        throw new Error(message);
      } else if (onWarning) {
        onWarning(message);
      }
    }

    expectedSequence = Math.max(expectedSequence, seq + 1);
    yield chunk;
  }
}

/**
 * Assemble stream chunks into a complete message.
 *
 * Alternative to streamToResponse that returns just the assembled message.
 *
 * @param stream Stream to assemble
 * @returns Assembled message text
 */
export async function assembleStreamChunks(stream: IRChatStream): Promise<string> {
  return streamToText(stream);
}

/**
 * Create an error chunk.
 *
 * Helper for creating properly formatted error chunks.
 *
 * @param code Error code
 * @param message Error message
 * @param sequence Sequence number
 * @param details Optional error details
 * @returns Error chunk
 */
export function createStreamError(
  code: string,
  message: string,
  sequence: number,
  details?: Record<string, unknown>
): StreamErrorChunk {
  return {
    type: 'error',
    sequence,
    error: {
      code,
      message,
      details,
    },
  };
}

// ============================================================================
// Backpressure Handling
// ============================================================================

/**
 * Add backpressure control to stream.
 *
 * Buffers chunks and allows consumer to control flow.
 *
 * @param stream Original stream
 * @param bufferSize Maximum buffer size before pausing
 * @returns Stream with backpressure control
 */
export async function* streamWithBackpressure(
  stream: IRChatStream,
  bufferSize: number = 10
): IRChatStream {
  const buffer: IRStreamChunk[] = [];
  let sourceComplete = false;
  let sourceError: Error | null = null;

  // Start consuming source stream in background
  void (async () => {
    try {
      for await (const chunk of stream) {
        // Wait if buffer is full
        while (buffer.length >= bufferSize) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        buffer.push(chunk);
      }
    } catch (error) {
      sourceError = error as Error;
    } finally {
      sourceComplete = true;
    }
  })();

  // Yield chunks with backpressure
  while (!sourceComplete || buffer.length > 0 || sourceError) {
    if (sourceError) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- sourceError is already typed as Error | null, narrowed to Error here
      throw sourceError;
    }

    if (buffer.length > 0) {
      yield buffer.shift()!;
    } else if (!sourceComplete) {
      // Wait for more chunks
      await new Promise((resolve) => setTimeout(resolve, 10));
    } else {
      break;
    }
  }
}

/**
 * Rate limit stream chunks.
 *
 * Ensures chunks are yielded at a maximum rate.
 *
 * @param stream Original stream
 * @param chunksPerSecond Maximum chunks per second
 * @returns Rate-limited stream
 */
export async function* rateLimitStream(
  stream: IRChatStream,
  chunksPerSecond: number
): IRChatStream {
  const delayMs = 1000 / chunksPerSecond;
  let lastYieldTime = 0;

  for await (const chunk of stream) {
    const now = Date.now();
    const timeSinceLastYield = now - lastYieldTime;

    if (timeSinceLastYield < delayMs) {
      await new Promise((resolve) => setTimeout(resolve, delayMs - timeSinceLastYield));
    }

    lastYieldTime = Date.now();
    yield chunk;
  }
}

// ============================================================================
// High-Level Stream Utilities
// ============================================================================

/**
 * Rich result from collecting a stream.
 * Provides content, message, all chunks, and metadata.
 */
export interface CollectedStream {
  /**
   * Full accumulated text content.
   */
  readonly content: string;

  /**
   * The final message.
   */
  readonly message: IRMessage;

  /**
   * All chunks received.
   */
  readonly chunks: readonly IRStreamChunk[];

  /**
   * Finish reason from done chunk.
   */
  readonly finishReason: FinishReason;

  /**
   * Token usage if provided.
   */
  readonly usage?: IRUsage;

  /**
   * Request ID from start chunk.
   */
  readonly requestId?: string;
}

/**
 * Collect a stream into a rich result with content, message, and metadata.
 *
 * @example
 * ```typescript
 * const stream = backend.executeStream(request);
 * const result = await collectStreamFull(stream);
 * console.log(result.content);
 * console.log('Tokens:', result.usage?.totalTokens);
 * ```
 */
export async function collectStreamFull(stream: IRChatStream): Promise<CollectedStream> {
  const chunks: IRStreamChunk[] = [];
  let content = '';
  let requestId: string | undefined;
  let usage: IRUsage | undefined;
  let finishReason: FinishReason = 'stop';
  let message: IRMessage | undefined;

  for await (const chunk of stream) {
    chunks.push(chunk);

    switch (chunk.type) {
      case 'start':
        requestId = chunk.metadata?.requestId;
        break;

      case 'content':
        content += chunk.delta;
        break;

      case 'done':
        finishReason = chunk.finishReason;
        usage = chunk.usage;
        message = chunk.message;
        break;

      case 'error':
        throw new Error(chunk.error.message);
    }
  }

  return {
    content,
    message: message ?? { role: 'assistant', content },
    chunks,
    finishReason,
    usage,
    requestId,
  };
}

/**
 * Options for processing a stream with callbacks.
 */
export interface ProcessStreamOptions {
  /**
   * Called for each content chunk.
   */
  readonly onContent?: (delta: string, accumulated: string) => void;

  /**
   * Called when stream starts.
   */
  readonly onStart?: (requestId: string) => void;

  /**
   * Called when stream ends.
   */
  readonly onDone?: (result: CollectedStream) => void;

  /**
   * Called on error.
   */
  readonly onError?: (error: Error) => void;
}

/**
 * Process a stream with callbacks while also returning the collected result.
 *
 * @example
 * ```typescript
 * const result = await processStream(stream, {
 *   onContent: (delta) => process.stdout.write(delta),
 *   onDone: () => console.log('\nDone!'),
 * });
 * ```
 */
export async function processStream(
  stream: IRChatStream,
  options: ProcessStreamOptions = {}
): Promise<CollectedStream> {
  const chunks: IRStreamChunk[] = [];
  let content = '';
  let requestId: string | undefined;
  let usage: IRUsage | undefined;
  let finishReason: FinishReason = 'stop';
  let message: IRMessage | undefined;

  try {
    for await (const chunk of stream) {
      chunks.push(chunk);

      switch (chunk.type) {
        case 'start':
          requestId = chunk.metadata?.requestId;
          options.onStart?.(requestId ?? '');
          break;

        case 'content':
          content += chunk.delta;
          options.onContent?.(chunk.delta, content);
          break;

        case 'done':
          finishReason = chunk.finishReason;
          usage = chunk.usage;
          message = chunk.message;
          break;

        case 'error': {
          const error = new Error(chunk.error.message);
          options.onError?.(error);
          throw error;
        }
      }
    }

    const result: CollectedStream = {
      content,
      message: message ?? { role: 'assistant', content },
      chunks,
      finishReason,
      usage,
      requestId,
    };

    options.onDone?.(result);
    return result;
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    options.onError?.(err);
    throw err;
  }
}

/**
 * Convert an IR stream to a line-by-line iterator.
 * Buffers content and yields complete lines.
 *
 * @example
 * ```typescript
 * for await (const line of streamToLines(stream)) {
 *   console.log('Line:', line);
 * }
 * ```
 */
export async function* streamToLines(
  stream: IRChatStream
): AsyncGenerator<string, void, undefined> {
  let buffer = '';

  for await (const chunk of stream) {
    if (chunk.type === 'content') {
      buffer += chunk.delta;

      // Yield complete lines
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        yield line;
      }
    } else if (chunk.type === 'error') {
      throw new Error(chunk.error.message);
    }
  }

  // Yield remaining buffer if not empty
  if (buffer) {
    yield buffer;
  }
}

/**
 * Create a throttled version of a stream that limits how often chunks are yielded.
 * Batches content chunks that arrive faster than the interval.
 * Unlike rateLimitStream, this merges content chunks rather than delaying them.
 *
 * @param stream - The source stream
 * @param intervalMs - Minimum milliseconds between yields
 *
 * @example
 * ```typescript
 * // Update UI at most every 50ms
 * for await (const chunk of throttleStream(stream, 50)) {
 *   updateUI(chunk);
 * }
 * ```
 */
export async function* throttleStream(stream: IRChatStream, intervalMs: number): IRChatStream {
  let lastYield = 0;
  let pendingChunk: IRStreamChunk | null = null;

  for await (const chunk of stream) {
    const now = Date.now();

    // Always yield start, done, and error chunks immediately
    if (chunk.type !== 'content') {
      if (pendingChunk) {
        yield pendingChunk;
        pendingChunk = null;
      }
      yield chunk;
      lastYield = now;
      continue;
    }

    // For content chunks, throttle
    if (now - lastYield >= intervalMs) {
      if (pendingChunk?.type === 'content') {
        // Merge pending with current
        const merged: IRStreamChunk = {
          type: 'content',
          sequence: chunk.sequence,
          delta: pendingChunk.delta + chunk.delta,
          accumulated: chunk.accumulated,
        };
        yield merged;
        pendingChunk = null;
      } else {
        yield chunk;
      }
      lastYield = now;
    } else {
      // Accumulate into pending
      if (pendingChunk?.type === 'content') {
        pendingChunk = {
          type: 'content',
          sequence: chunk.sequence,
          delta: pendingChunk.delta + chunk.delta,
          accumulated: chunk.accumulated,
        };
      } else {
        pendingChunk = chunk;
      }
    }
  }

  // Yield any remaining pending chunk
  if (pendingChunk) {
    yield pendingChunk;
  }
}

/**
 * Split a stream into multiple streams that can be consumed independently.
 * Each returned stream receives all chunks from the source.
 * Alias for splitStream with a simpler interface.
 *
 * @param stream - The source stream
 * @param count - Number of streams to create
 *
 * @example
 * ```typescript
 * const [stream1, stream2] = teeStream(originalStream, 2);
 *
 * // Consume independently
 * const [result1, result2] = await Promise.all([
 *   collectStreamFull(stream1),
 *   processStream(stream2, { onContent: console.log }),
 * ]);
 * ```
 */
export function teeStream(stream: IRChatStream, count: number = 2): IRChatStream[] {
  const queues: IRStreamChunk[][] = Array.from({ length: count }, () => []);
  const resolvers: Array<(() => void) | null> = Array(count).fill(null);
  let done = false;
  let error: Error | null = null;

  // Start consuming the source stream
  void (async () => {
    try {
      for await (const chunk of stream) {
        for (let i = 0; i < count; i++) {
          const queue = queues[i];
          if (queue) {
            queue.push(chunk);
          }
          resolvers[i]?.();
        }
      }
    } catch (e) {
      error = e instanceof Error ? e : new Error(String(e));
    } finally {
      done = true;
      for (const resolve of resolvers) {
        resolve?.();
      }
    }
  })();

  // Create output generators
  return queues.map((queue, index): IRChatStream => {
    return (async function* (): IRChatStream {
      let cursor = 0;

      while (true) {
        // Yield any queued chunks
        while (cursor < queue.length) {
          const chunk = queue[cursor++];
          if (chunk) {
            yield chunk;
          }
        }

        // Check if done
        if (done) {
          if (error) {
            throw error;
          }
          return;
        }

        // Wait for more chunks
        await new Promise<void>((resolve) => {
          resolvers[index] = resolve;
        });
        resolvers[index] = null;
      }
    })();
  });
}
