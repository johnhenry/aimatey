/**
 * What a provider says about a failure is not lost: finish reasons that mean a
 * failure are not `stop` (#369), and overload or a rate limit that is reported
 * inside a stream can be retried like the same HTTP status (#377).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  OllamaBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
  ReplicateBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { createCachingMiddleware, createRetryMiddleware } from '@johnhenry/aimatey-middleware';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const KEY = 'my-provider-key-0123456789';
const config = { apiKey: KEY };
const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const sse = (value: unknown) => `data: ${line(value)}\n`;

/** Answers each request with the next body, and returns the mock. */
const replies = (...bodies: Array<string | object>) => {
  const mock = vi.spyOn(globalThis, 'fetch');
  for (const body of bodies) {
    mock.mockResolvedValueOnce(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 })
    );
  }
  return mock;
};

async function lastChunk(backend: BackendAdapter, body: string) {
  replies(body);
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request)) chunks.push(chunk);
  expect(chunks.filter(({ type }) => type === 'done' || type === 'error')).toHaveLength(1);
  return chunks.at(-1);
}

afterEach(() => vi.restoreAllMocks());

const anthropicText =
  sse({ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1 } } }) +
  sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } });
const anthropicEnd = (stop_reason: string) =>
  sse({ type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 1 } }) +
  sse({ type: 'message_stop' });
const geminiAnswer = (finishReason?: string) => ({
  candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason }],
});

/** Each adapter with the bodies of an answer with a finish reason, and what the reasons mean. */
const adapters: Array<
  [
    string,
    () => BackendAdapter,
    (reason: string) => string,
    (reason: string) => object,
    Record<string, string[]>,
  ]
