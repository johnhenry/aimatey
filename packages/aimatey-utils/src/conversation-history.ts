/**
 * Conversation History Management Utilities
 *
 * Utilities for managing conversation history with configurable trimming strategies.
 * Used by both middleware and wrappers for consistent history management.
 *
 * @module
 */

import type { IRMessage } from '@johnhenry/aimatey-types';

/**
 * Strategy for trimming conversation history
 */
export type TrimStrategy = 'fifo' | 'smart';

/**
 * Trim conversation history to keep only the most recent messages.
 *
 * @param history - Current conversation history
 * @param maxHistorySize - Maximum number of message pairs to keep
 *                         - 0: Return empty array (no history)
 *                         - -1: Return full history (no trimming)
 *                         - N > 0: Keep last N user/assistant pairs
 * @param strategy - Trimming strategy
 *                   - 'fifo': First-in-first-out, remove oldest messages
 *                   - 'smart': Preserve system messages, trim user/assistant pairs
 * @returns Trimmed history. It starts with a message of the user that is no result of a tool,
 *          so it can have fewer messages than the maximum, or more when the last turn is longer
 *
 * @example
 * ```typescript
 * const history = [
 *   { role: 'system', content: 'You are helpful' },
 *   { role: 'user', content: 'Hi' },
 *   { role: 'assistant', content: 'Hello!' },
 *   { role: 'user', content: 'How are you?' },
 *   { role: 'assistant', content: 'I am well!' },
 * ];
 *
 * // Keep last 1 pair + system message
 * const trimmed = trimHistory(history, 1, 'smart');
 * // Result: system message + last user/assistant pair
 * ```
 */
export function trimHistory(
  history: readonly IRMessage[],
  maxHistorySize: number,
  strategy: TrimStrategy = 'fifo'
): IRMessage[] {
  // No history
  if (maxHistorySize === 0) {
    return [];
  }

  // Unlimited history
  if (maxHistorySize < 0) {
    return Array.from(history);
  }

  // No trimming needed
  if (history.length === 0) {
    return [];
  }

  if (strategy === 'smart') {
    return trimHistorySmart(history, maxHistorySize);
  }

  // FIFO strategy: keep last N pairs (2N messages)
  return trimHistoryFifo(history, maxHistorySize);
}

/** A turn starts with a message of the user, not with the result of a tool. */
const startsTurn = ({ role, content }: IRMessage): boolean =>
  role === 'user' &&
  (typeof content === 'string' || content.every(({ type }) => type !== 'tool_result'));

/**
 * Where to cut a history to keep at most `maxMessages`. Providers refuse a request that starts
 * with an answer, or with the result of a call that is not there, so the cut is before a turn.
 * The last turn stays whole, even when it is longer.
 *
 * @internal
 */
export function historyCut(history: readonly IRMessage[], maxMessages: number): number {
  const earliest = Math.max(0, history.length - maxMessages);
  if (earliest === 0) {
    return 0;
  }
  // System messages right before a turn belong to it
  const isCut = (index: number): boolean => {
    const next = history.slice(index).find(({ role }) => role !== 'system');
    return next !== undefined && startsTurn(next);
  };
  let cut = history.findIndex((_, index) => index >= earliest && isCut(index));
  if (cut < 0) {
    cut = history.map(startsTurn).lastIndexOf(true);
  }
  // Without any message of the user only the number counts
  return cut < 0 ? earliest : cut;
}

/**
 * FIFO trimming: Keep last N message pairs
 */
function trimHistoryFifo(history: readonly IRMessage[], maxPairs: number): IRMessage[] {
  return history.slice(historyCut(history, maxPairs * 2));
}

/**
 * Smart trimming: Preserve system messages, trim user/assistant pairs
 */
function trimHistorySmart(history: readonly IRMessage[], maxPairs: number): IRMessage[] {
  // Separate system messages from conversation
  const systemMessages: IRMessage[] = [];
  const conversationMessages: IRMessage[] = [];

  for (const message of history) {
    if (message.role === 'system') {
      systemMessages.push(message);
    } else {
      conversationMessages.push(message);
    }
  }

  // Trim conversation to last N pairs
  const trimmedConversation = conversationMessages.slice(
    historyCut(conversationMessages, maxPairs * 2)
  );

  // Combine: system messages first, then conversation
  return [...systemMessages, ...trimmedConversation];
}

/**
 * Count message pairs in history (excluding system messages)
 *
 * @param history - Conversation history
 * @returns Number of user/assistant pairs
 *
 * @example
 * ```typescript
 * const history = [
 *   { role: 'system', content: 'You are helpful' },
 *   { role: 'user', content: 'Hi' },
 *   { role: 'assistant', content: 'Hello!' },
 * ];
 *
 * countMessagePairs(history); // 1
 * ```
 */
export function countMessagePairs(history: readonly IRMessage[]): number {
  const nonSystemMessages = history.filter((m) => m.role !== 'system');
  return Math.floor(nonSystemMessages.length / 2);
}

/**
 * Check if history needs trimming
 *
 * @param history - Current history
 * @param maxHistorySize - Maximum pairs to keep
 * @param strategy - Trimming strategy
 * @returns True if history exceeds limit
 */
export function shouldTrimHistory(
  history: readonly IRMessage[],
  maxHistorySize: number,
  strategy: TrimStrategy = 'fifo'
): boolean {
  if (maxHistorySize === 0) {
    return history.length > 0;
  }

  if (maxHistorySize < 0) {
    return false;
  }

  if (strategy === 'smart') {
    const pairs = countMessagePairs(history);
    return pairs > maxHistorySize;
  }

  // FIFO: check total message count
  const maxMessages = maxHistorySize * 2;
  return history.length > maxMessages;
}
