/**
 * Conversation History Middleware
 *
 * Manages conversation history across requests with configurable trimming strategies.
 * One history is shared by every request through an instance, unless
 * `getSessionKey` separates them.
 *
 * @module
 */

import type { Middleware, MiddlewareContext, MiddlewareNext } from '@johnhenry/aimatey-types';
import type { IRChatResponse, IRMessage } from '@johnhenry/aimatey-types';
import { trimHistory, type TrimStrategy, shouldTrimHistory } from '@johnhenry/aimatey-utils';

// ============================================================================
// Types
// ============================================================================

/**
 * Configuration for conversation history middleware.
 */
export interface ConversationHistoryConfig {
  /**
   * Maximum number of message pairs to keep.
   * - 0: No history (stateless)
   * - -1: Unlimited history
   * - N > 0: Keep last N user/assistant pairs
   *
   * A turn is never cut in two. One that is longer than the limit is sent whole, so an agent
   * loop without a new message of the user grows; limit its rounds too.
   * @default -1 (unlimited)
   */
  maxHistorySize?: number;

  /**
   * Trimming strategy.
   * - 'fifo': First-in-first-out, remove oldest messages
   * - 'smart': Preserve system messages, trim user/assistant pairs
   * @default 'smart'
   */
  strategy?: TrimStrategy;

  /**
   * Whether to prepend history to each request.
   * If false, history is maintained but not automatically added to requests.
   * @default true
   */
  prependHistory?: boolean;

  /**
   * Whether to append responses to history after each request.
   * @default true
   */
  trackResponses?: boolean;

  /**
   * Initial conversation history.
   * Useful for seeding with system messages or previous conversation.
   * @default []
   */
  initialHistory?: IRMessage[];

  /**
   * Custom filter to determine which messages should be added to history.
   * Return true to include message in history, false to exclude.
   * @default (msg) => true (include all messages)
   */
  messageFilter?: (message: IRMessage) => boolean;

  /**
   * Which conversation a request belongs to. Each key gets its own history,
   * seeded with `initialHistory`. Without this option, or when it returns
   * `undefined`, the request uses the one default history, so set it (and
   * always return a key) when one instance serves more than one user.
   *
   * Histories are kept until `manager.clear(key)`.
   */
  getSessionKey?: (context: MiddlewareContext) => string | undefined;
}

/**
 * Conversation history manager for accessing and manipulating history.
 *
 * Every method takes an optional session key (see
 * {@link ConversationHistoryConfig.getSessionKey}); without one it acts on the
 * default history.
 */
export interface ConversationHistoryManager {
  /**
   * Get the current conversation history.
   */
  getHistory(sessionKey?: string): readonly IRMessage[];

  /**
   * Add a message to the history.
   * @param message Message to add
   */
  addMessage(message: IRMessage, sessionKey?: string): void;

  /**
   * Add multiple messages to the history.
   * @param messages Messages to add
   */
  addMessages(messages: IRMessage[], sessionKey?: string): void;

  /**
   * Clear the conversation history.
   */
  clear(sessionKey?: string): void;

  /**
   * Set the conversation history to a specific state.
   * @param history New history state
   */
  setHistory(history: IRMessage[], sessionKey?: string): void;

  /**
   * Get the number of message pairs in history (excluding system messages).
   */
  getPairCount(sessionKey?: string): number;

  /**
   * Manually trigger history trimming based on config.
   */
  trim(sessionKey?: string): void;
}

/** A list of blocks of a client is another object in each request. */
const sameContent = (a: IRMessage['content'], b: IRMessage['content']): boolean =>
  a === b || (typeof a !== 'string' && JSON.stringify(a) === JSON.stringify(b));

// ============================================================================
// Middleware Factory
// ============================================================================

/**
 * Create conversation history middleware.
 *
 * Maintains a conversation history across requests. Automatically prepends
 * history to requests and appends responses to history after completion. By
 * default there is one history per instance; see `getSessionKey`.
 *
 * @param config Conversation history configuration
 * @returns Conversation history middleware and manager
 *
 * @example Basic Usage
 * ```typescript
 * const { middleware, manager } = createConversationHistoryMiddleware({
 *   maxHistorySize: 10,
 *   strategy: 'smart'
 * });
 *
 * bridge.use(middleware);
 *
 * // Access history
 * console.log('Pairs:', manager.getPairCount());
 * console.log('History:', manager.getHistory());
 *
 * // Clear history when needed
 * manager.clear();
 * ```
 *
 * @example One history per session
 * ```typescript
 * const { middleware, manager } = createConversationHistoryMiddleware({
 *   getSessionKey: (context) => context.request.metadata.custom?.sessionId as string,
 * });
 *
 * // When a session ends
 * manager.clear('session-1');
 * ```
 *
 * @example With Initial System Message
 * ```typescript
 * const { middleware } = createConversationHistoryMiddleware({
 *   initialHistory: [
 *     { role: 'system', content: 'You are a helpful assistant.' }
 *   ],
 *   maxHistorySize: 5,
 *   strategy: 'smart' // Preserves system message
 * });
 * ```
 *
 * @example Stateless Mode (No History)
 * ```typescript
 * const { middleware } = createConversationHistoryMiddleware({
 *   maxHistorySize: 0 // No history tracking
 * });
 * ```
 *
 * @example Custom Message Filtering
 * ```typescript
 * const { middleware } = createConversationHistoryMiddleware({
 *   maxHistorySize: 10,
 *   // Only track user and assistant messages, ignore system
 *   messageFilter: (msg) => msg.role !== 'system'
 * });
 * ```
 */
