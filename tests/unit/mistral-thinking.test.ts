/**
 * A Mistral model that thinks sends `content` as a list of chunks, in a stream too until the
 * answer starts: https://docs.mistral.ai/inference/conversations/reasoning
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI21BackendAdapter,
  CloudflareBackendAdapter,
  FireworksAIBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';
import { createHandler } from '../../packages/cli/src/proxy.js';

const ANSWER = '17 * 23 = 391';
const thinking = (text: string) => ({ type: 'thinking', thinking: [{ type: 'text', text }] });
const text = (value: string) => ({ type: 'text', text: value });

/** The deltas of the documentation: thinking, then thinking and text in one list, then text. */
const DELTAS: unknown[] = [
  { role: 'assistant', content: '' },
  { content: [thinking('Let me ')] },
  { content: [thinking('multiply.')] },
  { content: [thinking(' Done.'), text('17 * 23')] },
  { content: ' = ' },
  { content: '391' },
];
const frame = (delta: unknown, finish_reason: string | null = null) =>
  `data: ${JSON.stringify({ id: 'x', model: 'mistral-large-4-0', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
const FULL = [...DELTAS.map((delta) => frame(delta)), frame({ content: '' }, 'stop')];

const realFetch = globalThis.fetch;
let sent: Record<string, unknown> | undefined;

/** Answers the request to the provider; the one to the proxy is a real one. */
function answer(body: () => BodyInit, contentType: string) {
  vi.stubGlobal('fetch', (url: string | URL | Request, init?: RequestInit) => {
    if (String(url instanceof Request ? url.url : url).startsWith('http://127.0.0.1')) {
      return realFetch(url, init);
    }
    sent = JSON.parse(init?.body as string) as Record<string, unknown>;
    return Promise.resolve(new Response(body(), { headers: { 'content-type': contentType } }));
  });
}
const answerStream = (frames: string[]) =>
  answer(() => `${frames.join('')}data: [DONE]\n\n`, 'text/event-stream');

const request = (custom?: Record<string, unknown>): IRChatRequest => ({
  messages: [{ role: 'user', content: '17 * 23?' }],
  parameters: { custom },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
});
const mistral = () => new MistralBackendAdapter({ apiKey: 'k' });

async function collect(backend: BackendAdapter): Promise<IRStreamChunk[]> {
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream!(request())) chunks.push(chunk);
  return chunks;
}

beforeEach(() => {
  sent = undefined;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a stream with thinking', () => {
  it.each<[string, () => BackendAdapter]>([
    ['Mistral', mistral],
    // These can have a model of Mistral, or a server that passes on its format
    ['OpenAI', () => new OpenAIBackendAdapter({ apiKey: 'k', baseURL: 'https://m.example/v1' })],
    ['OpenRouter', () => new OpenRouterBackendAdapter({ apiKey: 'k' })],
    ['Fireworks', () => new FireworksAIBackendAdapter({ apiKey: 'k' })],
    ['Cloudflare', () => new CloudflareBackendAdapter({ apiKey: 'k', accountId: 'a' })],
  ])('%s: has the whole answer and nothing else', async (_name, backend) => {
    answerStream(FULL);
    const chunks = await collect(backend());
    const deltas = chunks.flatMap((chunk) => (chunk.type === 'content' ? [chunk.delta] : []));
    expect(deltas.filter(Boolean)).toEqual(['17 * 23', ' = ', '391']);
    const last = chunks.at(-1);
    expect(last).toMatchObject({ type: 'done', finishReason: 'stop' });
    expect((last as { message: { content: unknown } }).message.content).toEqual(ANSWER);
  });

  it('that breaks while the model thinks is an error', async () => {
    answer(() => FULL.slice(0, 3).join(''), 'text/event-stream');
    expect((await collect(mistral())).at(-1)).toMatchObject({
      type: 'error',
      error: { code: 'STREAM_INTERRUPTED' },
    });
  });

  it('through the frontends of OpenAI and Anthropic', async () => {
    answerStream(FULL);
    let openai = '';
    const messages = [{ role: 'user' as const, content: '17 * 23?' }];
    for await (const event of new Bridge(new OpenAIFrontendAdapter(), mistral()).chatStream({
      model: 'm',
      messages,
      stream: true,
    })) {
      openai +=
        (event as { choices: Array<{ delta: { content?: string } }> }).choices[0]?.delta.content ??
        '';
    }
    expect(openai).toBe(ANSWER);

    let anthropic = '';
    for await (const event of new Bridge(new AnthropicFrontendAdapter(), mistral()).chatStream({
      model: 'm',
      messages,
      max_tokens: 100,
      stream: true,
    })) {
      anthropic += (event as { delta?: { text?: string } }).delta?.text ?? '';
    }
    expect(anthropic).toBe(ANSWER);
  });

  it('through the proxy', async () => {
    answerStream(FULL);
    const server = createServer(createHandler(mistral(), 'openai', false));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'm',
          stream: true,
          messages: [{ role: 'user', content: 'q' }],
        }),
      });
      const deltas = [...(await response.text()).matchAll(/^data: (\{.*\})$/gm)].map(
        ([, json]) =>
          (JSON.parse(json!) as { choices: Array<{ delta: { content?: string } }> }).choices[0]
            ?.delta.content ?? ''
      );
      expect(deltas.join('')).toBe(ANSWER);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

it.each<[string, () => BackendAdapter]>([
  ['Mistral', mistral],
  ['AI21', () => new AI21BackendAdapter({ apiKey: 'k' })],
])('%s: without a stream, the thinking is only in `raw`', async (_name, backend) => {
  const content = [thinking('Let me multiply.'), text(ANSWER)];
  const choices = [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }];
  answer(() => JSON.stringify({ id: 'x', model: 'm', choices }), 'application/json');
  const response = await backend().execute(request());
  expect(response.message.content).toBe(ANSWER);
  expect(JSON.stringify(response.raw)).toContain('Let me multiply.');
});

it('sends `reasoning_effort` only when the request has it', async () => {
  expect(mistral().fromIR(request({ reasoning_effort: 'low' })).reasoning_effort).toBe('low');
  expect(mistral().fromIR(request())).not.toHaveProperty('reasoning_effort');
});
