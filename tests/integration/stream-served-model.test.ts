/** The model that a client gets to see in a stream is the one that the provider names (#533). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const SERVED = 'served-1';
const events = (...values: unknown[]) =>
  values.map((value) => `data: ${JSON.stringify(value)}\n\n`).join('');

const openAI = events(
  { id: 'c', model: SERVED, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hi' } }] },
  { id: 'c', model: SERVED, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
);
const anthropic = events(
  {
    type: 'message_start',
    message: { id: 'm', model: SERVED, content: [], usage: { input_tokens: 1, output_tokens: 1 } },
  },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
  { type: 'message_stop' }
);
const gemini = events({
  modelVersion: SERVED,
  candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
});
const ollama = `${JSON.stringify({ model: SERVED, message: { role: 'assistant', content: 'Hi' }, done: false })}
${JSON.stringify({ model: SERVED, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' })}
`;
const bodies: Record<string, string> = {
  AnthropicBackendAdapter: anthropic,
  GeminiBackendAdapter: gemini,
  OllamaBackendAdapter: ollama,
};
/** Their streams have no model. */
const WITHOUT = ['AWSBedrockBackendAdapter', 'CohereBackendAdapter', 'ReplicateBackendAdapter'];

const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'Hi' }],
  parameters: { model: 'asked', maxTokens: 9 },
  metadata: { requestId: 'r', timestamp: 0 },
};
const create = (Adapter: unknown): BackendAdapter =>
  new (Adapter as new (config: object) => BackendAdapter)({
    apiKey: 'secret-key-123',
    accountId: 'a',
    resourceName: 'r',
    deploymentId: 'd',
    baseURL: 'https://provider.test/v1',
  });
const adapters = Object.entries(backends).filter(
  ([name, Adapter]) =>
    name.endsWith('BackendAdapter') &&
    !WITHOUT.includes(name) &&
    'executeStream' in (Adapter as unknown as { prototype: object }).prototype &&
    'fromIR' in (Adapter as unknown as { prototype: object }).prototype
);

/** Answers with `text`, in parts of `size` bytes. */
function serve(text: string, size = text.length || 1, fails?: Error) {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at < bytes.length) controller.enqueue(bytes.slice(at, (at += size)));
      else if (fails) controller.error(fails);
      else controller.close();
    },
  });
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  );
}
afterEach(() => vi.restoreAllMocks());

async function read(
  backend: Pick<BackendAdapter, 'executeStream'>,
  signal?: AbortSignal
): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream!(request, signal)) chunks.push(chunk);
  return chunks;
}
const modelOf = ([start]: IRStreamChunk[]) =>
  start?.type === 'start' ? start.metadata.provenance?.servedModel : 'no start';

it('knows all backends', () => {
  expect(adapters.length).toBeGreaterThan(20);
});

describe.each(adapters)('%s', (name, Adapter) => {
  const text = bodies[name] ?? openAI;

  it.each([
    ['in one part', undefined],
    ['byte by byte', 1],
  ])('%s', async (_, size) => {
    serve(text, size);
    const chunks = await read(create(Adapter));
    expect(modelOf(chunks)).toBe(SERVED);
    // Nothing is lost
    expect(chunks.map(({ type }) => type)).toEqual(['start', 'content', 'done']);
    expect(chunks[1]).toMatchObject({ delta: 'Hi' });
  });

  it('is in the first event of an Anthropic client, and in those of an OpenAI client', async () => {
    const body = { model: 'asked', max_tokens: 9, messages: [{ role: 'user', content: 'Hi' }] };
    for (const frontend of [new AnthropicFrontendAdapter(), new OpenAIFrontendAdapter()]) {
      serve(text);
      const seen: { message?: { model: string }; model?: string }[] = [];
      for await (const chunk of new Bridge(frontend, create(Adapter)).chatStream(body as never)) {
        seen.push(chunk as never);
      }
      expect(seen[0]!.message?.model ?? seen[0]!.model).toBe(SERVED);
    }
  });
});

it('Anthropic: keeps the key out of the model', async () => {
  serve(anthropic.replace(SERVED, 'x secret-key-123'));
  const chunks = await read(create(backends.AnthropicBackendAdapter));
  expect(modelOf(chunks)).toMatch(/^x /);
  expect(JSON.stringify(chunks)).not.toContain('secret-key-123');
});

it.each(adapters)('%s: a router counts a deadline before the first event', async (_, Adapter) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = new ReadableStream({
      start(controller) {
        init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason));
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  });
  const router = new Router({ circuitBreakerThreshold: 2, enableCircuitBreaker: true });
  router.register('slow', create(Adapter));
  for (let i = 0; i < 4; i++) {
    // Without a backend that is left, the router throws
    await read(router, AbortSignal.timeout(10)).catch(() => {});
  }
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(router.getBackendStats('slow')).toMatchObject({
    successfulRequests: 0,
    failedRequests: 2,
  });
  expect(router.getBackendInfo('slow')!.circuitBreakerState).toBe('open');
});

describe('the first event', () => {
  const backend = () => create(backends.OpenAIBackendAdapter);

  it.each([
    ['comes after comments and other fields', `: PROCESSING\r\n\r\nevent: x\r\nid: 1\r\n${openAI}`],
    ['has an empty model, as with Azure OpenAI', events({ model: '', choices: [] }) + openAI],
  ])('%s', async (_, text) => {
    serve(text);
    expect(modelOf(await read(backend()))).toBe(SERVED);
  });

  it.each([
    ['has no model', openAI.replaceAll(`"model":"${SERVED}",`, ''), 'done'],
    ['has a model that is no text', openAI.replaceAll(`"${SERVED}"`, '7'), 'done'],
    ['is an error', events({ error: { message: 'No' } }), 'error'],
    ['is null', events(null) + openAI, 'done'],
    ['is not there', '', 'error'],
  ])('%s', async (_, text, end) => {
    serve(text);
    const chunks = await read(backend());
    expect(modelOf(chunks)).toBeUndefined();
    expect(chunks.at(-1)!.type).toBe(end);
  });

  it('a connection that breaks before it is the same error as after it', async () => {
    serve(': hello\n\n', undefined, new TypeError('terminated'));
    const chunks = await read(backend());
    expect(chunks.map(({ type }) => type)).toEqual(['start', 'error']);
    expect(chunks[1]).toMatchObject({ error: { code: 'STREAM_INTERRUPTED' } });
  });

  it('keeps the key out of the model and of errors', async () => {
    const quoting = events({ model: 'x secret-key-123', error: { message: 'Bad secret-key-123' } });
    serve(quoting);
    expect(JSON.stringify(await read(backend()))).not.toContain('secret-key-123');
  });
});