> = [
  [
    'Gemini',
    () => new GeminiBackendAdapter(config),
    (reason) => sse(geminiAnswer(reason)),
    geminiAnswer,
    {
      stop: ['STOP', 'OTHER', 'A_NEW_REASON'],
      length: ['MAX_TOKENS', 'CONTINUATION'],
      content_filter: [
        'SAFETY',
        'RECITATION',
        'LANGUAGE',
        'BLOCKLIST',
        'PROHIBITED_CONTENT',
        'SPII',
      ],
      error: ['MALFORMED_FUNCTION_CALL', 'MALFORMED_RESPONSE', 'TOO_MANY_TOOL_CALLS'],
    },
  ],
  [
    'Anthropic',
    () => new AnthropicBackendAdapter(config),
    (reason) => anthropicText + anthropicEnd(reason),
    (stop_reason) => ({
      id: 'm',
      content: [{ type: 'text', text: 'Hi' }],
      stop_reason,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    {
      stop: ['end_turn', 'stop_sequence', 'pause_turn', 'a_new_reason'],
      length: ['max_tokens', 'model_context_window_exceeded'],
      content_filter: ['refusal'],
      error: ['schema_enforcement_failed'],
    },
  ],
  [
    'Bedrock',
    () => new AWSBedrockBackendAdapter({ region: 'us-east-1' } as never),
    (stopReason) =>
      line({ contentBlockDelta: { delta: { text: 'Hi' }, contentBlockIndex: 0 } }) +
      line({ messageStop: { stopReason } }),
    (stopReason) => ({
      output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
      stopReason,
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    }),
    {
      stop: ['end_turn', 'stop_sequence', 'a_new_reason'],
      length: ['max_tokens', 'model_context_window_exceeded'],
      content_filter: ['content_filtered', 'guardrail_intervened'],
      error: ['malformed_model_output', 'malformed_tool_use'],
    },
  ],
  [
    'Ollama',
    () => new OllamaBackendAdapter({}),
    (done_reason) =>
      line({ message: { role: 'assistant', content: 'Hi' }, done: true, done_reason }),
    (done_reason) => ({ message: { role: 'assistant', content: 'Hi' }, done: true, done_reason }),
    { stop: ['stop', 'load', 'unload'], length: ['length'] },
  ],
];

describe.each(adapters)('%s, finish reasons', (_, create, stream, response, reasons) => {
  const cases = Object.entries(reasons).flatMap(([ir, all]) => all.map((r) => [r, ir] as const));

  it.each(cases)('%s in a response is %s', async (reason, expected) => {
    replies(response(reason));
    expect(await create().execute(request)).toMatchObject({
      finishReason: expected,
      message: { content: 'Hi' },
    });
  });

  it.each(cases)('%s in a stream is %s', async (reason, expected) => {
    expect(await lastChunk(create(), stream(reason))).toMatchObject(
      expected === 'error'
        ? {
            type: 'error',
            error: {
              code: 'STREAM_INTERRUPTED',
              message: expect.stringContaining(`"${reason}"`),
              details: { retryable: true, partialLength: 2 },
            },
          }
        : { type: 'done', finishReason: expected }
    );
  });
});

it.each(['MISSING_THOUGHT_SIGNATURE', 'UNEXPECTED_TOOL_CALL'])(
  'Gemini: %s, which the same request has again, cannot be retried',
  async (reason) => {
    expect(
      await lastChunk(new GeminiBackendAdapter(config), sse(geminiAnswer(reason)))
    ).toMatchObject({
      type: 'error',
      error: { code: 'PROVIDER_ERROR', details: { retryable: false } },
    });
  }
);

it('Gemini: execute() names the reason of a blocked prompt', async () => {
  replies({ promptFeedback: { blockReason: 'SAFETY' } });
  await expect(new GeminiBackendAdapter(config).execute(request)).rejects.toMatchObject({
    message: expect.stringContaining('blocked the prompt: SAFETY'),
    isRetryable: false,
  });
});

it('Ollama: an answer with tool calls that the token limit cut is length', async () => {
  const tool_calls = [{ function: { name: 'pay', arguments: { a: 1 } } }];
  const answer = { message: { role: 'assistant', content: '', tool_calls }, done: true };
  const backend = new OllamaBackendAdapter({});
  for (const [done_reason, finishReason] of [
    ['length', 'length'],
    ['stop', 'tool_calls'],
  ]) {
    expect(await lastChunk(backend, line({ ...answer, done_reason }))).toMatchObject({
      finishReason,
    });
  }
});

it.each([
  ['canceled', 'cancelled'],
  ['aborted', 'cancelled'],
  ['succeeded', 'stop'],
])('Replicate: a prediction that is %s is %s', async (status, finishReason) => {
  const mock = replies({ id: 'p', status, output: 'Hi', urls: { get: 'https://x.test' } });
  const result = await new ReplicateBackendAdapter(config).execute(request);
  expect(result.finishReason).toBe(finishReason);
  expect(mock).toHaveBeenCalledTimes(1);
});

it('Anthropic clients see a filtered answer as a refusal', async () => {
  const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(config));
  const body = { model: 'm', max_tokens: 9, messages: [{ role: 'user' as const, content: 'hi' }] };
  replies(adapters[1]![3]('refusal'), adapters[1]![2]('refusal'));

  expect(await bridge.chat(body)).toMatchObject({ stop_reason: 'refusal' });
  const events: unknown[] = [];
  for await (const event of bridge.chatStream(body)) events.push(event);
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'message_delta', delta: { stop_reason: 'refusal' } })
  );
});

it.each([
  ['error', 'MALFORMED_RESPONSE', 2],
  ['stop', 'STOP', 1],
])('the cache does not serve an answer with %s again', async (_, reason, calls) => {
  const mock = replies(geminiAnswer(reason), geminiAnswer(reason));
  const bridge = new Bridge(new OpenAIFrontendAdapter(), new GeminiBackendAdapter(config));
  bridge.use(createCachingMiddleware({ unidentified: 'share' }));
  const body = { model: 'm', messages: [{ role: 'user' as const, content: 'hi' }] };
  await bridge.chat(body);
  await bridge.chat(body);
  expect(mock).toHaveBeenCalledTimes(calls);
});

const gemini = () => new GeminiBackendAdapter(config);
const anthropic = () => new AnthropicBackendAdapter(config);
const openai = () => new OpenAIBackendAdapter(config);
const openrouter = () => new OpenRouterBackendAdapter(config);
const event = (code: unknown) => sse({ error: { code, message: 'Busy' } });
const anthropicError = (type: string) => sse({ type: 'error', error: { type, message: 'Busy' } });
const openaiText = sse({ choices: [{ index: 0, delta: { content: 'Hi' } }] });
const openaiEnd = `${sse({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}data: [DONE]\n\n`;

