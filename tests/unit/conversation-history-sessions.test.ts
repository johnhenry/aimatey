/**
 * Conversation history kept per session (#274).
 */

import { describe, it, expect } from 'vitest';
import { createConversationHistoryMiddleware } from '@johnhenry/aimatey-middleware';
import type { IRChatResponse, IRMessage, MiddlewareContext } from '@johnhenry/aimatey-types';

async function turn(
  middleware: ReturnType<typeof createConversationHistoryMiddleware>['middleware'],
  sessionId: string,
  text: string
): Promise<string[]> {
  const context = {
    request: {
      messages: [{ role: 'user', content: text }],
      metadata: { requestId: text, timestamp: 0, provenance: {}, custom: { sessionId } },
    },
    state: {},
  } as unknown as MiddlewareContext;
  let sent: string[] = [];
  await middleware(context, async () => {
    sent = context.request.messages.map((m) => String(m.content));
    return {
      message: { role: 'assistant', content: `re: ${text}` },
      finishReason: 'stop',
      metadata: context.request.metadata,
    } as IRChatResponse;
  });
  return sent;
}

it('sends a system prompt of the client once that is in the history too, also as a list', async () => {
  const system = (): IRMessage => ({ role: 'system', content: [{ type: 'text', text: 'sys' }] });
  const { middleware } = createConversationHistoryMiddleware({ initialHistory: [system()] });
  for (const count of [2, 4]) {
    const messages = [system(), { role: 'user', content: `q${count}` }];
    const context = { request: { messages, metadata: {} } } as unknown as MiddlewareContext;
    await middleware(context, async () => {
      expect(context.request.messages).toHaveLength(count);
      return { message: { role: 'assistant', content: 'a' } } as IRChatResponse;
    });
  }
});

describe('getSessionKey', () => {
  it('keeps one history per session', async () => {
    const { middleware, manager } = createConversationHistoryMiddleware({
      initialHistory: [{ role: 'system', content: 'sys' }],
      getSessionKey: (context) => context.request.metadata.custom?.sessionId as string,
    });

    await turn(middleware, 'a', 'from a');
    expect(await turn(middleware, 'b', 'from b')).toEqual(['sys', 'from b']);
    expect(await turn(middleware, 'a', 'again')).toEqual(['sys', 'from a', 're: from a', 'again']);

    expect(manager.getPairCount('a')).toBe(2);
    expect(manager.getPairCount('b')).toBe(1);
    expect(manager.getHistory()).toEqual([{ role: 'system', content: 'sys' }]);

    manager.clear('a');
    expect(await turn(middleware, 'a', 'new')).toEqual(['sys', 'new']);
    expect(manager.getPairCount('b')).toBe(1);
  });

  it('shares one history when not set', async () => {
    const { middleware } = createConversationHistoryMiddleware();
    await turn(middleware, 'a', 'one');
    expect(await turn(middleware, 'b', 'two')).toEqual(['one', 're: one', 'two']);
  });
});
