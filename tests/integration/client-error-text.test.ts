/** What a client and what the operator sees of an error of the provider. */

import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWSBedrockBackendAdapter, OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { maskIdentifiers, toUserMessage } from '@johnhenry/aimatey-errors';
import {
  AnthropicFrontendAdapter,
  GeminiFrontendAdapter,
  GenericFrontendAdapter,
  MistralFrontendAdapter,
  OllamaFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import { NodeHTTPListener } from '@johnhenry/aimatey-http';
import { createWebSocketHandler } from '@johnhenry/aimatey-http/websocket';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, FrontendAdapter } from '@johnhenry/aimatey-types';
import { createHandler } from '../../packages/cli/src/proxy.js';

const FULL = 'Not allowed for arn:aws:iam::123456789012:user/jane on 10.1.2.3, model m-1';
const MASKED = 'Not allowed for arn:aws:iam::[account]:user/[name] on [address], model m-1';
const SECRET = /123456789012|jane|10\.1\.2\.3/;

const log = vi.fn();
let servers: Server[] = [];
beforeEach(() => {
  log.mockReset();
  vi.spyOn(console, 'error').mockImplementation(log);
});
afterEach(() => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  servers = [];
  vi.restoreAllMocks();
});

const isFull = (error: unknown) => error instanceof Error && error.message.includes(FULL);
const logged = () => log.mock.calls.filter((args) => args.some(isFull)).length;

const realFetch = globalThis.fetch;
/** The provider: `status` with the error, or an answer that breaks off with it. */
function provide(status: number) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
    if (status !== 200) return Response.json({ message: FULL }, { status });
    const text = { id: 'a', model: 'm', choices: [{ index: 0, delta: { content: 'Hi' } }] };
    const events = [text, { error: { message: FULL, type: 'server_error' } }];
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
}
const backendFor = (status: number): BackendAdapter =>
  status === 200
    ? new OpenAIBackendAdapter({ apiKey: 'k' })
    : new AWSBedrockBackendAdapter({ apiKey: 'k' });

const body = (stream: boolean) =>
  JSON.stringify({ model: 'x', stream, messages: [{ role: 'user', content: 'Hi' }] });
const post = { method: 'POST', headers: { 'content-type': 'application/json' } };

async function ask(listener: RequestListener, stream: boolean): Promise<Response> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return realFetch(`http://127.0.0.1:${port}/v1/chat/completions`, { ...post, body: body(stream) });
}

type Options = Omit<Parameters<typeof createChatHandler>[0], 'bridge'>;
const openAIBridge = (status: number) =>
  new Bridge(new OpenAIFrontendAdapter(), backendFor(status));
const next = (status: number, stream: boolean, options: Options = {}) =>
  createChatHandler({ bridge: openAIBridge(status), ...options })(
    new Request('http://localhost/api/chat', { ...post, body: body(stream) })
  );

const ways: Array<[string, (status: number, stream: boolean) => Promise<Response>]> = [
  ['CLI proxy', (s, stream) => ask(createHandler(backendFor(s), 'openai', false), stream)],
  ['HTTP handler', (s, stream) => ask(NodeHTTPListener(openAIBridge(s)), stream)],
  ['Next.js handler', (s, stream) => next(s, stream)],
];

describe.each(ways)('%s', (name, send) => {
  it.each([400, 401, 403, 404, 429, 500])('status %i', async (status) => {
    provide(status);
    for (const stream of [false, true]) {
      log.mockClear();
      const text = await (await send(status, stream)).text();
      expect(text).not.toMatch(SECRET);
      // The HTTP handlers send only the text of the status for some
      const hidden = name === 'HTTP handler' && (stream || status === 403 || status === 500);
      expect(text.includes(MASKED)).toBe(!hidden);
      expect(logged()).toBeGreaterThan(0);
    }
  });

  it('an error in a stream that has begun', async () => {
    provide(200);
    const text = await (await send(200, true)).text();
    expect(text).toContain('Hi');
    expect(text).toContain(MASKED);
    expect(text).not.toMatch(SECRET);
    expect(logged()).toBe(1);
  });
});

