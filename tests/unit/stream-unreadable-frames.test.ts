/**
 * A stream frame that is not JSON ends the stream with an error, also in the
 * backends with a reader of their own (#445). Going on would hide that a part of
 * the answer is missing.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  OllamaBackendAdapter,
} from '@johnhenry/aimatey-backend';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { runStream } from './stream-failure-suite.js';

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const sse = (value: unknown) => `data: ${line(value)}\n`;
const config = { apiKey: 'my-provider-key-0123456789' };

interface Case {
  create: () => BackendAdapter;
  text: string;
  end: string[];
  bad: string;
  /** Lines that carry nothing. */
  idle: string[];
}

const cases: Record<string, Case> = {
  Anthropic: {
    create: () => new AnthropicBackendAdapter(config),
    text:
      sse({
        type: 'message_start',
        message: { id: 'm', model: 'x', usage: { input_tokens: 1, output_tokens: 0 } },
      }) +
      sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } }),
    end: [
      sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
      sse({ type: 'message_stop' }),
    ],
    bad: 'data: {"type":"content_block_del\n\n',
    idle: [
      ': ping\n\n',
      '\n',
      '\r\n',
      'data:\n\n',
      'event: ping\ndata: {"type":"ping"}\n\n',
      'data: [DONE]\n\n',
    ],
  },
  Gemini: {
    create: () => new GeminiBackendAdapter(config),
    text: sse({ candidates: [{ content: { parts: [{ text: 'Hi' }] } }] }),
    end: [sse({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] })],
    bad: 'data: {"candidates":[{"cont\n\n',
    idle: [': ping\n\n', '\n', '\r\n', 'data:\n\n', 'data: [DONE]\n\n'],
  },
  Ollama: {
    create: () => new OllamaBackendAdapter({}),
    text: line({ message: { role: 'assistant', content: 'Hi' }, done: false }),
    end: [line({ message: { role: 'assistant', content: '' }, done: true })],
    bad: '{"message":{"cont\n',
    idle: [': ping\n', '\n', '\r\n', '[DONE]\n', 'data: [DONE]\r\n'],
  },
  'Bedrock, with lines of JSON': {
    create: () => new AWSBedrockBackendAdapter({ awsAccessKeyId: 'a', awsSecretAccessKey: 's' }),
    text: line({ contentBlockDelta: { delta: { text: 'Hi' } } }),
    end: [
      line({ messageStop: { stopReason: 'end_turn' } }),
      line({ metadata: { usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } }),
    ],
    bad: '{"contentBlockDelta":{"del\n',
    idle: [': ping\n', '\n', '\r\n', '[DONE]\n', 'data: [DONE]\r\n'],
  },
};

afterEach(() => vi.restoreAllMocks());

describe.each(Object.entries(cases))('%s', (_, { create, text, end, bad, idle }) => {
  it('a frame that is not JSON ends the stream with STREAM_PARSE_ERROR', async () => {
    const { chunks, warn } = await runStream(create(), [text, bad, text, ...end]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'error']);
    expect(chunks.at(-1)).toMatchObject({
      error: {
        code: 'STREAM_PARSE_ERROR',
        message: expect.stringContaining('Failed to parse stream chunk from'),
        details: { retryable: false, data: bad.replace(/^data: /, '').trim() },
      },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('comments and empty lines are skipped', async () => {
    const { chunks, warn } = await runStream(create(), [...idle, text, ...idle, ...end]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a line with null is left out', async () => {
    const empty = bad.startsWith('data:') ? 'data: null\n\n' : 'null\n';
    const { chunks } = await runStream(create(), [text, empty, ...end]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
  });

  it('a body that ends inside a frame was interrupted, and can be retried', async () => {
    const { chunks } = await runStream(create(), [text, bad.trimEnd()]);
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      error: { code: 'STREAM_INTERRUPTED', details: { retryable: true } },
    });
  });

  it('after the end of the answer it changes nothing', async () => {
    const { chunks } = await runStream(create(), [text, ...end, bad]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
  });
});

it('the error does not repeat the key', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(`data: bad ${config.apiKey}\n\n`, { status: 200 })
  );
  const chunks: unknown[] = [];
  for await (const chunk of new GeminiBackendAdapter(config).executeStream({
    messages: [{ role: 'user', content: 'hi' }],
    parameters: { model: 'm' },
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  })) {
    chunks.push(chunk);
  }
  expect(chunks.at(-1)).toMatchObject({ error: { code: 'STREAM_PARSE_ERROR' } });
  expect(JSON.stringify(chunks)).not.toContain(config.apiKey);
});

it.each(['[DONE]', 'data: [DONE]'])(
  'Bedrock: %s right after the stop reason leaves the answer complete',
  async (marker) => {
    const { create, text, end } = cases['Bedrock, with lines of JSON']!;
    for (const lines of [`${marker}\n`, marker]) {
      const { chunks } = await runStream(create(), [text, end[0]!, lines]);
      expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
      expect(chunks.at(-1)).not.toHaveProperty('interrupted');
    }
  }
);
