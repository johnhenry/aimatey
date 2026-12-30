/**
 * `timeout` of a backend limits `execute()`, and a stream until its first event (#437).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { Router } from '@johnhenry/aimatey-core';
import type {
  BackendAdapter,
  BackendAdapterConfig,
  IRChatRequest,
  IRStreamChunk,
} from '@johnhenry/aimatey-types';

const CONFIG = {
  apiKey: 'test',
  resourceName: 'r',
  deploymentId: 'd',
  apiVersion: 'v',
  accountId: 'a',
  region: 'us-east-1',
  awsAccessKeyId: 'test',
  awsSecretAccessKey: 'test',
};
const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
};
const TIMEOUT = 40;

type Make = (config: Partial<BackendAdapterConfig>) => BackendAdapter;
const all = Object.entries(backends).flatMap(
  ([name, value]): Array<[string, Make]> =>
    name.endsWith('BackendAdapter') && typeof value?.prototype?.execute === 'function'
      ? [
          [
            name,
            (config) => new (value as new (c: object) => BackendAdapter)({ ...CONFIG, ...config }),
          ],
        ]
      : []
);
const make = Object.fromEntries(all);

const text = (value: string) => new TextEncoder().encode(value);
const wait = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
const NEVER = 10_000;

/** A provider that answers after `headers` ms, and sends each part of the body after its delay. */
function provider(headers: number, ...parts: Array<[number, string]>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).endsWith('/api/ps')) return Response.json({ models: [{ name: 'test-model' }] });
    if (String(url).endsWith('/cancel')) return Response.json({});
    await wait(headers, init?.signal);
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (const [delay, part] of parts) {
            await wait(delay, init?.signal);
            controller.enqueue(text(part));
          }
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
    return new Response(body, { status: 200 });
  });
}
async function collect(backend: BackendAdapter, signal?: AbortSignal) {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request, signal)) chunks.push(chunk);
  return chunks;
}
const outcome = (promise: Promise<unknown>) =>
  Promise.race([
    promise.then(
      () => 'ended',
      (error: unknown) => error
    ),
    wait(150).then(() => 'waits'),
  ]);

afterEach(() => vi.restoreAllMocks());

it('knows the backends', () => expect(all.length).toBeGreaterThan(25));

describe.each(all)('%s', (_, create) => {
  describe.each([
    ['nothing', [NEVER]],
    ['the headers and nothing else', [0, [NEVER, '']]],
  ] as Array<[string, Parameters<typeof provider>]>)('a provider that sends %s', (_, answer) => {
    it('execute() ends with a retryable PROVIDER_TIMEOUT', async () => {
      provider(...answer);
      expect(await outcome(create({ timeout: TIMEOUT }).execute(request))).toMatchObject({
        code: 'PROVIDER_TIMEOUT',
        isRetryable: true,
        message: expect.stringContaining(`${TIMEOUT} ms`),
      });
    });

    it('a stream too', async () => {
      provider(...answer);
      expect((await collect(create({ timeout: TIMEOUT }))).at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'PROVIDER_TIMEOUT', details: { retryable: true } },
      });
    });
  });

  it('the signal of the caller still ends both as cancelled', async () => {
    provider(NEVER);
    const cancel = () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 5);
      return controller.signal;
    };
    const backend = create({ timeout: 1000 });
    expect(await outcome(backend.execute(request, cancel()))).toMatchObject({
      code: 'STREAM_CANCELLED',
      isRetryable: false,
    });
    expect((await collect(backend, cancel())).at(-1)).toMatchObject({
      error: { code: 'STREAM_CANCELLED' },
    });
  });
});

it.each([undefined, 0, Infinity])('timeout %s is no limit', async (timeout) => {
  provider(NEVER);
  const backend = make.OpenAIBackendAdapter!({ timeout });
  const stop = new AbortController();
  expect(await outcome(backend.execute(request, stop.signal))).toBe('waits');
  expect(await outcome(collect(backend, stop.signal))).toBe('waits');
  stop.abort();
});

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const sse = (value: unknown) => `data: ${line(value)}\n`;
const openai = (delta: object, finish_reason: string | null = null) =>
  sse({ model: 'm', choices: [{ index: 0, delta, finish_reason }] });

/** The first event, and the rest. */
const streams: Record<string, [string, string]> = {
  OpenAIBackendAdapter: [openai({ content: 'a' }), `${openai({}, 'stop')}data: [DONE]\n\n`],
  AnthropicBackendAdapter: [
    sse({ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1 } } }),
    sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } }) +
      sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }) +
      sse({ type: 'message_stop' }),
  ],
  CohereBackendAdapter: [
    sse({ type: 'content-delta', index: 0, delta: { message: { content: { text: 'a' } } } }),
    sse({ type: 'message-end', delta: { finish_reason: 'COMPLETE' } }),
  ],
  AWSBedrockBackendAdapter: [
    line({ contentBlockDelta: { delta: { text: 'a' }, contentBlockIndex: 0 } }),
    line({ messageStop: { stopReason: 'end_turn' } }),
  ],
  GeminiBackendAdapter: [
    sse({ candidates: [{ content: { role: 'model', parts: [{ text: 'a' }] } }] }),
    sse({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }] }),
  ],
  OllamaBackendAdapter: [
    line({ message: { role: 'assistant', content: 'a' }, done: false }),
    line({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' }),
  ],
};

describe.each(Object.entries(streams))('%s, after the first event', (name, [first, rest]) => {
  it('the rest may take longer', async () => {
    provider(0, [0, first], [TIMEOUT * 3, rest]);
    const chunks = await collect(make[name]!({ timeout: TIMEOUT }));
    expect(chunks.at(-1)).toMatchObject({ type: 'done', message: { content: 'a' } });
  });

  it('a slow reader has no timeout', async () => {
    provider(0, [0, first], [0, rest]);
    const chunks: IRStreamChunk[] = [];
    for await (const chunk of make[name]!({ timeout: TIMEOUT }).executeStream(request)) {
      if (chunk.type === 'start') await wait(TIMEOUT * 2);
      chunks.push(chunk);
    }
    expect(chunks.at(-1)).toMatchObject({ type: 'done' });
  });
});

it('a router goes to the next backend', async () => {
  const router = new Router({ defaultBackend: 'slow' })
    .register('slow', make.OpenAIBackendAdapter!({ timeout: TIMEOUT }))
    .register('fast', {
      ...make.MistralBackendAdapter!({}),
      execute: async () => ({
        message: { role: 'assistant', content: 'fast' },
        finishReason: 'stop',
        metadata: request.metadata,
      }),
    } as unknown as BackendAdapter);
  provider(NEVER);
  expect((await router.execute(request)).message.content).toBe('fast');
});
