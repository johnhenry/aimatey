// @vitest-environment jsdom
/** useChat with a backend of its own answers without any setting, with and without tools (#473). */

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useChat, type DirectModeOptions } from '@johnhenry/aimatey-react-core';
import { createChat, type Chat } from '@johnhenry/aimatey-wrapper';
import type { IRChatRequest, IRMessage, IRTool } from '@johnhenry/aimatey-types';

const tools: IRTool[] = [
  { name: 'time', description: 'The time', parameters: { type: 'object', properties: {} } },
];
const call: IRMessage = {
  role: 'assistant',
  content: [{ type: 'tool_use', id: 't1', name: 'time', input: {} }],
};
const answer: IRMessage = { role: 'assistant', content: 'It is noon' };

/** Calls the tool as long as there is no result of it, if it has one. */
function createBackend(forever = false) {
  const reply = (request: IRChatRequest) => {
    const hasResult = request.messages.some((message) => message.role === 'tool');
    return request.tools?.length && (forever || !hasResult) ? call : answer;
  };
  const execute = vi.fn((request: IRChatRequest) =>
    Promise.resolve({
      message: reply(request),
      finishReason: 'stop' as const,
      metadata: request.metadata,
    })
  );
  const executeStream = vi.fn(async function* (request: IRChatRequest) {
    const message = reply(request);
    if (typeof message.content === 'string') {
      yield { type: 'content', sequence: 0, delta: message.content, role: 'assistant' };
    }
    yield { type: 'done', sequence: 1, finishReason: 'stop', message };
  });
  const metadata = { name: 'b', version: '1', provider: 'b', capabilities: { streaming: true } };
  return { metadata, execute, executeStream } as unknown as DirectModeOptions['backend'] & {
    execute: typeof execute;
    executeStream: typeof executeStream;
  };
}

async function ask(
  direct: Omit<DirectModeOptions, 'backend'> = {},
  { forever = false, ...options }: { forever?: boolean; maxToolRoundtrips?: number } = {}
) {
  const backend = createBackend(forever);
  const onError = vi.fn();
  const settings = { backend, ...direct };
  const { result } = renderHook(() => useChat({ direct: settings, onError, ...options }));
  await act(async () => void (await result.current.append('What time is it?')));
  return {
    text: result.current.messages.at(-1)!.content,
    errors: onError.mock.calls.map(([error]) => (error as Error).message),
    requests: backend.executeStream.mock.calls.length,
  };
}

describe('useChat with direct', () => {
  it.each([
    ['no setting', {}, {}],
    ['maxToolRounds: 0', { maxToolRounds: 0 }, {}],
    ['maxToolRoundtrips: 0', {}, { maxToolRoundtrips: 0 }],
  ])('answers a question without tools, %s', async (_, direct, options) => {
    expect(await ask(direct, options)).toEqual({ text: 'It is noon', errors: [], requests: 1 });
  });

  const onToolCall = () => Promise.resolve('noon');

  it('executes a tool and goes on, without a setting for the rounds', async () => {
    const seen = await ask({ tools, onToolCall, autoExecuteTools: true });
    expect(seen).toEqual({ text: 'It is noon', errors: [], requests: 2 });
  });

  it('does not execute a tool without autoExecuteTools', async () => {
    const execute = vi.fn(onToolCall);
    expect(await ask({ tools, onToolCall: execute })).toEqual({
      text: '',
      errors: [],
      requests: 1,
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['maxToolRounds', { maxToolRounds: 0 }, {}],
    ['maxToolRoundtrips', {}, { maxToolRoundtrips: 0 }],
  ])('executes no tool with %s: 0', async (_, direct, options) => {
    const execute = vi.fn(onToolCall);
    const seen = await ask(
      { tools, onToolCall: execute, autoExecuteTools: true, ...direct },
      options
    );
    expect(seen).toEqual({ text: '', errors: [], requests: 1 });
    expect(execute).not.toHaveBeenCalled();
  });

  it('maxToolRounds: 1 executes the tools once and gives the answer', async () => {
    const execute = vi.fn(onToolCall);
    const settings = { tools, onToolCall: execute, autoExecuteTools: true, maxToolRounds: 1 };
    expect(await ask(settings)).toEqual({ text: 'It is noon', errors: [], requests: 2 });
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([
    ['the default', {}, 10],
    ['maxToolRounds: 2', { maxToolRounds: 2 }, 2],
  ])('stops a model that calls tools without an end after %s', async (_, direct, rounds) => {
    const execute = vi.fn(onToolCall);
    const settings = { tools, onToolCall: execute, autoExecuteTools: true, ...direct };
    const { errors, requests } = await ask(settings, { forever: true });
    expect(errors).toEqual([`Max tool rounds (${rounds}) exceeded`]);
    // The results of each round are sent, and the tools of the last answer are not executed
    expect(requests).toBe(rounds + 1);
    expect(execute).toHaveBeenCalledTimes(rounds);
  });
});

describe.each([
  ['send()', (chat: Chat, text: string) => chat.send(text)],
  ['stream()', (chat: Chat, text: string) => chat.stream(text, { onChunk() {} })],
])('createChat() with %s', (_, ask) => {
  const create = (forever: boolean, maxToolRounds: number) => {
    const onToolCall = vi.fn(() => Promise.resolve('noon'));
    const backend = createBackend(forever);
    const settings = { backend, tools, onToolCall, autoExecuteTools: true, maxToolRounds };
    return { chat: createChat(settings), onToolCall };
  };

  it('sends the results of the only round', async () => {
    const { chat, onToolCall } = create(false, 1);
    expect(await ask(chat, 'What time is it?')).toMatchObject({ content: 'It is noon' });
    expect(onToolCall).toHaveBeenCalledOnce();
  });

  it('keeps no tool call without a result in the history when the rounds are used', async () => {
    const { chat, onToolCall } = create(true, 1);
    await expect(ask(chat, 'What time is it?')).rejects.toMatchObject({
      name: 'MaxToolRoundsError',
      message: 'Max tool rounds (1) exceeded',
      response: { toolCalls: [{ name: 'time' }] },
    });
    expect(onToolCall).toHaveBeenCalledOnce();
    expect(chat.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool']);
  });
});

it.each([0, NaN])(
  'createChat() with maxToolRounds: %s gives the tool calls back',
  async (maxToolRounds) => {
    const onToolCall = vi.fn();
    const chat = createChat({
      backend: createBackend(true),
      tools,
      onToolCall,
      autoExecuteTools: true,
      maxToolRounds,
    });
    const response = await chat.send('What time is it?');
    expect(response.toolCalls).toMatchObject([{ name: 'time' }]);
    expect(onToolCall).not.toHaveBeenCalled();
  }
);
