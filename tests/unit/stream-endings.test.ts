/**
 * How a stream ends when the provider's body does not end as documented:
 * several choices, a connection that breaks late, a body that stops early.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  CohereBackendAdapter,
  GeminiBackendAdapter,
  OllamaBackendAdapter,
  OpenAIBackendAdapter,
  XAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const config = { apiKey: 'k' };
const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const sse = (value: unknown) => `data: ${line(value)}\n`;
const DONE = 'data: [DONE]\n\n';

/** A body that sends `text`, and then ends or breaks. */
const body = (text: string, breaks: boolean) =>
  new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode(text)),
    pull: (controller) => (breaks ? controller.error(new Error('reset')) : controller.close()),
  });

/** The chunks after `start`. */
async function run(backend: BackendAdapter, text: string, breaks = false) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body(text, breaks)));
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request)) {
    if (chunk.type !== 'start') chunks.push(chunk);
  }
  return chunks;
}

const types = (chunks: IRStreamChunk[]) => chunks.map((chunk) => chunk.type);
const interrupted = {
  type: 'error',
  error: { code: 'STREAM_INTERRUPTED', details: { retryable: true } },
};
const rejected = (message: string) => ({
  type: 'error',
  error: {
    code: 'PROVIDER_ERROR',
    message: expect.stringContaining(message),
    details: { retryable: false },
  },
});

afterEach(() => vi.restoreAllMocks());

const choice = (index: number, value: object) => sse({ choices: [{ index, delta: {}, ...value }] });
const text = (index: number) => choice(index, { delta: { content: 'Hi' } });
const finish = (index: number, reason: string) => choice(index, { finish_reason: reason });
const halfCall = (index: number) =>
  choice(index, {
    delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'pay', arguments: '{"a":' } }] },
  });

describe.each([
  ['OpenAI', () => new OpenAIBackendAdapter(config)],
  ['xAI', () => new XAIBackendAdapter(config)],
])('%s, half a tool call', (_, create) => {
  it.each([
    ['after it', finish(0, 'tool_calls') + finish(1, 'length')],
    ['before it', finish(1, 'length') + finish(0, 'tool_calls')],
  ])('is an error when only another choice was cut, %s', async (_when, end) => {
    const chunks = await run(create(), halfCall(0) + text(1) + end + DONE);
    expect(chunks.at(-1)).toMatchObject(interrupted);
  });

  it.each([
    ['after it', finish(0, 'length') + finish(1, 'stop')],
    ['before it', finish(1, 'stop') + finish(0, 'length')],
  ])('is no error when its own choice was cut, another one not, %s', async (_when, end) => {
    const chunks = await run(create(), text(0) + halfCall(0) + text(1) + end + DONE);
    expect(chunks.at(-1)).toMatchObject({ type: 'done' });
  });

  it.each(['length', 'content_filter'])('stays done after %s when it breaks', async (reason) => {
    const chunks = await run(create(), text(0) + halfCall(0) + finish(0, reason), true);
    expect(chunks.at(-1)).toMatchObject({
      type: 'done',
      finishReason: reason,
      message: { content: 'Hi' },
      interrupted: { code: 'STREAM_INTERRUPTED' },
    });
  });

  it('is an error after tool_calls when it breaks', async () => {
    const chunks = await run(create(), halfCall(0) + finish(0, 'tool_calls'), true);
    expect(chunks.at(-1)).toMatchObject(interrupted);
  });
});

it.each([
  ['MAX_TOKENS', { type: 'done', finishReason: 'length', message: { content: 'Hi' } }],
  ['TOOL_CALL', interrupted],
])('Cohere, half a tool call, breaks after %s', async (reason, expected) => {
  const chunks = await run(
    new CohereBackendAdapter(config),
    sse({ type: 'content-delta', index: 0, delta: { message: { content: { text: 'Hi' } } } }) +
      sse({
        type: 'tool-call-start',
        index: 0,
        delta: {
          message: { tool_calls: { id: 'c', function: { name: 'pay', arguments: '{"a":' } } },
        },
      }) +
      sse({ type: 'message-end', delta: { finish_reason: reason } }),
    true
  );
  expect(chunks.at(-1)).toMatchObject(expected);
});

/** Each adapter with a frame of text and the frames that complete the answer. */
const adapters: Array<[string, () => BackendAdapter, string, string]> = [
  [
    'Anthropic',
    () => new AnthropicBackendAdapter(config),
    sse({ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1 } } }) +
      sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } }),
    sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }) +
      sse({ type: 'message_stop' }),
  ],
  [
    'Gemini',
    () => new GeminiBackendAdapter(config),
    sse({ candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] } }] }),
    sse({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }] }),
  ],
  [
    'Ollama',
    () => new OllamaBackendAdapter({}),
    line({ message: { role: 'assistant', content: 'Hi' }, done: false }),
    line({ message: { role: 'assistant', content: '' }, done: true }),
  ],
];
const [anthropic, gemini, ollama] = adapters.map(([, create]) => create);
const [anthropicText, geminiText, ollamaText] = adapters.map(([, , start]) => start);

describe.each(adapters)('%s, when the body ends', (_, create, start, end) => {
  it('after the last event, ends in done once', async () => {
    expect(types(await run(create(), start + end))).toEqual(['content', 'done']);
  });

  it('after the last event without a newline, ends in done', async () => {
    expect(types(await run(create(), (start + end).trimEnd()))).toEqual(['content', 'done']);
  });

  it('before the last event, ends in an error that can be retried', async () => {
    const chunks = await run(create(), start);
    expect(types(chunks)).toEqual(['content', 'error']);
    expect(chunks.at(-1)).toMatchObject(interrupted);
  });

  it('without anything, ends in an error', async () => {
    expect(await run(create(), '')).toMatchObject([interrupted]);
  });

  it('in the middle of the last event, ends in an error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chunks = await run(create(), start + end.trimEnd().slice(0, -4));
    expect(types(chunks)).toEqual(['content', 'error']);
  });
});

describe('an error in the stream is the last chunk', () => {
  const overloaded = sse({ type: 'error', error: { type: 'overloaded_error', message: 'Busy' } });

  it.each([
    ['the answer goes on', overloaded + adapters[0]![3], false],
    ['a second one comes', overloaded + overloaded, false],
    ['the body ends', overloaded, false],
    ['the connection breaks', overloaded, true],
  ])('Anthropic, when %s', async (_when, rest, breaks) => {
    const chunks = await run(anthropic!(), anthropicText + rest, breaks);
    expect(types(chunks)).toEqual(['content', 'error']);
    expect(chunks.at(-1)).toMatchObject({
      error: { code: 'PROVIDER_ERROR', message: 'Busy', details: { type: 'overloaded_error' } },
    });
  });

  it('Gemini', async () => {
    const error = sse({ error: { code: 503, message: 'Busy', status: 'UNAVAILABLE' } });
    const chunks = await run(gemini!(), geminiText + error + geminiText);
    expect(types(chunks)).toEqual(['content', 'error']);
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      error: { code: 'PROVIDER_ERROR', details: { statusCode: 503, retryable: true } },
    });
  });

  it('Gemini, a blocked prompt', async () => {
    const chunks = await run(gemini!(), sse({ promptFeedback: { blockReason: 'SAFETY' } }));
    expect(chunks).toMatchObject([rejected('blocked the prompt: SAFETY')]);
  });

  it('Ollama', async () => {
    const chunks = await run(ollama!(), ollamaText + line({ error: 'runner stopped' }));
    expect(types(chunks)).toEqual(['content', 'error']);
    expect(chunks.at(-1)).toMatchObject(rejected('runner stopped'));
  });
});