export function createConversationHistoryMiddleware(config: ConversationHistoryConfig = {}): {
  middleware: Middleware;
  manager: ConversationHistoryManager;
} {
  const {
    maxHistorySize = -1,
    strategy = 'smart',
    prependHistory = true,
    trackResponses = true,
    initialHistory = [],
    messageFilter = () => true,
  } = config;

  // Internal conversation history state. `undefined` is the default history.
  const histories = new Map<string | undefined, IRMessage[]>([[undefined, [...initialHistory]]]);
  const read = (key: string | undefined): IRMessage[] => histories.get(key) ?? [...initialHistory];
  const writable = (key: string | undefined): IRMessage[] => {
    const history = read(key);
    histories.set(key, history);
    return history;
  };

  // Create manager for external access
  const manager: ConversationHistoryManager = {
    getHistory: (key) => [...read(key)],

    addMessage: (message, key) => {
      if (messageFilter(message)) {
        writable(key).push(message);
        manager.trim(key);
      }
    },

    addMessages: (messages, key) => {
      const history = writable(key);
      for (const message of messages) {
        if (messageFilter(message)) {
          history.push(message);
        }
      }
      manager.trim(key);
    },

    clear: (key) => {
      if (key === undefined) {
        histories.set(undefined, []);
      } else {
        histories.delete(key);
      }
    },

    setHistory: (newHistory, key) => {
      histories.set(key, [...newHistory]);
      manager.trim(key);
    },

    getPairCount: (key) => {
      const nonSystemMessages = read(key).filter((m) => m.role !== 'system');
      return Math.floor(nonSystemMessages.length / 2);
    },

    trim: (key) => {
      const history = read(key);
      if (shouldTrimHistory(history, maxHistorySize, strategy)) {
        histories.set(key, trimHistory(history, maxHistorySize, strategy));
      }
    },
  };

  // Create middleware
  const middleware: Middleware = async (
    context: MiddlewareContext,
    next: MiddlewareNext
  ): Promise<IRChatResponse> => {
    let request = context.request;
    const sessionKey = config.getSessionKey?.(context);

    // Prepend history to request if enabled
    if (prependHistory && maxHistorySize !== 0) {
      const currentHistory = manager.getHistory(sessionKey);

      // Merge history with request messages
      // Filter out duplicate system messages from request if history already has them
      const requestMessages = request.messages.filter((msg) => {
        // Keep all non-system messages
        if (msg.role !== 'system') {
          return true;
        }

        // For system messages, only keep if not already in history
        const existingSystemMessage = currentHistory.find(
          (h) => h.role === 'system' && sameContent(h.content, msg.content)
        );
        return !existingSystemMessage;
      });

      request = {
        ...request,
        messages: [...currentHistory, ...requestMessages],
      };

      context.request = request;
    }

    // Call next middleware/handler
    const response = await next();

    // Track response in history if enabled
    if (trackResponses && maxHistorySize !== 0) {
      // Add the new user message(s) from this request to history
      const newUserMessages = context.request.messages.filter(
        // A call without its result would be refused in the next request
        (msg) => msg.role !== 'system'
      );

      // Find messages that aren't already in history
      for (const msg of newUserMessages) {
        const alreadyInHistory = read(sessionKey).some(
          (h) =>
            h.role === msg.role &&
            h.content === msg.content &&
            (h as any).timestamp === (msg as any).timestamp
        );

        if (!alreadyInHistory) {
          manager.addMessage(msg, sessionKey);
        }
      }

      // Add assistant response to history
      if (response.message) {
        manager.addMessage(response.message, sessionKey);
      }
    }

    return response;
  };

  return { middleware, manager };
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Create a simple conversation history middleware with minimal config.
 *
 * @param maxHistorySize Maximum number of message pairs to keep
 * @returns Conversation history middleware
 *
 * @example
 * ```typescript
 * // Keep last 5 message pairs
 * bridge.use(simpleConversationHistory(5));
 * ```
 */
export function simpleConversationHistory(maxHistorySize: number = 10): Middleware {
  const { middleware } = createConversationHistoryMiddleware({ maxHistorySize });
  return middleware;
}

/**
 * Create a stateless conversation history middleware.
 * Useful for explicitly disabling history in a pipeline.
 *
 * @returns Stateless middleware
 *
 * @example
 * ```typescript
 * // Explicitly disable history
 * bridge.use(statelessConversation());
 * ```
 */
export function statelessConversation(): Middleware {
  const { middleware } = createConversationHistoryMiddleware({ maxHistorySize: 0 });
  return middleware;
}

/**
 * Create a conversation history middleware that only tracks user/assistant pairs.
 * System messages from requests are passed through but not tracked.
 *
 * @param maxHistorySize Maximum number of message pairs
 * @returns Conversation history middleware
 *
 * @example
 * ```typescript
 * // Track conversation but not system messages
 * bridge.use(conversationOnlyHistory(10));
 * ```
 */
export function conversationOnlyHistory(maxHistorySize: number = 10): Middleware {
  const { middleware } = createConversationHistoryMiddleware({
    maxHistorySize,
    strategy: 'fifo',
    messageFilter: (msg) => msg.role !== 'system',
  });
  return middleware;
}
