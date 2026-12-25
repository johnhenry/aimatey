/**
 * What a stream reports when something goes wrong after the finish reason
 * (#341). The answer is complete by then, so it must end in `done`: an `error`
 * would make a caller pay for the same answer again. The provider is a real
 * HTTP server, because a reset and a connection that stays open are about the
 * socket.
 */

import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AI21BackendAdapter,
  AnyscaleBackendAdapter,
  AzureOpenAIBackendAdapter,
  CerebrasBackendAdapter,
  CloudflareBackendAdapter,
  CohereBackendAdapter,
  DashScopeBackendAdapter,
  DeepInfraBackendAdapter,
  FireworksAIBackendAdapter,
  HuggingFaceBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
  PerplexityBackendAdapter,
  TogetherAIBackendAdapter,
  XAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';
import { openAIFrames } from './stream-failure-suite.js';

const config = { apiKey: 'k' };
const usageFrame =
  'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":4,"total_tokens":7}}\n\n';
const cohereFrames = {
  content: (t: string) =>
    `data: {"type":"content-delta","index":0,"delta":{"message":{"content":{"text":"${t}"}}}}\n\n`,
  finish: 'data: {"type":"message-end","delta":{"finish_reason":"COMPLETE"}}\n\n',
};

const adapters: Array<[string, () => BackendAdapter]> = [
  ['AI21', () => new AI21BackendAdapter(config)],
  ['Anyscale', () => new AnyscaleBackendAdapter(config)],
  [
    'Azure OpenAI',
    () => new AzureOpenAIBackendAdapter({ ...config, resourceName: 'r', deploymentId: 'd' }),
  ],
  ['Cerebras', () => new CerebrasBackendAdapter(config)],
  ['Cloudflare', () => new CloudflareBackendAdapter({ ...config, accountId: 'a' })],
  ['Cohere', () => new CohereBackendAdapter(config)],
  ['DashScope', () => new DashScopeBackendAdapter(config)],
  ['DeepInfra', () => new DeepInfraBackendAdapter(config)],
  ['Fireworks', () => new FireworksAIBackendAdapter(config)],
  ['Hugging Face', () => new HuggingFaceBackendAdapter(config)],
  ['Mistral', () => new MistralBackendAdapter(config)],
  ['OpenAI', () => new OpenAIBackendAdapter(config)],
  ['OpenRouter', () => new OpenRouterBackendAdapter(config)],
  ['Perplexity', () => new PerplexityBackendAdapter(config)],
  ['Together AI', () => new TogetherAIBackendAdapter(config)],
  ['xAI', () => new XAIBackendAdapter(config)],
];

let server: Server;
let respond: (res: ServerResponse) => void | Promise<void>;
let socketClosed: Promise<void>;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    socketClosed = new Promise((resolve) => res.on('close', resolve));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    void respond(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
afterEach(() => vi.restoreAllMocks());

/** Send the adapter's request to the local server and collect every chunk. */
async function run(backend: BackendAdapter): Promise<IRStreamChunk[]> {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) => realFetch(url, init));
  const request = {
    messages: [{ role: 'user', content: 'hi' }],
    parameters: { model: 'test-model' },
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  } as IRChatRequest;
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request)) chunks.push(chunk);
  return chunks;
}

const types = (chunks: IRStreamChunk[]) => chunks.map((c) => c.type);

/** What the provider does right after the finish reason. */
const breaks: Array<[string, (res: ServerResponse) => void | Promise<void>]> = [
  [
    'the connection is reset',
    async (res) => {
      await sleep(30);
      res.socket?.resetAndDestroy();
    },
  ],
  ['a line is not JSON', (res) => void res.end('data: {not json\n\n')],
  [
    'the provider sends an error event',
    (res) => void res.end('data: {"error":{"message":"overloaded"}}\n\n'),
  ],
];

describe.each(adapters)('%s, after the finish reason', (name, create) => {
  const { content, finish } = name === 'Cohere' ? cohereFrames : openAIFrames;

  it.each(breaks)('ends in one done chunk when %s', async (_, end) => {
    respond = (res) => {
      res.write(content('Hello') + finish);
      return end(res);
    };
    const chunks = await run(create());
    expect(types(chunks)).toEqual(['start', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({ finishReason: 'stop', message: { content: 'Hello' } });
  });

  it('still ends in error when the connection is reset before it', async () => {
    respond = async (res) => {
      res.write(content('Hello'));
      await sleep(30);
      res.socket?.resetAndDestroy();
    };
    expect(types(await run(create()))).toEqual(['start', 'content', 'error']);
  });
});

describe('a provider that never ends the stream', () => {
  it.each([
    ['nothing more', '', undefined],
    ['usage', usageFrame, { promptTokens: 3, completionTokens: 4, totalTokens: 7 }],
    ['[DONE]', 'data: [DONE]\n\n', undefined],
  ])('gets done within the grace period after it sent %s', async (_, extra, usage) => {
    respond = (res) => void res.write(openAIFrames.content('Hi') + openAIFrames.finish + extra);
    const start = Date.now();
    const chunks = await run(new XAIBackendAdapter(config));
    expect(types(chunks)).toEqual(['start', 'content', 'done']);
    expect((chunks.at(-1) as { usage?: unknown }).usage).toEqual(usage);
    expect(Date.now() - start).toBeLessThan(5000);
    await socketClosed; // the reader was cancelled, so the server is not held open
  });

  it('is not kept waiting by keep-alive comments', async () => {
    let timer: NodeJS.Timeout | undefined;
    respond = (res) => {
      res.write(openAIFrames.content('Hi') + openAIFrames.finish);
      timer = setInterval(() => res.write(': ping\n\n'), 100);
    };
    const start = Date.now();
    const chunks = await run(new OpenAIBackendAdapter(config));
    clearInterval(timer);
    expect(types(chunks)).toEqual(['start', 'content', 'done']);
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it('includes usage that arrives a little later', async () => {
    respond = async (res) => {
      res.write(openAIFrames.content('Hi') + openAIFrames.finish);
      await sleep(300);
      res.end(`${usageFrame}data: [DONE]\n\n`);
    };
    const chunks = await run(new MistralBackendAdapter(config));
    expect(chunks.at(-1)).toMatchObject({ type: 'done', usage: { totalTokens: 7 } });
  });
});
