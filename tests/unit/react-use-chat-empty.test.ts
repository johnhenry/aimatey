// @vitest-environment jsdom
/** useChat does not send assistant messages that have nothing in them (#480). */

import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useChat, type Message, type UseChatOptions } from '@johnhenry/aimatey-react-core';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

afterEach(() => void vi.restoreAllMocks());

const initialMessages: Message[] = [
  { id: '1', role: 'user', content: 'one' },
  { id: '2', role: 'assistant', content: '' },
  { id: '3', role: 'user', content: 'two' },
  { id: '4', role: 'assistant', content: 'answer' },
];
const sent = [
  { role: 'user', content: 'one' },
  { role: 'user', content: 'two' },
  { role: 'assistant', content: 'answer' },
  { role: 'user', content: 'three' },
];

/** What the hook sends to the server. */
async function send(options: UseChatOptions) {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(''));
  const { result } = renderHook(() => useChat(options));
  await act(async () => void (await result.current.append('three')));
  const { messages } = JSON.parse(fetch.mock.lastCall![1]!.body as string);
  return { messages, shown: result.current.messages };
}

it('leaves them out of the request, and keeps them on the screen', async () => {
  const { messages, shown } = await send({ initialMessages });
  expect(messages).toEqual(sent);
  expect(shown.slice(0, 4)).toEqual(initialMessages);
  const spaces = initialMessages.map((m) => (m.id === '2' ? { ...m, content: ' \n' } : m));
  expect((await send({ initialMessages: spaces })).messages).toEqual(sent);
});

it('sends a message of a saved history whose content is not a string', async () => {
  for (const content of [null, [{ type: 'text', text: 'a' }]]) {
    const saved = initialMessages.map((m) => (m.id === '2' ? ({ ...m, content } as never) : m));
    const { messages } = await send({ initialMessages: saved });
    expect(messages).toEqual([sent[0], { role: 'assistant', content }, ...sent.slice(1)]);
  }
});

it('keeps one with tool calls only when these are sent', async () => {
  const toolCalls = [{ id: 'c', name: 'time', arguments: {} }];
  const withTools = initialMessages.map((m) => (m.id === '2' ? { ...m, toolCalls } : m));
  const { messages } = await send({ initialMessages: withTools, sendExtraMessageFields: true });
  expect(messages.slice(0, 4)).toEqual(withTools);
  expect((await send({ initialMessages: withTools })).messages).toEqual(sent);
  const extra = await send({ initialMessages, sendExtraMessageFields: true });
  expect(extra.messages.map(({ id }: Message) => id).slice(0, 3)).toEqual(['1', '3', '4']);
});

it('leaves out the answer that was stopped before its first text', async () => {
  const bodies: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    bodies.push(init!.body as string);
    return Promise.resolve(new Response(new ReadableStream()));
  });
  const { result, unmount } = renderHook(() => useChat());
  for (const question of ['one', 'two']) {
    act(() => void result.current.append(question));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
    act(() => result.current.stop());
  }
  expect(result.current.messages.map(({ content }) => content)).toEqual(['one', '', 'two', '']);
  expect(JSON.parse(bodies[1]!).messages).toEqual([
    { role: 'user', content: 'one' },
    { role: 'user', content: 'two' },
  ]);
  unmount();
});

it('does the same with a backend of its own', async () => {
  const requests: IRChatRequest[] = [];
  const direct = {
    backend: {
      metadata: { name: 'b', version: '1', provider: 'b', capabilities: { streaming: true } },
      async *executeStream(request: IRChatRequest) {
        requests.push(request);
        yield { type: 'content', sequence: 0, delta: 'ok', role: 'assistant' };
      },
    } as unknown as NonNullable<UseChatOptions['direct']>['backend'],
  };
  const { result } = renderHook(() => useChat({ direct, initialMessages }));
  await act(async () => void (await result.current.append('three')));
  expect(requests[0]!.messages).toEqual(sent);
  expect(result.current.messages).toHaveLength(6);
});
