/**
 * Call the functions that a user gives to a `Bridge` or a `Router` to be told about something.
 *
 * @module
 */

import { redactSecrets } from '@johnhenry/aimatey-errors';

/** Calls one such function. It never throws. */
export type HookCaller = (name: string, call: () => unknown) => void;

/**
 * A caller that ignores the errors of the hooks, also of async ones, so that they cannot fail a
 * request. The first one is shown with `console.warn`, or else nobody learns that a hook is broken.
 */
export function createHookCaller(owner: 'Bridge' | 'Router'): HookCaller {
  let shown = false;
  const show = (name: string, error: unknown): void => {
    if (shown) {
      return;
    }
    shown = true;
    try {
      const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
      console.warn(
        `${owner}: ${name} failed, and the request goes on. Later errors of hooks are not shown. ${redactSecrets(text)}`
      );
    } catch {
      // An error without a text
    }
  };
  return (name, call) => {
    try {
      // An async function is accepted too, although nothing waits for it
      Promise.resolve(call()).catch((error: unknown) => show(name, error));
    } catch (error) {
      show(name, error);
    }
  };
}
