// @vitest-environment jsdom
/**
 * stop(), a new start and an unmount end what useStream and useAssistant run (#482).
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAssistant, useStream } from '@johnhenry/aimatey-react-hooks';

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));

/** A source that is fed by hand, once as a ReadableStream and once as an async iterable. */
function readable() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c), cancel });
  const quietly = (run: () => void) => {
    try {
      run();
    } catch {
      // Cancelled streams take nothing more
    }
  };
  return {
    cancel,
    send: (text: string) => quietly(() => controller.enqueue(new TextEncoder().encode(text))),
    close: () => quietly(() => controller.close()),
    fail: (error: Error) => quietly(() => controller.error(error)),
    start: (hook: ReturnType<typeof useStream>) => hook.startReadableStream(stream),
  };
}

function iterable() {
  const waiting: Array<PromiseWithResolvers<IteratorResult<string>>> = [];
  const cancel = vi.fn();
  const source: AsyncIterable<string> = {
    [Symbol.asyncIterator]: () => ({
      next() {
        const next = Promise.withResolvers<IteratorResult<string>>();
        waiting.push(next);
        return next.promise;
      },
      async return() {
        cancel();
        return { done: true, value: undefined };
      },
    }),
  };
  return {
    cancel,
    send: (value: string) => waiting.shift()?.resolve({ done: false, value }),
    close: () => waiting.shift()?.resolve({ done: true, value: undefined }),
    fail: (error: Error) => waiting.shift()?.reject(error),
    start: (hook: ReturnType<typeof useStream>) => hook.startAsyncIterable(source),
  };
}

afterEach(() => void vi.restoreAllMocks());

