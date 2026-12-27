/**
 * A limit of the history never cuts a turn in two (#510): an answer without its question, or the
 * result of a tool without its call, is refused by providers.
 */

import { describe, expect, it } from 'vitest';
import { createConversationHistoryMiddleware } from '@johnhenry/aimatey-middleware';
import type { BackendAdapter, IRChatRequest, IRMessage } from '@johnhenry/aimatey-types';
import { trimHistory } from '@johnhenry/aimatey-utils';
import { createChat } from '@johnhenry/aimatey-wrapper';

const call = (id: string): IRMessage => ({
  role: 'assistant',
  content: [{ type: 'tool_use', id, name: 'look', input: {} }],
});
const result = (id: string, role: 'tool' | 'user' = 'tool'): IRMessage => ({
  role,
  content: [{ type: 'tool_result', toolUseId: id, content: 'ok' }],
});
const user = (content: string): IRMessage => ({ role: 'user', content });
const answer: IRMessage = { role: 'assistant', content: 'Done' };

/** What providers ask of a history. */
function expectValid(messages: readonly IRMessage[]) {
  const rest = messages.filter(({ role }) => role !== 'system');
  expect(rest[0]?.role).toBe('user');
  const open = new Set<string>();
  for (const { content } of rest) {
    for (const block of typeof content === 'string' ? [] : content) {
      if (block.type === 'tool_use') open.add(block.id);
      if (block.type === 'tool_result') expect(open.delete(block.toolUseId)).toBe(true);
    }
  }
  expect(open.size).toBe(0);
}

describe.each(['tool', 'user'] as const)('trimHistory() with results as %s', (role) => {
  const turn = (n: number, rounds: number) => [
    user(`Question ${n}`),
    ...Array.from({ length: rounds }, (_, i) => [call(`${n}-${i}`), result(`${n}-${i}`, role)]),
    answer,
  ];
  const history = [turn(1, 1), turn(2, 3), turn(3, 0), turn(4, 2)].flat(2);

  it.each(['fifo', 'smart'] as const)('%s keeps whole turns at every size', (strategy) => {
    for (let pairs = 1; pairs <= 12; pairs++) {
      const kept = trimHistory(history, pairs, strategy);
      expectValid(kept);
      expect(kept.at(-1)).toBe(history.at(-1));
      // More than the maximum only for the last turn
      expect(kept.length <= pairs * 2 || kept[0]!.content === 'Question 4').toBe(true);
    }
  });
});

it('a system message before a turn stays with it', () => {
  const system: IRMessage = { role: 'system', content: 'Be short' };
  expect(trimHistory([user('1'), answer, system, user('2'), answer], 2)).toEqual([
    system,
    user('2'),
    answer,
  ]);
});

/** Calls the tool `rounds` times in each turn, and keeps every request. */
function toolBackend(rounds: number) {
  const requests: IRChatRequest[] = [];
  let id = 0;
  const execute: BackendAdapter['execute'] = async (request) => {
    requests.push(structuredClone(request));
    const turn = request.messages.slice(
      request.messages.findLastIndex((m) => m.role === 'user' && typeof m.content === 'string')
    );
    const message = turn.length <= rounds * 2 ? call(`c${id++}`) : answer;
    return {
      message,
      finishReason: message === answer ? 'stop' : 'tool_calls',
      metadata: { ...request.metadata },
    };
  };
  return {
    backend: { metadata: { name: 'mock', capabilities: {} }, execute } as unknown as BackendAdapter,
    requests,
  };
}

it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])('createChat() with historyLimit %i', async (historyLimit) => {
  const { backend, requests } = toolBackend(2);
  const chat = createChat({
    backend,
    historyLimit,
    systemPrompt: 'Be short',
    tools: [{ name: 'look', description: '', parameters: { type: 'object', properties: {} } }],
    autoExecuteTools: true,
    onToolCall: () => Promise.resolve('ok'),
  });
  for (const question of ['1', '2', '3', '4']) {
    await chat.send(question);
  }
  expect(requests).toHaveLength(12);
  requests.forEach(({ messages }) => expectValid(messages));
  expect(chat.messages.length).toBeLessThanOrEqual(Math.max(historyLimit, 6));
});

it('the history middleware keeps the results of tools with the role `tool`', async () => {
  const { middleware, manager } = createConversationHistoryMiddleware({ maxHistorySize: 3 });
  const send = async (messages: IRMessage[], message: IRMessage) => {
    const context = { request: { messages, metadata: { requestId: 'r', timestamp: 0 } } };
    await middleware(context as never, () => Promise.resolve({ message } as never));
    return (context.request as IRChatRequest).messages;
  };
  await send([user('1')], call('a'));
  await send([result('a')], answer);
  for (const question of ['2', '3', '4']) {
    expectValid(await send([user(question)], answer));
  }
  expectValid(manager.getHistory());
});
