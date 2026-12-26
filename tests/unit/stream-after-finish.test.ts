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
const realFetch = globalThis.fetch;

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    void respond(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

/** Send the adapter's request to the local server and collect every chunk. */
async function run(backend: BackendAdapter, signal?: AbortSignal): Promise<IRStreamChunk[]> {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) => realFetch(url, init));
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request, signal)) chunks.push(chunk);
  return chunks;
}

const types = (chunks: IRStreamChunk[]) => chunks.map((c) => c.type);

/** What the provider does right after the finish reason. */
const breaks: Array<[string, string, (res: ServerResponse) => void | Promise<void>]> = [
  [
    'the connection is reset',
    'STREAM_INTERRUPTED',
    async (res) => {
      await sleep(30);
      res.socket?.resetAndDestroy();
    },
  ],
  [
    'the body ends in the middle of an event',
    'STREAM_INTERRUPTED',
    (res) => void res.end('data: {"choices":[{"del'),
  ],
  ['a line is not JSON', 'STREAM_PARSE_ERROR', (res) => void res.end('data: {not json\n\n')],
  [
    'the provider sends an error event',
    'PROVIDER_ERROR',
    (res) => void res.end('data: {"error":{"message":"overloaded"}}\n\n'),
  ],
];

describe.each(adapters)('%s, after the finish reason', (name, create) => {
  const { content, finish } = name === 'Cohere' ? cohereFrames : openAIFrames;

  it.each(breaks)('ends in one done chunk when %s, and says so (%s)', async (_, code, end) => {
    respond = (res) => {
      res.write(content('Hello') + finish);
      return end(res);
    };
    const chunks = await run(create());
    expect(types(chunks)).toEqual(['start', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({
      finishReason: 'stop',
      message: { content: 'Hello' },
      interrupted: { code },
    });
  });

  it('has no interrupted field when the stream ends properly', async () => {
    respond = (res) => void res.end(content('Hello') + finish);
    expect((await run(create())).at(-1)).not.toHaveProperty('interrupted');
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

/** Write `parts`, then end the body, reset the connection, or leave it open. */
const send =
  (parts: string[], end: 'end' | 'reset' | 'open') =>
  async (res: ServerResponse): Promise<void> => {
    res.write(parts.join(''));
    if (end === 'end') res.end();
    if (end === 'reset') {
      await sleep(30);
      res.socket?.resetAndDestroy();
    }
  };
const chunk = (choice: object, extra: object = {}) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, ...choice }], ...extra })}\n\n`;
const args = (text: string, start = false) => ({
  tool_calls: [
    {
      index: 0,
      ...(start && { id: 'c1', type: 'function' }),
      function: { ...(start && { name: 'f' }), arguments: text },
    },
  ],
});
const DONE = 'data: [DONE]\n\n';

describe.each([
  ['xAI', () => new XAIBackendAdapter(config)],
  ['OpenAI', () => new OpenAIBackendAdapter(config)],
  ['Fireworks', () => new FireworksAIBackendAdapter(config)],
])('%s, when the finish reason was not the end', (_, create) => {
  const { content, finish } = openAIFrames;
  const last = async (parts: string[], end: 'end' | 'reset' | 'open') => {
    respond = send(parts, end);
    const chunks = await run(create());
    expect(chunks.filter((c) => c.type === 'done' || c.type === 'error')).toHaveLength(1);
    return chunks.at(-1)!;
  };

  it('ends in error when more text came after it and the connection is lost', async () => {
    expect(await last([content('a'), finish, content('b')], 'reset')).toMatchObject({
      type: 'error',
    });
  });

  it('ends in error when more text came after it and the body just ends', async () => {
    expect(await last([content('a'), finish, content('b')], 'end')).toMatchObject({
      type: 'error',
      error: { code: 'STREAM_INTERRUPTED' },
    });
  });

  it('returns text that comes 2.5 s after it', async () => {
    respond = async (res) => {
      res.write(content('a') + finish);
      await sleep(2500);
      res.end(content('b') + finish + DONE);
    };
    expect((await run(create())).at(-1)).toMatchObject({
      type: 'done',
      message: { content: 'ab' },
    });
  });

  it('waits when more text came after it', async () => {
    respond = async (res) => {
      res.write(content('a') + finish + content('b'));
      await sleep(2300);
      res.end(content('c') + finish + DONE);
    };
    expect((await run(create())).at(-1)).toMatchObject({
      type: 'done',
      message: { content: 'abc' },
    });
  });

  it.each([
    [
      'with more arguments after it',
      [
        chunk({ delta: args('{"city":"Par', true), finish_reason: 'tool_calls' }),
        chunk({ delta: args('is"') }),
      ],
    ],
    [
      'with nothing after it',
      [chunk({ delta: args('{"city":"Par', true), finish_reason: 'tool_calls' })],
    ],
  ])('ends in error when a tool call is cut short, %s', async (__, parts) => {
    expect(await last(parts, 'reset')).toMatchObject({ type: 'error' });
  });

  it('ends in done when the tool call was complete', async () => {
    const parts = [chunk({ delta: args('{"city":"Paris"}', true), finish_reason: 'tool_calls' })];
    expect(await last(parts, 'reset')).toMatchObject({
      type: 'done',
      finishReason: 'tool_calls',
      message: { content: [{ type: 'tool_use', input: { city: 'Paris' } }] },
      interrupted: { code: 'STREAM_INTERRUPTED' },
    });
  });

  it('waits for every choice that started', async () => {
    const parts = [
      chunk({ delta: { content: 'A' } }),
      chunk({ index: 1, delta: { content: 'B' } }),
      chunk({ index: 1, finish_reason: 'stop' }),
    ];
    expect(await last(parts, 'reset')).toMatchObject({ type: 'error' });
    const all = [...parts, chunk({ index: 0, finish_reason: 'stop' })];
    expect(await last(all, 'reset')).toMatchObject({ type: 'done' });
  });

  it('does not take finish_reason "error" for a finish', async () => {
    expect(
      await last([content('a'), chunk({ finish_reason: 'error' }), DONE], 'end')
    ).toMatchObject({ type: 'error' });
    const event = 'data: {"error":{"message":"upstream died"}}\n\n';
    expect(
      await last([content('a'), chunk({ finish_reason: 'error' }), event], 'end')
    ).toMatchObject({
      type: 'error',
      error: { message: expect.stringContaining('upstream died') },
    });
  });

  it('ends in error when a second response starts in the same stream', async () => {
    // Bun before 1.3.14 repeats a request when a reused connection is reset, and goes on in the same body.
    vi.stubGlobal('Bun', { version: '1.3.13' });
    const response = (id: string) => [
      chunk({ delta: { content: 'a' } }, { id }),
      chunk({ finish_reason: 'stop' }, { id }),
    ];
    expect(await last([...response('r1'), ...response('r2'), DONE], 'end')).toMatchObject({
      type: 'error',
    });
    // Also when the first one was cut before its finish reason.
    const cut = [
      chunk({ delta: { content: 'a' } }, { id: 'r1' }),
      chunk({ delta: { content: 'a' } }, { id: 'r1' }),
    ];
    expect(await last([...cut, ...response('r2'), DONE], 'end')).toMatchObject({
      type: 'error',
      error: { code: 'STREAM_INTERRUPTED' },
    });
    const noId = [content('a'), finish, content('a'), finish];
    expect(await last(noId, 'reset')).toMatchObject({ type: 'error' });
  });

  it.each([undefined, '1.3.14', '1.4.5'])(
    'lets the id change within one answer (Bun %s)',
    async (version) => {
      if (version) vi.stubGlobal('Bun', { version });
      const text = (id: string, content: string) => chunk({ delta: { content } }, { id });
      const end = chunk({ finish_reason: 'stop' }, { id: 'b' });
      const switched = [text('a', '1'), text('a', '2'), text('b', '3'), text('b', '4')];
      const done = await last([...switched, end, DONE], 'end');
      expect(done).toMatchObject({ type: 'done', message: { content: '1234' } });
      const two = [
        text('a', '1'),
        chunk({ finish_reason: 'stop' }, { id: 'a' }),
        text('b', '2'),
        end,
      ];
      const joined = await last([...two, DONE], 'end');
      expect(joined).toMatchObject({ type: 'done', message: { content: '12' } });
      const thinking = chunk({ delta: { reasoning_content: 'x' } }, { id: 'r' });
      const answer = await last([thinking, thinking, text('b', '1'), end, DONE], 'end');
      expect(answer).toMatchObject({ type: 'done', message: { content: '1' } });
      for (const chunkOf of [done, joined, answer])
        expect(chunkOf).not.toHaveProperty('interrupted');
    }
  );

  it('marks done as interrupted when [DONE] comes after more text without a new finish', async () => {
    expect(await last([content('a'), finish, content('b'), DONE], 'end')).toMatchObject({
      type: 'done',
      message: { content: 'ab' },
      interrupted: { code: 'STREAM_INTERRUPTED' },
    });
    const each = ['a', 'b'].map((text) =>
      chunk({ delta: { content: text }, finish_reason: 'stop' })
    );
    expect(await last([...each, DONE], 'end')).not.toHaveProperty('interrupted');
  });

  it('accepts annotations after the finish reason', async () => {
    const extra = chunk({ delta: { content: '', annotations: [{ type: 'url_citation' }] } });
    const done = await last([content('a'), finish, extra], 'end');
    expect(done).toMatchObject({ type: 'done', message: { content: 'a' } });
    expect(done).not.toHaveProperty('interrupted');
  });

  it('accepts a server that gives every chunk its own id', async () => {
    const parts = ['a', 'b', 'c'].map((content) => chunk({ delta: { content } }, { id: content }));
    const end = chunk({ finish_reason: 'stop' }, { id: 'd' });
    expect(await last([...parts, end, DONE], 'end')).toMatchObject({
      type: 'done',
      message: { content: 'abc' },
    });
  });

  it('accepts chunks without an id, and a usage chunk with another one', async () => {
    // Azure OpenAI starts with chunks that have an empty id.
    const empty = [chunk({}, { id: '' }), chunk({}, { id: '' }), chunk({}, { id: '' })];
    const text = ['a', 'b'].map((content) => chunk({ delta: { content } }, { id: 'r1' }));
    const parts = [...empty, ...text];
    const usage = `data: ${JSON.stringify({ id: 'u', choices: [], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } })}\n\n`;
    const end = chunk({ finish_reason: 'stop' }, { id: 'r1' });
    expect(await last([...parts, end, usage, DONE], 'end')).toMatchObject({
      type: 'done',
      usage: { totalTokens: 3 },
    });
  });

  it('stops at [DONE] without waiting for the body to end', async () => {
    const start = Date.now();
    const done = await last([content('a'), finish, DONE], 'open');
    expect(done).toMatchObject({ type: 'done' });
    expect(done).not.toHaveProperty('interrupted');
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

it('Cohere ends in error when a second response starts in the same stream', async () => {
  const start = 'data: {"type":"message-start","id":"m"}\n\n';
  const { content, finish } = cohereFrames;
  vi.stubGlobal('Bun', { version: '1.2.17' });
  respond = send([start, content('a'), start, content('a'), finish], 'end');
  expect(types(await run(new CohereBackendAdapter(config)))).toEqual(['start', 'content', 'error']);
});

describe('a provider that never ends the stream', () => {
  /** Reads a body that has `parts` and then only comments, with a fake clock. */
  const read = async (parts: string[], ms: number) => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
    });
    const cancel = vi.fn();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(encoder.encode(parts.join('')));
        const ping = setInterval(() => controller.enqueue(encoder.encode(': ping\n\n')), 1000);
        cancel.mockImplementation(() => clearInterval(ping));
      },
      cancel,
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
    const chunks: IRStreamChunk[] = [];
    void (async () => {
      for await (const c of new XAIBackendAdapter(config).executeStream(request)) chunks.push(c);
    })();
    await vi.advanceTimersByTimeAsync(ms);
    vi.useRealTimers();
    return { chunks, cancel };
  };
  const { content, finish } = openAIFrames;

  it.each([
    ['nothing more', '', undefined],
    ['usage', usageFrame, { promptTokens: 3, completionTokens: 4, totalTokens: 7 }],
  ])('gets done after 30 seconds when it sent %s', async (_, extra, usage) => {
    const parts = [content('Hi'), finish, extra];
    expect(types((await read(parts, 28_000)).chunks)).toEqual(['start', 'content']);
    const { chunks, cancel } = await read(parts, 32_000);
    expect(types(chunks)).toEqual(['start', 'content', 'done']);
    expect((chunks.at(-1) as { usage?: unknown }).usage).toEqual(usage);
    expect(chunks.at(-1)).toMatchObject({ interrupted: { code: 'STREAM_INTERRUPTED' } });
    expect(cancel).toHaveBeenCalled(); // so the connection is not held open
  });

  it('has no limit when more text came after the finish reason', async () => {
    const { chunks } = await read([content('a'), finish, content('b'), finish], 120_000);
    expect(types(chunks)).toEqual(['start', 'content', 'content']);
  });

  it('gets done with the answer when the caller aborts after the finish reason', async () => {
    respond = (res) => void res.write(content('Hi') + finish);
    const chunks = await run(new OpenAIBackendAdapter(config), AbortSignal.timeout(300));
    expect(chunks.at(-1)).toMatchObject({
      type: 'done',
      message: { content: 'Hi' },
      interrupted: { code: 'STREAM_INTERRUPTED' },
    });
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
