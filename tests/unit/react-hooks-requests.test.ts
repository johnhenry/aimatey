// @vitest-environment jsdom
/**
 * The requests of useChat, useCompletion and useObject do not change each other's state,
 * end with the component, and are over at `[DONE]` (#471).
 */

import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChat, useCompletion, useObject } from '@johnhenry/aimatey-react-core';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';

interface Answer {
  send: (text: string) => void;
  close: () => void;
  /** Whether the client ended the request. */
  aborted: () => boolean;
}

/** The answers of the server, one for each request. */
let answers: Answer[];
const encoder = new TextEncoder();

beforeEach(() => {
  answers = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    const signal = init!.signal!;
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
    signal.addEventListener('abort', () => controller.error(signal.reason));
    answers.push({
      send: (text) => controller.enqueue(encoder.encode(text)),
      close: () => controller.close(),
      aborted: () => signal.aborted,
    });
    return Promise.resolve(new Response(body));
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
/** The texts are JSON, so that useObject reads them too. */
const text = (value: string) =>
  event({ choices: [{ delta: { content: JSON.stringify({ value }) } }] });

type Callbacks = { onFinish: () => void; onError: () => void };

const hooks: Record<
  string,
  (callbacks: Callbacks) => {
    ask: () => void;
    stop: () => void;
    isLoading: boolean;
    shown: () => string;
  }
> = {
  useChat(callbacks) {
    const chat = useChat(callbacks);
    return {
      ...chat,
      ask: () => void chat.append('hi'),
      shown: () => chat.messages.at(-1)!.content,
    };
  },
  useCompletion(callbacks) {
    const { complete, completion, ...rest } = useCompletion(callbacks);
    return { ...rest, ask: () => void complete('hi'), shown: () => completion };
  },
  useObject(callbacks) {
    const { submit, object, ...rest } = useObject(callbacks);
    return { ...rest, ask: () => submit('hi'), shown: () => JSON.stringify(object) };
  },
};

describe.each(Object.keys(hooks))('%s', (name) => {
  const start = (options = {}) => {
    const callbacks = { onFinish: vi.fn(), onError: vi.fn() };
    const hook = renderHook(() => hooks[name]!(callbacks), options);
    return { ...hook, ...callbacks };
  };

  it('stop() and at once a new request', async () => {
    const { result, onFinish, onError } = start();
    act(() => result.current.ask());
    await settle();
    answers[0]!.send(text('old'));
    await settle();

    act(() => {
      result.current.stop();
      result.current.ask();
    });
    await settle();
    expect(answers.map((answer) => answer.aborted())).toEqual([true, false]);
    expect(result.current.isLoading).toBe(true);

    answers[1]!.send(text('new'));
    await settle();
    expect(result.current.shown()).toBe('{"value":"new"}');

    act(() => result.current.stop());
    expect(result.current.isLoading).toBe(false);
    await settle();
    expect(answers[1]!.aborted()).toBe(true);
    expect(onFinish).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('a text that arrived just before stop() does not show up later', async () => {
    const { result } = start();
    act(() => result.current.ask());
    await settle();
    answers[0]!.send(text('old'));
    act(() => {
      result.current.stop();
      result.current.ask();
    });
    await settle();
    answers[1]!.send(text('new'));
    await settle();
    expect(result.current.shown()).toBe('{"value":"new"}');
  });

  it('loads until the last of two requests is over', async () => {
    const { result } = start();
    act(() => result.current.ask());
    act(() => result.current.ask());
    await settle();
    answers[0]!.close();
    await settle();
    expect(result.current.isLoading).toBe(true);
    answers[1]!.close();
    await settle();
    expect(result.current.isLoading).toBe(false);
  });

  it('an unmount ends the request, and no callback comes', async () => {
    const { result, unmount, onFinish, onError } = start();
    act(() => result.current.ask());
    await settle();
    answers[0]!.send(text('a'));
    await settle();
    unmount();
    expect(answers[0]!.aborted()).toBe(true);
    await settle();
    expect(onFinish).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('works in StrictMode, which mounts twice', async () => {
    const { result, onFinish } = start({ wrapper: StrictMode });
    act(() => result.current.ask());
    await settle();
    expect(result.current.isLoading).toBe(true);
    answers[0]!.send(text('a'));
    answers[0]!.close();
    await settle();
    expect(result.current.isLoading).toBe(false);
    expect(onFinish).toHaveBeenCalledOnce();
  });

  it('[DONE] ends the answer, and an open connection a second later', async () => {
    vi.useFakeTimers();
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const { result, onFinish, onError } = start();
    act(() => result.current.ask());
    await wait(1);
    answers[0]!.send(text('a') + 'data: [DONE]\n\n');
    await wait(1);
    expect(onFinish).toHaveBeenCalledOnce();
    expect(result.current.isLoading).toBe(false);
    expect(answers[0]!.aborted()).toBe(false);
    await wait(1000);
    expect(answers[0]!.aborted()).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not end a connection that the server closes after [DONE]', async () => {
    vi.useFakeTimers();
    const { result } = start();
    act(() => result.current.ask());
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    answers[0]!.send(text('a') + 'data: [DONE]\n\n');
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    answers[0]!.close();
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    expect(answers[0]!.aborted()).toBe(false);
  });
});

describe('useChat with a backend of its own', () => {
  it('a request that was stopped does not get into the next one', async () => {
    const requests: IRChatRequest[] = [];
    const waiting: Array<() => void> = [];
    // It ignores the signal, and gives its text only after the next request has started.
    const backend = {
      metadata: { name: 'b', version: '1', provider: 'b', capabilities: { streaming: true } },
      async *executeStream(request: IRChatRequest) {
        const number = requests.push(structuredClone(request));
        await new Promise<void>((resolve) => waiting.push(resolve));
        const delta = `answer ${number}`;
        yield { type: 'content', sequence: 0, delta, role: 'assistant' };
        yield { type: 'done', sequence: 1, finishReason: 'stop' };
      },
    } as unknown as BackendAdapter;
    const direct = { backend, maxToolRounds: 1 };
    const onFinish = vi.fn();
    const { result } = renderHook(() => useChat({ direct, onFinish }));

    act(() => void result.current.append('one'));
    await settle();
    act(() => result.current.stop());
    expect(result.current.isLoading).toBe(false);
    act(() => void result.current.append('two'));
    await settle();
    waiting[0]!();
    await settle();
    expect(result.current.isLoading).toBe(true);
    waiting[1]!();
    await settle();

    expect(onFinish.mock.calls.map(([message]) => message.content)).toEqual(['answer 2']);
    expect(result.current.messages.map((message) => message.content)).toEqual([
      'one',
      '',
      'two',
      'answer 2',
    ]);
    expect(result.current.isLoading).toBe(false);
  });
});
