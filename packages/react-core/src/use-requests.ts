/**
 * The running requests of a hook
 *
 * @module
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Keeps the requests that run now. A request that was stopped, or whose component is gone,
 * no longer changes anything, also when it ends while a newer one runs.
 *
 * Call `begin()` for each request, `signal.throwIfAborted()` after each wait in it, and
 * `end()` when it is over.
 */
export function useRequests(): {
  /** Whether a request runs. */
  isLoading: boolean;
  begin: () => AbortController;
  end: (request: AbortController) => void;
  /** Ends all of them. */
  stop: () => void;
} {
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [running] = useState(() => new Set<AbortController>());
  const mounted = useRef(false);

  const begin = useCallback(() => {
    const request = new AbortController();
    running.add(request);
    setIsLoading(true);
    return request;
  }, [running]);

  const end = useCallback(
    (request: AbortController) => {
      if (running.delete(request) && running.size === 0) {
        setIsLoading(false);
      }
    },
    [running]
  );

  const stop = useCallback(() => {
    for (const request of running) {
      request.abort();
    }
    running.clear();
    if (mounted.current) {
      setIsLoading(false);
    }
  }, [running]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  return { isLoading, begin, end, stop };
}
