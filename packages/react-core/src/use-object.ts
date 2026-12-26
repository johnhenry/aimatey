/**
 * useObject Hook
 *
 * React hook for streaming structured objects with streaming support.
 *
 * @module
 */

import { useState, useCallback, useRef } from 'react';
import { isAnswer, readEvents, textOf } from './stream-events.js';
import type { UseObjectOptions, UseObjectReturn } from './types.js';

/**
 * useObject - React hook for streaming structured objects.
 *
 * Provides state management for streaming JSON objects with
 * partial updates as data arrives.
 *
 * @example
 * ```tsx
 * import { useObject } from '@johnhenry/aimatey-react-core';
 *
 * interface Recipe {
 *   name: string;
 *   ingredients: string[];
 *   instructions: string[];
 * }
 *
 * function RecipeGenerator() {
 *   const { object, submit, isLoading } = useObject<Recipe>({
 *     api: '/api/generate-recipe',
 *   });
 *
 *   return (
 *     <div>
 *       <button onClick={() => submit('Generate a pasta recipe')} disabled={isLoading}>
 *         Generate Recipe
 *       </button>
 *       {object && (
 *         <div>
 *           <h2>{object.name}</h2>
 *           <ul>{object.ingredients?.map((i, idx) => <li key={idx}>{i}</li>)}</ul>
 *         </div>
 *       )}
 *     </div>
 *   );
 * }
 * ```
 */
export function useObject<T>(options: UseObjectOptions<T> = {}): UseObjectReturn<T> {
  const {
    api = '/api/object',
    schema,
    initialValue,
    headers = {},
    body = {},
    onFinish,
    onError,
  } = options;

  // State
  const [object, setObject] = useState<Partial<T> | undefined>(initialValue);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | undefined>(undefined);

  // Refs for abort control
  const abortControllerRef = useRef<AbortController | null>(null);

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
   * Submit a prompt to generate an object.
   */
  const submit = useCallback(
    async (prompt: string): Promise<void> => {
      try {
        setIsLoading(true);
        setError(undefined);
        setObject(undefined);

        // Create abort controller
        abortControllerRef.current = new AbortController();
        const { signal } = abortControllerRef.current;

        // Prepare request body
        const requestBody = {
          prompt,
          schema,
          ...body,
        };

        // Make request
        const response = await fetch(api, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify(requestBody),
          signal,
        });

        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }

        if (!response.body) {
          throw new Error('Response body is null');
        }

        // Handle streaming response
        let jsonBuffer = '';
        const showPartial = (json: string): void => {
          const partial = parsePartialJson(json);
          if (partial) {
            setObject(partial);
          }
        };

        // Read stream. Once it has used a format of its own server, only that is read.
        let isOwn = false;
        for await (const event of readEvents(response.body)) {
          if (typeof event !== 'string') {
            if (event.object && typeof event.object === 'object') {
              // Direct object update
              isOwn = true;
              setObject(event.object);
              continue;
            }
            if (event.partial && typeof event.partial === 'string') {
              // Partial JSON string
              isOwn = true;
              jsonBuffer = event.partial;
              showPartial(jsonBuffer);
              continue;
            }
          }

          // Text of the JSON - append to buffer
          const own: unknown =
            typeof event === 'string' || !isAnswer(event) ? undefined : event.delta;
          const hasOwn = typeof own === 'string';
          // The Generic frontend has a `delta` too, and its other events have no text.
          isOwn ||= hasOwn;
          const text = hasOwn ? own : isOwn ? '' : textOf(event);
          if (text) {
            jsonBuffer += text;
            showPartial(jsonBuffer);
          }
        }

        // Try to parse final object
        let finalObject: T | undefined;
        if (jsonBuffer) {
          try {
            finalObject = JSON.parse(jsonBuffer) as T;
            setObject(finalObject);
          } catch {
            // Keep partial object
          }
        }

        onFinish?.({ object: finalObject, error: undefined });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          // Request was aborted
          return;
        }

        const error = err instanceof Error ? err : new Error(String(err));
        setError(error);
        onError?.(error);
        onFinish?.({ object: undefined, error });
      } finally {
        setIsLoading(false);
        abortControllerRef.current = null;
      }
    },
    [api, body, headers, onError, onFinish, schema]
  );

  return {
    object,
    submit: (prompt: string) => {
      void submit(prompt);
    },
    stop,
    isLoading,
    error,
  };
}

/** The value of JSON that can be incomplete, if there is one. */
function parsePartialJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return tryRepairJson(json);
  }
}

/**
 * Try to repair incomplete JSON by closing open brackets.
 */
function tryRepairJson(json: string): unknown {
  if (!json.trim()) {
    return null;
  }

  // Count open brackets
  let openBraces = 0;
  let openBrackets = 0;
  let inString = false;
  let escape = false;

  for (const char of json) {
    if (escape) {
      escape = false;
      continue;
    }

    if (char === '\\') {
      escape = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) {
      continue;
    }

    if (char === '{') {
      openBraces++;
    }
    if (char === '}') {
      openBraces--;
    }
    if (char === '[') {
      openBrackets++;
    }
    if (char === ']') {
      openBrackets--;
    }
  }

  // Try to close the JSON
  let repaired = json;

  // If we're in a string, close it
  if (inString) {
    repaired += '"';
  }

  // Close brackets and braces
  repaired += ']'.repeat(Math.max(0, openBrackets));
  repaired += '}'.repeat(Math.max(0, openBraces));

  try {
    return JSON.parse(repaired);
  } catch {
    return null;
  }
}