describe('onError gets the full error of a stream that has begun', () => {
  it('of the HTTP handlers, once, and can send nothing', async () => {
    provide(200);
    const sent: unknown[] = [];
    const onError = vi.fn((_error: Error, _req: unknown, res: any) => {
      sent.push(res.headersSent);
      res.status(500);
      res.send({ mine: true });
    });
    const answer = await ask(NodeHTTPListener(openAIBridge(200), { onError }), true);
    const text = await answer.text();
    expect(answer.status).toBe(200);
    expect(text).toContain(MASKED);
    expect(text).not.toContain('mine');
    expect(onError).toHaveBeenCalledOnce();
    expect(isFull(onError.mock.calls[0]![0])).toBe(true);
    expect(sent).toEqual([true]);
    expect(log).not.toHaveBeenCalled();
  });

  it('of the Next.js handler, also when it fails', async () => {
    provide(200);
    const onError = vi.fn((_error: Error): Response => {
      throw new Error('mine');
    });
    const text = await (await next(200, true, { onError })).text();
    expect(text).toContain(MASKED);
    expect(text).not.toContain('mine');
    expect(isFull(onError.mock.calls[0]![0])).toBe(true);
    await vi.waitFor(() => expect(logged()).toBe(1));
  });

  it.each([200, 403])('of the WebSocket handler, for a provider with status %i', async (status) => {
    for (const onError of [vi.fn(), undefined]) {
      log.mockClear();
      provide(status);
      const sent: string[] = [];
      let receive!: (data: string) => void;
      const socket = {
        send: (text: string) => void sent.push(text),
        close: () => {},
        on: (type: string, listener: (data: any) => void) => {
          if (type === 'message') receive = listener;
        },
      };
      createWebSocketHandler(openAIBridge(status), { onError, heartbeatMs: 0 })(socket as never);
      receive(JSON.stringify({ type: 'chat', id: '1', request: JSON.parse(body(true)) }));
      await vi.waitFor(() => expect(sent.join()).toMatch(/"type":"(done|error)"/));
      expect(sent.join()).toContain(MASKED);
      expect(sent.join()).not.toMatch(SECRET);
      expect(onError ? onError.mock.calls.filter(([e]) => isFull(e)).length : logged()).toBe(1);
    }
  });
});

it('Next.js: only the fixed sentence with onlyUserMessages', async () => {
  provide(403);
  const plain = (await (await next(403, false)).json()) as Record<string, string>;
  expect(plain.error).toContain(MASKED);
  expect(plain.userMessage).toBeTruthy();
  const only = await (await next(403, false, { onlyUserMessages: true })).json();
  expect(only).toEqual({ error: plain.userMessage, userMessage: plain.userMessage });
  for (const status of [200, 403]) {
    provide(status);
    const text = await (await next(status, true, { onlyUserMessages: true })).text();
    expect(text).not.toContain('Not allowed');
    expect(text).toMatch(/"message":"[A-Z][^"]+\."/);
  }
});

it('a warning of the Bedrock backend names an ARN only by its last part', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
      stopReason: 'end_turn',
    })
  );
  const model = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc';
  const text = { type: 'text', text: 'Hi', cache_control: { type: 'ephemeral' } };
  const ir = await new AnthropicFrontendAdapter().toIR({
    model,
    max_tokens: 9,
    messages: [{ role: 'user', content: [text] }],
  } as never);
  const { warnings } = (await backendFor(403).execute!(ir)).metadata;
  expect(JSON.stringify(warnings)).toContain('as abc does not take them');
  expect(JSON.stringify(warnings)).not.toContain('123456789012');
});

describe('describeError of chatStream()', () => {
  const frontends: Array<() => FrontendAdapter> = [
    () => new AnthropicFrontendAdapter(),
    () => new OpenAIFrontendAdapter(),
    () => new GeminiFrontendAdapter(),
    () => new MistralFrontendAdapter(),
    () => new OllamaFrontendAdapter(),
    () => new GenericFrontendAdapter(),
  ];
  const request = (frontend: FrontendAdapter) =>
    frontend instanceof GeminiFrontendAdapter
      ? { model: 'x', contents: [{ role: 'user', parts: [{ text: 'Hi' }] }] }
      : { max_tokens: 9, ...JSON.parse(body(true)), metadata: { requestId: 'r', timestamp: 0 } };

  it.each(frontends.map((create) => [create().metadata.name, create] as const))(
    'the frontend %s gives only that text',
    async (_name, create) => {
      for (const status of [200, 403]) {
        provide(status);
        const frontend = create();
        const bridge = new Bridge(frontend, backendFor(status));
        const read = async (options: object) => {
          let text = '';
          for await (const chunk of bridge.chatStream(request(frontend) as never, options)) {
            text += typeof chunk === 'string' ? chunk : JSON.stringify(chunk);
          }
          return text;
        };
        const describeError = vi.fn((error: Error) => maskIdentifiers(error.message));
        const text = await read({ describeError });
        expect(text).toContain(MASKED);
        // Nor the details, which have the text of the provider too
        expect(text).not.toMatch(SECRET);
        expect(describeError).toHaveBeenCalledOnce();
        expect(isFull(describeError.mock.calls[0]![0])).toBe(true);
        // A program that uses the bridge itself gets all, as before
        expect(await read({})).toContain(FULL);
      }
    }
  );

  it('an error that is thrown in the stream keeps its code', async () => {
    const backend = backendFor(200);
    backend.executeStream = async function* () {
      yield { type: 'start', sequence: 0, metadata: { requestId: 'r', timestamp: 0 } } as never;
      throw new Error(FULL);
    };
    const events: unknown[] = [];
    const listener = vi.fn();
    const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
    bridge.on('stream:error' as never, listener as never);
    for await (const event of bridge.chatStream(JSON.parse(body(true)), {
      describeError: toUserMessage,
    })) {
      events.push(event);
    }
    expect(JSON.stringify(events)).toContain('error');
    expect(JSON.stringify(events)).not.toContain('Not allowed');
    expect(isFull(listener.mock.calls[0]?.[0].error)).toBe(true);
  });
});
