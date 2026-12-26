/**
 * The five stream-failure checks of #197, shared by the adapters that read an
 * OpenAI-style SSE body themselves (first written for xAI in
 * xai-stream-errors.test.ts).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const encoder = new TextEncoder();

/** Stream `frames` (one read each) through the adapter and collect every chunk. */
export async function runStream(backend: BackendAdapter, frames: string[]) {
  let i = 0;
  let released = 0;
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Map(),
    body: {
      getReader: () => ({
        read: async () =>
          i < frames.length
            ? { done: false, value: encoder.encode(frames[i++]!) }
            : { done: true, value: undefined },
        releaseLock: () => released++,
        cancel: async () => {},
      }),
    },
  }) as never;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const request = {
    messages: [{ role: 'user', content: 'hi' }],
    parameters: { model: 'test-model' },
    metadata: { requestId: 'req-197', timestamp: 0, provenance: {} },
  } as IRChatRequest;
  const chunks: IRStreamChunk[] = [];
  for await (const c of backend.executeStream(request)) chunks.push(c);
  return { chunks, warn, released };
}

export interface StreamFrames {
  /** A frame carrying `text`. */
  content: (text: string) => string;
  /** The frame that marks the answer complete with a normal stop. */
  finish: string;
}

export const openAIFrames: StreamFrames = {
  content: (t) => `data: {"choices":[{"delta":{"content":"${t}"},"index":0}]}\n\n`,
  finish: 'data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}]}\n\n',
};

export function describeStreamFailures(
  name: string,
  create: () => BackendAdapter,
  { content, finish }: StreamFrames = openAIFrames
): void {
  describe(`${name} executeStream in-stream failures (#197)`, () => {
    afterEach(() => vi.restoreAllMocks());

    it('surfaces an in-stream error event once with its message, and no done', async () => {
      const { chunks, released } = await runStream(create(), [
        content('Hel'),
        'data: {"error":{"message":"overloaded","type":"server_error"}}\n\n',
        content('lo'),
        finish,
        'data: [DONE]\n\n',
      ]);
      expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'error']);
      const last = chunks.at(-1)!;
      if (last.type === 'error') {
        expect(last.error.message).toContain('overloaded');
        expect(last.error.code).toBe('PROVIDER_ERROR');
        expect(last.error.details?.retryable).toBe(false);
      }
      expect(chunks.map((c) => c.sequence)).toEqual(chunks.map((_, i) => i));
      expect(released).toBe(1);
    });

    it('surfaces a malformed data line as STREAM_PARSE_ERROR', async () => {
      const { chunks } = await runStream(create(), [content('Hel'), 'data: {not json\n\n', finish]);
      expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'error']);
      const last = chunks.at(-1)!;
      if (last.type === 'error') expect(last.error.code).toBe('STREAM_PARSE_ERROR');
    });

    it.each([
      ['without [DONE]', []],
      ['with [DONE] but no finish reason', ['data: [DONE]\n\n']],
      ['in the middle of an event', ['data: {"cho']],
    ])('reports a body cut off %s as a retryable STREAM_INTERRUPTED', async (_, end) => {
      const { chunks } = await runStream(create(), [content('Hel'), content('lo'), ...end]);
      expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'content', 'error']);
      const last = chunks.at(-1)!;
      if (last.type === 'error') {
        expect(last.error.code).toBe('STREAM_INTERRUPTED');
        expect(last.error.details?.retryable).toBe(true);
        expect(last.error.details?.partialLength).toBe(5);
      }
    });

    it('a complete stream is unchanged: start, content, one done', async () => {
      const { chunks, warn } = await runStream(create(), [
        content('Hel'),
        content('lo'),
        finish,
        'data: [DONE]\n\n',
      ]);
      expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'content', 'done']);
      const done = chunks.at(-1)!;
      if (done.type === 'done') {
        expect(done.finishReason).toBe('stop');
        expect(done.message?.content).toBe('Hello');
      }
      expect(warn).not.toHaveBeenCalled();
    });

    it('completes without [DONE] or a last newline, and with a frame split across reads', async () => {
      const whole = content('Hello');
      const { chunks } = await runStream(create(), [
        whole.slice(0, 20),
        whole.slice(20),
        finish.trimEnd(),
      ]);
      expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    });
  });
}
