/**
 * Adapters that yield `done` before the provider closes the connection: when it
 * is lost in between, `done` stays the last chunk.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  GitHubModelsBackendAdapter,
  OllamaBackendAdapter,
} from '@johnhenry/aimatey-backend';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';
import { openAIFrames } from './stream-failure-suite.js';

const config = { apiKey: 'k' };
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const sse = (value: unknown) => `data: ${line(value)}\n`;

/** Each adapter with a frame of text and the frame that completes the answer. */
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
    'AWS Bedrock',
    () => new AWSBedrockBackendAdapter({ awsAccessKeyId: 'a', awsSecretAccessKey: 's' }),
    line({ contentBlockDelta: { delta: { text: 'Hi' } } }),
    line({ messageStop: { stopReason: 'end_turn' } }),
  ],
  [
    'Gemini',
    () => new GeminiBackendAdapter(config),
    sse({ candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] } }] }),
    sse({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }] }),
  ],
  [
    'GitHub Models',
    () => new GitHubModelsBackendAdapter(config),
    openAIFrames.content('Hi'),
    openAIFrames.finish,
  ],
  [
    'Ollama',
    () => new OllamaBackendAdapter({}),
    line({ message: { role: 'assistant', content: 'Hi' }, done: false }),
    line({ message: { role: 'assistant', content: '' }, done: true }),
  ],
];

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

let server: Server;
let body: string;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Sends `body`, then resets the connection.
  server = createServer(async (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.write(body);
    await sleep(30);
    res.socket?.resetAndDestroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => void server.close());
beforeEach(() => {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) => realFetch(url, init));
});
afterEach(() => vi.restoreAllMocks());

async function types(backend: BackendAdapter): Promise<string[]> {
  const result: string[] = [];
  for await (const chunk of backend.executeStream(request)) {
    if (chunk.type !== 'start') result.push(chunk.type);
  }
  return result;
}

describe.each(adapters)('%s, when the connection is reset', (_, create, text, end) => {
  it('after done, ends in done', async () => {
    body = text + end;
    expect(await types(create())).toEqual(['content', 'done']);
  });

  it('before done, ends in error', async () => {
    body = text;
    expect(await types(create())).toEqual(['content', 'error']);
  });

  it('when more text came after done, still ends in error', async () => {
    body = text + end + text;
    expect((await types(create())).at(-1)).toBe('error');
  });
});

it('Anthropic drops an error event after done', async () => {
  const [, create, text, end] = adapters[0]!;
  body = text + end + sse({ type: 'error', error: { type: 'overloaded_error', message: 'x' } });
  expect(await types(create())).toEqual(['content', 'done']);
});
