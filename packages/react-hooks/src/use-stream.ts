/**
 * useStream Hook
 *
 * React hook for generic text streaming with state management.
 *
 * @module
 */

import { useState, useCallback, useEffect, useRef } from 'react';

/**
 * Stream hook options.
 */
export interface UseStreamOptions {
  /** Called for each chunk */
  onChunk?: (chunk: string) => void;
  /** Called when stream completes; not after `stop()` */
  onComplete?: (fullText: string) => void;
  /** Called on error */
  onError?: (error: Error) => void;
  /** Initial text value */
  initialText?: string;
}

/**
 * Stream hook return value.
 */
export interface UseStreamReturn {
  /** Current streamed text */
  text: string;
  /** Whether streaming is active */
  isStreaming: boolean;
  /** Error if any */
  error: Error | undefined;
  /** Start streaming from a response */
  startStream: (response: Response) => Promise<string>;
  /** Start streaming from a ReadableStream */
  startReadableStream: (stream: ReadableStream<Uint8Array>) => Promise<string>;
  /** Start streaming from an async iterable */
  startAsyncIterable: (iterable: AsyncIterable<string>) => Promise<string>;
  /** Stop streaming: cancels the source and keeps the text so far */
  stop: () => void;
  /** Reset state */
  reset: () => void;
  /** Manually set text */
  setText: (text: string) => void;
}

/** Where the text comes from: `next()` resolves to `undefined` at the end. */
interface TextSource {
  next: () => Promise<string | undefined>;
  cancel: () => Promise<unknown>;
}

/** Settles as `promise` does, or resolves to `undefined` as soon as `signal` is aborted. */
function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * useStream - React hook for generic text streaming.
 *
 * Provides state management for streaming text from various sources
 * including fetch responses, ReadableStreams, and async iterables.
 *
 * @example
 * ```tsx
 * import { useStream } from '@johnhenry/aimatey-react-hooks';
 *
 * function StreamingComponent() {
 *   const { text, isStreaming, startStream, stop } = useStream({
 *     onComplete: (fullText) => console.log('Completed:', fullText),
 *   });
 *
 *   const handleClick = async () => {
 *     const response = await fetch('/api/stream');
 *     await startStream(response);
 *   };
 *
 *   return (
 *     <div>
 *       <button onClick={handleClick} disabled={isStreaming}>Start</button>
 *       <button onClick={stop} disabled={!isStreaming}>Stop</button>
 *       <pre>{text}</pre>
 *     </div>
 *   );
 * }
 * ```
 */
export function useStream(options: UseStreamOptions = {}): UseStreamReturn {
  const { onChunk, onComplete, onError, initialText = '' } = options;

  // State
  const [text, setText] = useState<string>(initialText);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [error, setError] = useState<Error | undefined>(undefined);

  // The stream that is shown now
  const currentRef = useRef<AbortController | null>(null);
  const unmountedRef = useRef<boolean>(false);

  /**
   * Stop streaming.
   */
  const stop = useCallback(() => {
    currentRef.current?.abort();
    currentRef.current = null;
    setIsStreaming(false);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      currentRef.current?.abort();
      currentRef.current = null;
    };
  }, []);

  /**
   * Reset state.
   */
  const reset = useCallback(() => {
    stop();
    setText(initialText);
    setError(undefined);
  }, [initialText, stop]);

  /**
   * Read a source to its end. It takes the place of the one that is shown now. Once it was
   * stopped, it changes nothing any more, and resolves to the text it had.
   */
  const consume = useCallback(
    async (open: () => TextSource): Promise<string> => {
      const controller = new AbortController();
      const { signal } = controller;
      let cancel = (): void => {};
      let received = '';

      currentRef.current?.abort();
      currentRef.current = controller;
      if (unmountedRef.current) {
        controller.abort();
      }

      try {
        const source = open();
        cancel = () => void source.cancel().catch(() => {});
        if (signal.aborted) {
          cancel();
          return received;
        }
        signal.addEventListener('abort', cancel, { once: true });
        setIsStreaming(true);
        setError(undefined);
        setText('');

        while (!signal.aborted) {
          const chunk = await unlessAborted(source.next(), signal);
          if (signal.aborted) {
            break;
          }
          if (chunk === undefined) {
            onComplete?.(received);
            return received;
          }

          received += chunk;
          setText(received);
          onChunk?.(chunk);
        }

        return received;
      } catch (err) {
        if (signal.aborted) {
          return received;
        }
        cancel();
        if (err instanceof Error && err.name === 'AbortError') {
          return received;
        }

        const error = err instanceof Error ? err : new Error(String(err));
        setError(error);
        onError?.(error);
        throw error;
      } finally {
        if (currentRef.current === controller) {
          currentRef.current = null;
          setIsStreaming(false);
        }
      }
    },
    [onChunk, onComplete, onError]
  );

  /**
   * Start streaming from a ReadableStream.
   */
  const startReadableStream = useCallback(
    (stream: ReadableStream<Uint8Array>): Promise<string> =>
      consume(() => {
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        return {
          async next() {
            const { done, value } = await reader.read();
            return done ? undefined : decoder.decode(value, { stream: true });
          },
          cancel: () => reader.cancel(),
        };
      }),
    [consume]
  );

  /**
   * Start streaming from a fetch Response.
   */
  const startStream = useCallback(
    async (response: Response): Promise<string> => {
      if (!response.body) {
        throw new Error('Response body is null');
      }

      return startReadableStream(response.body);
    },
    [startReadableStream]
  );

  /**
   * Start streaming from an async iterable.
   */
  const startAsyncIterable = useCallback(
    (iterable: AsyncIterable<string>): Promise<string> =>
      consume(() => {
        const iterator = iterable[Symbol.asyncIterator]();
        return {
          async next() {
            const { done, value } = await iterator.next();
            return done ? undefined : value;
          },
          cancel: async () => iterator.return?.(),
        };
      }),
    [consume]
  );

  return {
    text,
    isStreaming,
    error,
    startStream,
    startReadableStream,
    startAsyncIterable,
    stop,
    reset,
    setText,
  };
}
