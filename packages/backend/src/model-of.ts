import type { IRChatRequest } from '@johnhenry/aimatey-types';

/**
 * The model that a chat request goes to: its own, else the one of the configuration, else the one
 * of the backend. Not a method, because a subclass from outside can have one with the same name.
 */
export function modelOf(
  request: IRChatRequest,
  config: { readonly defaultModel?: string },
  fallback: string
): string {
  return request.parameters?.model || config.defaultModel || fallback;
}
