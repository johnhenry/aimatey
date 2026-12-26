/**
 * A consumer that stops reading a stream, and a stream that fails, must close
 * the connection, or the provider keeps generating. Checked from the
 * provider's side, on a real local HTTP server.
 */

import { getEventListeners } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  CohereBackendAdapter,
  GeminiBackendAdapter,
  GitHubModelsBackendAdapter,
  OllamaBackendAdapter,
  OpenAIBackendAdapter,
  ReplicateBackendAdapter,
  XAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';
import { parseSSEStream, toAsyncIterable } from '@johnhenry/aimatey-react-stream';
import { openAIFrames } from './stream-failure-suite.js';

const config = { apiKey: 'k' };
const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const openAI = openAIFrames.content('Hi');

/** Each adapter with one frame of text in its provider's format. */
const adapters: Array<[string, () => BackendAdapter, string]> = [
  ['OpenAI', () => new OpenAIBackendAdapter(config), openAI],
  ['xAI', () => new XAIBackendAdapter(config), openAI],
  [
    'Cohere',
    () => new CohereBackendAdapter(config),
    sse({ type: 'content-delta', index: 0, delta: { message: { content: { text: 'Hi' } } } }),
  ],
  [
    'Anthropic',
    () => new AnthropicBackendAdapter(config),
    sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } }),
  ],
  [
    'AWS Bedrock',
    () => new AWSBedrockBackendAdapter({ awsAccessKeyId: 'a', awsSecretAccessKey: 's' }),
    `${JSON.stringify({ contentBlockDelta: { delta: { text: 'Hi' } } })}\n`,
  ],
  [
    'Gemini',
    () => new GeminiBackendAdapter(config),
    sse({ candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] } }] }),
  ],
  ['GitHub Models', () => new GitHubModelsBackendAdapter(config), openAI],
  [
    'Ollama',
    () => new OllamaBackendAdapter({}),
    `${JSON.stringify({ message: { role: 'assistant', content: 'Hi' }, done: false })}\n`,
  ],
  ['Replicate', () => new ReplicateBackendAdapter(config), 'Hi'],
];

/** Every adapter of the package that streams. */
const everyAdapter = Object.entries(backends)
  .filter(
    ([name, value]) =>
      name.endsWith('BackendAdapter') &&
      typeof (value as { prototype?: BackendAdapter }).prototype?.executeStream === 'function'
  )
  .map(([name, Adapter]): [string, () => BackendAdapter] => [
    name,
    () =>
      new (Adapter as new (config: object) => BackendAdapter)({
        apiKey: 'k',
        accountId: 'a',
        resourceName: 'r',
        deploymentId: 'd',
        awsAccessKeyId: 'a',
        awsSecretAccessKey: 's',
      }),
  ]);

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

let server: Server;
let body: string;
let closed: Promise<'closed'> | undefined;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Sends `body` and never ends the response.
  server = createServer((req, res) => {
    req.resume();
    closed = new Promise((resolve) => res.on('close', () => resolve('closed')));
    res.writeHead(200);
    res.write(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) => realFetch(url, init));
});
afterEach(() => vi.restoreAllMocks());

const connection = () => Promise.race([closed, sleep(2000, 'still open' as const)]);

describe('stopping a stream closes the connection', () => {
  it.each(adapters)('%s, when the consumer stops at the first text', async (_, create, frame) => {
    body = frame;
    let text = '';
    for await (const chunk of create().executeStream(request)) {
      if (chunk.type === 'content') {
        text = chunk.delta;
        break;
      }
    }
    expect(text).toBe('Hi');
    expect(await connection()).toBe('closed');
  });

  it('covers the adapters', () => {
    expect(everyAdapter.length).toBeGreaterThanOrEqual(28);
  });

  it.each(everyAdapter)('%s, when the consumer stops at the start chunk', async (_, create) => {
    // Anthropic yields `start` when the provider's first event arrives.
    body = sse({ type: 'message_start', message: { id: 'm', usage: { input_tokens: 1 } } });
    closed = undefined;
    const { signal } = new AbortController();
    for await (const chunk of create().executeStream(request, signal)) {
      expect(chunk.type).toBe('start');
      break;
    }
    // A caller may use one signal for many requests.
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
    // Hugging Face yields `start` before it sends the request.
    expect(closed === undefined ? 'closed' : await connection()).toBe('closed');
  });

  it('and the signal of the caller still stops the request', async () => {
    body = openAI;
    const controller = new AbortController();
    const types: string[] = [];
    for await (const chunk of new OpenAIBackendAdapter(config).executeStream(
      request,
      controller.signal
    )) {
      types.push(chunk.type);
      if (chunk.type === 'content') controller.abort();
    }
    expect(types).toEqual(['start', 'content', 'error']);
    expect(await connection()).toBe('closed');
  });

  it.each([
    ['a line that is not JSON', 'data: {not json\n\n'],
    ['an error event', 'data: {"error":{"message":"overloaded"}}\n\n'],
  ])('when the stream fails with %s', async (_, frame) => {
    body = openAI + frame;
    const types: string[] = [];
    for await (const chunk of new XAIBackendAdapter(config).executeStream(request)) {
      types.push(chunk.type);
    }
    expect(types).toEqual(['start', 'content', 'error']);
    expect(await connection()).toBe('closed');
  });

  it('through a Bridge', async () => {
    body = openAI;
    const bridge = new Bridge(new OpenAIFrontendAdapter(), new OpenAIBackendAdapter(config));
    for await (const chunk of bridge.chatStream({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      if (chunk.choices[0]?.delta?.content) break;
    }
    expect(await connection()).toBe('closed');
  });
});

describe('react-stream: stopping early cancels the source', () => {
  const source = () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('data: a\n\n')),
      cancel,
    });
    return { cancel, stream };
  };

  it('parseSSEStream', async () => {
    const { cancel, stream } = source();
    for await (const event of parseSSEStream(new Response(stream))) {
      expect(event.data).toBe('a');
      break;
    }
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('toAsyncIterable', async () => {
    const { cancel, stream } = source();
    for await (const chunk of toAsyncIterable(stream)) {
      expect(chunk).toBeInstanceOf(Uint8Array);
      break;
    }
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
});