describe('an error inside a stream', () => {
  it.each<[string, () => BackendAdapter, string, number | undefined, boolean]>([
    ['Gemini 429', gemini, event(429), 429, true],
    ['Gemini 503', gemini, event(503), 503, true],
    ['Gemini 408', gemini, event(408), 408, true],
    ['Gemini 400', gemini, event(400), 400, false],
    [
      'Gemini 400 over several lines',
      gemini,
      JSON.stringify({ error: { code: 400, message: 'Busy' } }, null, 2),
      400,
      false,
    ],
    ['OpenAI 429', openai, event(429), 429, true],
    ['OpenRouter 502', openrouter, event(502), 502, true],
    ['OpenAI 401', openai, event(401), 401, false],
    ['OpenAI, a code that is no status', openai, event('bad'), undefined, false],
    ['OpenAI, a number that is no status', openai, event(1), undefined, false],
    ['Anthropic overloaded_error', anthropic, anthropicError('overloaded_error'), 529, true],
    ['Anthropic rate_limit_error', anthropic, anthropicError('rate_limit_error'), 429, true],
    ['Anthropic api_error', anthropic, anthropicError('api_error'), 500, true],
    ['Anthropic invalid request', anthropic, anthropicError('invalid_request_error'), 400, false],
    ['Anthropic, a new type', anthropic, anthropicError('new_error'), undefined, false],
  ])('%s is classified like the HTTP status', async (_, create, body, statusCode, retryable) => {
    const chunk = await lastChunk(create(), body);
    const { code, message, details } = (chunk as Extract<IRStreamChunk, { type: 'error' }>).error;
    expect(message).toContain('Busy');
    expect(details?.statusCode).toBe(statusCode);
    expect(details?.retryable ?? false).toBe(retryable);
    const codes: Record<number, string> = {
      400: 'INVALID_REQUEST',
      401: 'INVALID_API_KEY',
      429: 'RATE_LIMIT_EXCEEDED',
    };
    expect(code).toBe(codes[statusCode ?? 0] ?? 'PROVIDER_ERROR');
    expect(details?.errorCode).toBe(code);
  });

  const good = { gemini: sse(geminiAnswer('STOP')), openai: openaiText + openaiEnd };
  const cases: Array<[string, () => BackendAdapter, string, string, string]> = [
    ['Gemini', gemini, sse(geminiAnswer()), event(503), good.gemini],
    ['OpenAI', openai, openaiText, event(503), good.openai],
    [
      'Anthropic',
      anthropic,
      anthropicText,
      anthropicError('overloaded_error'),
      anthropicText + anthropicEnd('end_turn'),
    ],
  ];

  const run = async (create: () => BackendAdapter) => {
    const bridge = new Bridge(new OpenAIFrontendAdapter(), create());
    bridge.use(createRetryMiddleware({ initialDelay: 1 }));
    let text = '';
    let failed = false;
    for await (const chunk of bridge.chatStream({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
    }) as AsyncIterable<{ error?: unknown; choices?: Array<{ delta: { content?: string } }> }>) {
      text += chunk.choices?.[0]?.delta.content ?? '';
      failed ||= chunk.error !== undefined;
    }
    return { text, failed };
  };

  it.each(cases)('%s: is retried before any text', async (_, create, _text, error, answer) => {
    const mock = replies(error, answer);
    expect(await run(create)).toEqual({ text: 'Hi', failed: false });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it.each(cases)('%s: is never retried after text', async (_, create, text, error, answer) => {
    const mock = replies(text + error, answer);
    expect(await run(create)).toEqual({ text: 'Hi', failed: true });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => BackendAdapter, string, string]>([
    ['Gemini without a message', gemini, sse({ error: {} }), 'stream error: {}'],
    ['Gemini with a status', gemini, sse({ error: { status: 'INTERNAL' } }), 'error: INTERNAL'],
    ['Gemini without data:', gemini, line({ error: { code: 503, message: 'Busy' } }), 'Busy'],
    [
      'Gemini without data:, over several lines',
      gemini,
      JSON.stringify({ error: { code: 503, message: 'Busy', details: [{ a: {} }] } }, null, 2),
      'Busy',
    ],
    [
      'Gemini without data:, after lines that look like JSON',
      gemini,
      `[junk\n{\n[1]\n{"error": junk\n${JSON.stringify({ error: { message: 'Busy' } }, null, 2)}`,
      'Busy',
    ],
    [
      'Gemini without data:, when error is not the first key',
      gemini,
      line({ id: 1, error: { message: 'Busy' } }),
      'Busy',
    ],
    [
      'Gemini without data:, when error is not the first key, over several lines',
      gemini,
      JSON.stringify({ meta: { id: 1 }, list: [{}], error: { message: 'Busy' } }, null, 2),
      'Busy',
    ],
    [
      'Gemini without data:, as an array element with a comma after it',
      gemini,
      `[${line({ error: { message: 'Busy' } }).trimEnd()},\n{}]`,
      'Busy',
    ],
    [
      'Gemini without data:, as a later element of an array',
      gemini,
      `[{\n  "candidates": []\n}\n,\n${JSON.stringify({ error: { message: 'Busy' } }, null, 2)}\n,\n{}]`,
      'Busy',
    ],
    [
      'Gemini without data:, as the first of several elements in an indented array',
      gemini,
      JSON.stringify([{ error: { message: 'Busy' } }, { a: 1 }], null, 2),
      'Busy',
    ],
    [
      'Gemini without data:, as one of several elements in one line',
      gemini,
      line([{ a: 1 }, { error: { message: 'Busy' } }]),
      'Busy',
    ],
    [
      'Gemini without data:, in an array in one line',
      gemini,
      line([{ error: { message: 'Busy' } }]),
      'Busy',
    ],
    [
      'Gemini without data:, in an array',
      gemini,
      `${JSON.stringify([{ error: { code: 503, message: 'Busy' } }], null, 2)}\r\n`,
      'Busy',
    ],
    [
      'Ollama as an object',
      () => new OllamaBackendAdapter({}),
      line({ error: { message: 'Busy' } }),
      'stream error: Busy',
    ],
  ])('%s keeps what the provider said', async (_, create, body, message) => {
    expect(await lastChunk(create(), body)).toMatchObject({
      type: 'error',
      error: { message: expect.stringContaining(message) },
    });
  });
});

it.each<[string, () => BackendAdapter, string]>([
  ['Gemini error', gemini, sse({ error: { code: 503, message: `bad ${KEY}` } })],
  ['Gemini status', gemini, sse({ error: { status: KEY } })],
  ['Gemini plain error', gemini, line({ error: { message: `bad ${KEY}` } })],
  [
    'Anthropic error',
    anthropic,
    sse({ type: 'error', error: { type: 'api_error', message: KEY } }),
  ],
  ['OpenAI error', openai, sse({ error: { code: 503, type: KEY, message: KEY } })],
  [
    'Ollama error',
    () => new OllamaBackendAdapter({ headers: { Authorization: `Bearer ${KEY}` } }),
    line({ error: { message: `bad ${KEY}` } }),
  ],
])('%s: a key that the provider repeats is not in the chunk', async (_, create, body) => {
  const chunk = await lastChunk(create(), body);
  expect(chunk).toMatchObject({ type: 'error' });
  expect(JSON.stringify(chunk)).not.toContain(KEY);
});

it.each([
  ['closed arrays', '{"error":[\n', '[\n', ']\n'],
  ['objects', '', '{"a":1}\n', '{"a":1}\n'],
  ['starts', '', '{"error":[]\n', '{"error":[]\n'],
  ['broken objects', '', '{x}\n', '{x}\n'],
])('Gemini: many lines that look like JSON take no time (%s)', async (_, start, open, close) => {
  const block = start + open.repeat(5_000) + close.repeat(5_000);
  const body = block.repeat(Math.ceil(800_000 / block.length));
  const before = performance.now();
  expect(await lastChunk(gemini(), body)).toMatchObject({ type: 'error' });
  expect(performance.now() - before).toBeLessThan(1000);
});