describe.each([
  ['a ReadableStream', readable],
  ['an async iterable', iterable],
])('useStream with %s', (_, create) => {
  function setup() {
    const calls = { onChunk: vi.fn(), onComplete: vi.fn(), onError: vi.fn() };
    return { ...renderHook(() => useStream(calls)), ...calls };
  }

  it('reads to the end', async () => {
    const { result, onChunk, onComplete } = setup();
    const source = create();
    let text: Promise<string>;
    act(() => void (text = source.start(result.current)));
    expect(result.current.isStreaming).toBe(true);
    source.send('one ');
    await settle();
    source.send('two');
    await settle();
    source.close();
    await settle();

    expect(await text!).toBe('one two');
    expect(result.current).toMatchObject({ text: 'one two', isStreaming: false });
    expect(onChunk.mock.calls).toEqual([['one '], ['two']]);
    expect(onComplete.mock.calls).toEqual([['one two']]);
  });

  it('stop() cancels the source while it waits, and keeps the text', async () => {
    const { result, onComplete, onError } = setup();
    const source = create();
    let text: Promise<string>;
    act(() => void (text = source.start(result.current)));
    source.send('one');
    await settle();
    act(() => result.current.stop());

    expect(await text!).toBe('one');
    expect(source.cancel).toHaveBeenCalledOnce();
    source.send('two');
    await settle();
    expect(result.current).toMatchObject({ text: 'one', isStreaming: false, error: undefined });
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('stop() from onChunk stops it too', async () => {
    const { result } = renderHook(() => useStream({ onChunk: () => result.current.stop() }));
    const source = create();
    act(() => void source.start(result.current));
    source.send('one');
    await settle();
    expect(source.cancel).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({ text: 'one', isStreaming: false });
  });

  it.each([true, false])(
    'a new stream is not changed by the old one (stop(): %s)',
    async (stop) => {
      const { result } = setup();
      const [first, second] = [create(), create()];
      act(() => void first.start(result.current));
      await settle();
      act(() => {
        if (stop) {
          result.current.stop();
        }
        void second.start(result.current);
      });
      first.send('old');
      first.close();
      await settle();
      expect(first.cancel).toHaveBeenCalledOnce();
      expect(result.current).toMatchObject({ text: '', isStreaming: true });

      second.send('new');
      await settle();
      expect(result.current.text).toBe('new');
      act(() => result.current.stop());
      expect(second.cancel).toHaveBeenCalledOnce();
    }
  );

  it('reset() during a stream leaves the initial text', async () => {
    const { result } = renderHook(() => useStream({ initialText: 'initial' }));
    const source = create();
    act(() => void source.start(result.current));
    source.send('one');
    await settle();
    act(() => result.current.reset());
    source.send('two');
    await settle();
    expect(result.current).toMatchObject({ text: 'initial', isStreaming: false });
  });

  it('an unmount ends it, also when the stream starts after it', async () => {
    const { result, unmount, onChunk, onComplete } = setup();
    const [running, late] = [create(), create()];
    act(() => void running.start(result.current));
    await settle();
    unmount();
    void late.start(result.current);
    for (const source of [running, late]) {
      source.send('one');
      source.close();
    }
    await settle();
    expect(running.cancel).toHaveBeenCalledOnce();
    expect(late.cancel).toHaveBeenCalledOnce();
    expect(onChunk).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('reports an error of the source', async () => {
    const { result, onComplete, onError } = setup();
    const source = create();
    let failed: Promise<unknown>;
    act(() => void (failed = source.start(result.current).catch((error) => error)));
    source.fail(new Error('broken'));
    await settle();
    expect(await failed!).toEqual(new Error('broken'));
    expect(result.current).toMatchObject({ isStreaming: false, error: new Error('broken') });
    expect(onError).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();
  });
});

it('startStream calls the callbacks of the latest render', async () => {
  const [first, latest] = [vi.fn(), vi.fn()];
  const { result, rerender } = renderHook((onComplete) => useStream({ onComplete }), {
    initialProps: first,
  });
  rerender(latest);
  await act(async () => void (await result.current.startStream(new Response('text'))));
  expect(first).not.toHaveBeenCalled();
  expect(latest.mock.calls).toEqual([['text']]);
});

describe('useAssistant', () => {
  /** Requests that answer by hand, and end when they are aborted. */
  function requests() {
    const made: Array<{ signal: AbortSignal; answer: (content: string) => void }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      const { promise, resolve, reject } = Promise.withResolvers<Response>();
      const signal = init!.signal!;
      signal.addEventListener('abort', () => reject(signal.reason));
      made.push({ signal, answer: (content) => resolve(Response.json({ message: { content } })) });
      return promise;
    });
    return made;
  }

  it('stop() works for a message sent right after another stop()', async () => {
    const made = requests();
    const onStatus = vi.fn();
    const { result } = renderHook(() => useAssistant({ onStatus }));
    act(() => void result.current.append('one'));
    await settle();
    act(() => {
      result.current.stop();
      void result.current.append('two');
    });
    await settle();
    expect(result.current.status).toBe('in_progress');
    act(() => result.current.stop());
    await settle();

    expect(made.map(({ signal }) => signal.aborted)).toEqual([true, true]);
    expect(result.current).toMatchObject({ status: 'cancelled', error: undefined });
    expect(onStatus.mock.calls.flat()).toEqual([
      'in_progress',
      'cancelled',
      'in_progress',
      'cancelled',
    ]);
  });

  it('an answer that comes with stop() is not shown', async () => {
    const made = requests();
    const { result } = renderHook(() => useAssistant());
    act(() => void result.current.append('one'));
    made[0]!.answer('late');
    act(() => result.current.stop());
    await settle();
    expect(result.current.messages.map(({ content }) => content)).toEqual(['one']);
    expect(result.current.status).toBe('cancelled');
  });

  it('stop() after the end changes nothing', async () => {
    const made = requests();
    const { result } = renderHook(() => useAssistant());
    act(() => void result.current.append('one'));
    made[0]!.answer('answer');
    await settle();
    act(() => result.current.stop());
    expect(result.current.status).toBe('completed');
    expect(result.current.messages.map(({ content }) => content)).toEqual(['one', 'answer']);
  });

  it('an unmount ends the request, without a status', async () => {
    const made = requests();
    const onStatus = vi.fn();
    const { result, unmount } = renderHook(() => useAssistant({ onStatus }));
    act(() => void result.current.append('one'));
    await settle();
    unmount();
    await settle();
    expect(made[0]!.signal.aborted).toBe(true);
    expect(onStatus.mock.calls.flat()).toEqual(['in_progress']);
  });
});
