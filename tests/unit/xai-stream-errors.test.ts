/**
 * xAI SSE streaming, and the shared OpenAI-style SSE reader (#197).
 *
 * XAIBackendAdapter has its own executeStream (it does not extend
 * OpenAIBackendAdapter), so the #195 fix did not reach it. Before this change:
 *  1. an in-stream `data: {"error":{...}}` event was skipped;
 *  2. a malformed `data:` line was logged and skipped;
 *  3. a body that ended with no finish_reason ended the stream with no `done`
 *     and no `error`, so a cut answer looked like a short one.
 * Each case must now end with an `error` chunk, as on the OpenAI adapter.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  XAIBackendAdapter,
  readOpenAICompatSSE,
  streamFailureChunk,
  streamInterruptedFailure,
  type OpenAICompatSSEEvent,
} from '@johnhenry/aimatey-backend';
import type { IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const encoder = new TextEncoder();

function request(): IRChatRequest {
  return {
    messages: [{ role: 'user', content: 'hi' }],
    parameters: { model: 'test-model' },
    metadata: { requestId: 'req-197', timestamp: 0, provenance: {} },
  } as IRChatRequest;
}

function bodyOf(frames: string[], onRelease: () => void = () => {}) {
  let i = 0;
  return {
    getReader: () =>
      ({
        read: async () =>
          i < frames.length
            ? { done: false, value: encoder.encode(frames[i++]!) }
            : { done: true, value: undefined },
        releaseLock: onRelease,
        cancel: async () => {},
      }) as never,
  };
}

async function run(frames: string[]) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Map(),
    body: bodyOf(frames),
  }) as never;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const chunks: IRStreamChunk[] = [];
  for await (const c of new XAIBackendAdapter({ apiKey: 'k' }).executeStream(request())) {
    chunks.push(c);
  }
  return { chunks, warn };
}

const content = (t: string) => `data: {"choices":[{"delta":{"content":"${t}"},"index":0}]}\n\n`;
const finish = 'data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}]}\n\n';

afterEach(() => vi.restoreAllMocks());

describe('xAI executeStream in-stream failures (#197)', () => {
  it('surfaces an in-stream error event with its message, and no done', async () => {
    const { chunks } = await run([
      content('Hel'),
      'data: {"error":{"message":"overloaded","type":"server_error"}}\n\n',
      content('lo'),
      finish,
      'data: [DONE]\n\n',
    ]);
    const last = chunks.at(-1)!;
    expect(last.type).toBe('error');
    if (last.type === 'error') {
      expect(last.error.message).toContain('overloaded');
      expect(last.error.code).toBe('PROVIDER_ERROR');
      expect(last.error.details?.retryable).toBe(false);
    }
    expect(chunks.some((c) => c.type === 'done')).toBe(false);
    expect(chunks.map((c) => c.sequence)).toEqual(chunks.map((_, i) => i));
  });

  it('surfaces a malformed data line as STREAM_PARSE_ERROR', async () => {
    const { chunks } = await run([content('Hel'), 'data: {not json\n\n', finish]);
    const last = chunks.at(-1)!;
    expect(last.type).toBe('error');
    if (last.type === 'error') expect(last.error.code).toBe('STREAM_PARSE_ERROR');
    expect(chunks.some((c) => c.type === 'done')).toBe(false);
  });

  it('reports a body that ends without finish_reason as STREAM_INTERRUPTED', async () => {
    const { chunks } = await run([content('Hel'), content('lo')]);
    const last = chunks.at(-1)!;
    expect(last.type).toBe('error');
    if (last.type === 'error') {
      expect(last.error.code).toBe('STREAM_INTERRUPTED');
      expect(last.error.details?.retryable).toBe(true);
      expect(last.error.details?.partialLength).toBe(5);
    }
    expect(chunks.some((c) => c.type === 'done')).toBe(false);
  });

  it('a complete stream is unchanged: start, content, one done', async () => {
    const { chunks, warn } = await run([content('Hel'), content('lo'), finish, 'data: [DONE]\n\n']);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'content', 'done']);
    const done = chunks.at(-1)!;
    if (done.type === 'done') {
      expect(done.finishReason).toBe('stop');
      expect(done.message.content).toBe('Hello');
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('completes with finish_reason and no [DONE], and with a frame split across reads', async () => {
    const half = content('Hello');
    const { chunks } = await run([half.slice(0, 20), half.slice(20), finish.trimEnd()]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
  });
});

describe('readOpenAICompatSSE (#197)', () => {
  async function read(frames: string[], onRelease?: () => void) {
    const events: OpenAICompatSSEEvent[] = [];
    for await (const e of readOpenAICompatSSE(bodyOf(frames, onRelease), 'test')) events.push(e);
    return events;
  }

  it('yields data and done events, skips comments, event: lines and blank lines', async () => {
    const events = await read([
      ': keep-alive\n\nevent: message\ndata: {"a":1}\n\n',
      'data:{"a":2}\r\n\r\n',
      'data: [DONE]',
    ]);
    expect(events).toEqual([
      { type: 'data', value: { a: 1 }, raw: '{"a":1}' },
      { type: 'data', value: { a: 2 }, raw: '{"a":2}' },
      { type: 'done' },
    ]);
  });

  it('ends on the first malformed frame or error event', async () => {
    const bad = await read(['data: {"a":1}\n', 'data: {oops\n', 'data: {"a":3}\n']);
    expect(bad.map((e) => e.type)).toEqual(['data', 'failure']);
    expect(bad[1]).toMatchObject({ code: 'STREAM_PARSE_ERROR', details: { data: '{oops' } });

    const err = await read(['data: {"error":"quota"}\n', 'data: {"a":3}\n']);
    expect(err).toHaveLength(1);
    expect(err[0]).toMatchObject({ code: 'PROVIDER_ERROR', message: 'test stream error: quota' });

    const typed = await read(['data: {"error":{"message":"m","type":"t","code":"c"}}\n']);
    expect(typed[0]).toMatchObject({ details: { type: 't', code: 'c' } });
  });

  it('releases the reader when it finishes and when the consumer stops early', async () => {
    let released = 0;
    await read(['data: {"a":1}\n'], () => released++);
    expect(released).toBe(1);

    for await (const _ of readOpenAICompatSSE(
      bodyOf(['data: {"a":1}\n', 'data: {"a":2}\n'], () => released++),
      'test'
    )) {
      break;
    }
    expect(released).toBe(2);
  });

  it('builds the terminal chunk: only an interrupted stream is retryable', () => {
    const cut = streamFailureChunk(streamInterruptedFailure('xai', 12), 7);
    expect(cut).toEqual({
      type: 'error',
      sequence: 7,
      error: {
        code: 'STREAM_INTERRUPTED',
        message: 'xai stream ended before completion (no finish_reason)',
        details: { partialLength: 12, retryable: true, errorCode: 'STREAM_INTERRUPTED' },
      },
    });
    const parse = streamFailureChunk(
      { code: 'STREAM_PARSE_ERROR' as never, message: 'm', details: {} },
      0
    );
    expect(parse.type === 'error' && parse.error.details?.retryable).toBe(false);
  });
});
