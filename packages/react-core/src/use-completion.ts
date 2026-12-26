/**
 * useCompletion Hook
 *
 * React hook for text completion interfaces with streaming support.
 *
 * @module
 */

import { useState, useCallback, useRef, useId } from 'react';
import { readText } from '@johnhenry/aimatey-utils';
import { readEvents, textOf } from './stream-events.js';
import type {
  UseCompletionOptions,
  UseCompletionReturn,
  CompletionRequestOptions,
} from './types.js';

/**
 * The texts of the events of an answer; `{ text }` is the format of an own server, and
 * `choices[0].text` that of OpenAI's completions.
 */
async function* readCompletionText(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  for await (const event of readEvents(body)) {
    const own: unknown =
      typeof event === 'string' ? undefined : event.text || event.choices?.[0]?.text;
    const text = typeof own === 'string' && own ? own : textOf(event);
    if (text) {
      yield text;
    }
  }
}

/**
 * useCompletion - React hook for text completion.
 *
 * Provides state management and streaming for single-turn
 * text completion tasks.
 *
 * @example
 * ```tsx
 * import { useCompletion } from '@johnhenry/aimatey-react-core';
 *
 * function CompletionComponent() {
 *   const { completion, input, handleInputChange, handleSubmit, isLoading } = useCompletion({
 *     api: '/api/completion',
 *   });
 *
 *   return (
 *     <div>
 *       <p>{completion}</p>
 *       <form onSubmit={handleSubmit}>
 *         <input value={input} onChange={handleInputChange} placeholder="Enter a prompt..." />
 *         <button type="submit" disabled={isLoading}>Complete</button>
 *       </form>
 *     </div>
 *   );
 * }
 * ```
 */
export function useCompletion(options: UseCompletionOptions = {}): UseCompletionReturn {
  const {
    initialInput = '',
    initialCompletion = '',
    id,
    api = '/api/completion',
    headers = {},
    body = {},
    onFinish,
    onError,
    onResponse,
    streamProtocol = 'data',
  } = options;

  // Generate a stable ID for this completion instance
  const hookId = useId();
  const completionId = id ?? hookId;

  // State
  const [completion, setCompletion] = useState<string>(initialCompletion);
  const [input, setInput] = useState<string>(initialInput);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | undefined>(undefined);
  const [data, _setData] = useState<unknown[] | undefined>(undefined);

  // Refs for abort control
  const abortControllerRef = useRef<AbortController | null>(null);

  /**
   * Handle input change from form elements.
   */
  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setInput(e.target.value);
    },
    []
  );

  /**
   * Stop current streaming request.
   */
  const stop = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  /**
   * Send a completion request and handle streaming response.
   */
  const complete = useCallback(
    async (
      prompt: string,
      requestOptions?: CompletionRequestOptions
    ): Promise<string | null | undefined> => {
      try {
        setIsLoading(true);
        setError(undefined);
        setCompletion('');

        // Create abort controller
        abortControllerRef.current = new AbortController();
        const { signal } = abortControllerRef.current;

        // Prepare request body
        const requestBody = {
          prompt,
          id: completionId,
          ...body,
          ...requestOptions?.body,
        };

        // Make request
        const response = await fetch(api, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
            ...requestOptions?.headers,
          },
          body: JSON.stringify(requestBody),
          signal,
        });

        // Call onResponse callback
        onResponse?.(response);

        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }

        if (!response.body) {
          throw new Error('Response body is null');
        }

        // Handle streaming response
        let completionText = '';

        // Read stream
        const texts =
          streamProtocol === 'data' ? readCompletionText(response.body) : readText(response.body);
        for await (const text of texts) {
          completionText += text;
          setCompletion(completionText);
        }

        onFinish?.(prompt, completionText);

        return completionText;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          // Request was aborted, not an error
          return null;
        }

        const error = err instanceof Error ? err : new Error(String(err));
        setError(error);
        onError?.(error);

        return undefined;
      } finally {
        setIsLoading(false);
        abortControllerRef.current = null;
      }
    },
    [api, body, completionId, headers, onError, onFinish, onResponse, streamProtocol]
  );

  /**
   * Handle form submission.
   */
  const handleSubmit = useCallback(
    (e?: React.FormEvent<HTMLFormElement>) => {
      e?.preventDefault();

      if (!input.trim()) {
        return;
      }

      const prompt = input;
      setInput('');
      void complete(prompt);
    },
    [complete, input]
  );

  return {
    completion,
    input,
    setInput,
    handleInputChange,
    handleSubmit,
    complete,
    stop,
    setCompletion,
    isLoading,
    error,
    data,
  };
}
