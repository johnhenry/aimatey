/**
 * `transformText` of a bridge, and `transformChunk` of the Next.js handler, get the
 * text of the answer with every frontend (#457).
 */

import { describe, expect, it, vi } from 'vitest';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import { Bridge } from '@johnhenry/aimatey-core';
import { transformStreamText } from '@johnhenry/aimatey-utils';
import {
  AnthropicFrontendAdapter,
  ChromeAIFrontendAdapter,
  GeminiFrontendAdapter,
  GenericFrontendAdapter,
  MistralFrontendAdapter,
  OllamaFrontendAdapter,
  OllamaGenerateFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import type {
  BackendAdapter,
  FrontendAdapter,
  IRChatRequest,
  IRStreamChunk,
  MessageContent,
} from '@johnhenry/aimatey-types';

const chunks = (content: string | MessageContent[] = 'my secret') =>
  [
    { type: 'start', sequence: 0, metadata: { requestId: 'r', timestamp: 0, provenance: {} } },
    { type: 'content', sequence: 1, delta: 'my ', accumulated: 'my ' },
    { type: 'content', sequence: 2, delta: 'secret', accumulated: 'my secret' },
    { type: 'done', sequence: 3, finishReason: 'stop', message: { role: 'assistant', content } },
  ] as IRStreamChunk[];

async function* streamOf(items: IRStreamChunk[]) {
  yield* items;
}

const backend = {
  metadata: { name: 'fake', version: '1', provider: 'Fake', capabilities: { streaming: true } },
  executeStream: () => streamOf(chunks()),
  execute: (request: IRChatRequest) =>
    Promise.resolve({
      message: { role: 'assistant', content: 'my secret' },
      finishReason: 'stop',
      metadata: request.metadata,
      raw: { text: 'my secret' },
    }),
} as unknown as BackendAdapter;

const hide = (text: string) => text.replace('secret', '***');

const frontends: Array<[string, () => FrontendAdapter, object]> = [
  ['OpenAI', () => new OpenAIFrontendAdapter(), {}],
  ['Anthropic', () => new AnthropicFrontendAdapter(), { max_tokens: 9 }],
  ['Gemini', () => new GeminiFrontendAdapter(), { contents: [{ parts: [{ text: 'hi' }] }] }],
  ['Mistral', () => new MistralFrontendAdapter(), {}],
  ['Ollama chat', () => new OllamaFrontendAdapter(), {}],
  ['Ollama generate', () => new OllamaGenerateFrontendAdapter(), { prompt: 'hi' }],
  ['Chrome AI', () => new ChromeAIFrontendAdapter(), { prompt: 'hi', initialPrompts: [] }],
  [
    'Generic',
    () => new GenericFrontendAdapter(),
    { metadata: { requestId: 'r', timestamp: 0, provenance: {} } },
  ],
];

describe.each(frontends)('%s', (_, create, extra) => {
  const body = { model: 'm', messages: [{ role: 'user', content: 'hi' }], ...extra };

  it('transformText of chatStream() gets the text, and no old text is left', async () => {
    const transformText = vi.fn(hide);
    const bridge = new Bridge(create(), backend);
    let sent = '';
    for await (const chunk of bridge.chatStream(body as never, { transformText })) {
      sent += JSON.stringify(chunk);
    }
    expect(transformText.mock.calls).toEqual([['my '], ['secret']]);
    expect(sent).toContain('***');
    expect(sent).not.toContain('secret');
  });

  it('transformText of chat() gets the whole text, and no old text is left', async () => {
    const transformText = vi.fn(hide);
    const bridge = new Bridge(create(), backend);
    const sent = JSON.stringify(await bridge.chat(body as never, { transformText }));
    expect(transformText.mock.calls).toEqual([['my secret']]);
    expect(sent).toContain('my ***');
    expect(sent).not.toContain('secret');
  });
});

const irRequest = {
  messages: [{ role: 'user', content: 'hi' }],
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

it('executeIR() and executeIRStream() use transformText too', async () => {
  const bridge = new Bridge(new GenericFrontendAdapter(), backend);
  const sent: unknown[] = [await bridge.executeIR(irRequest, { transformText: hide })];
  for await (const chunk of bridge.executeIRStream(irRequest, { transformText: hide })) {
    sent.push(chunk);
  }
  expect(JSON.stringify(sent)).toContain('***');
  expect(JSON.stringify(sent)).not.toContain('secret');
});

it('middleware gets the text from before the change', async () => {
  const bridge = new Bridge(new GenericFrontendAdapter(), backend);
  const seen: unknown[] = [];
  bridge.use(async (_context, next) => {
    const response = await next();
    seen.push(response.message.content);
    return response;
  });
  await bridge.chat(irRequest, { transformText: hide });
  expect(seen).toEqual(['my secret']);
});

describe.each([
  ['undefined', () => undefined, 'undefined'],
  ['null', () => null, 'null'],
  ['a promise', async (text: string) => text, 'a promise'],
  ['a promise that fails', () => Promise.reject(new Error('secret')), 'a promise'],
])('a function that returns %s', (_, wrong, name) => {
  const transform = wrong as unknown as (text: string) => string;
  const bridge = new Bridge(new GenericFrontendAdapter(), backend);

  it('fails the request with a TypeError that does not have the text', async () => {
    const stream = async () => {
      for await (const _chunk of bridge.chatStream(irRequest, { transformText: transform }));
    };
    const single = () => bridge.chat(irRequest, { transformText: transform });
    for (const run of [stream, single]) {
      const error = (await run().then(
        () => undefined,
        (e: unknown) => e
      )) as Error;
      expect(error.cause).toBeInstanceOf(TypeError);
      expect(error.message).toContain(`must return a string, but returned ${name}`);
      expect(error.message).not.toMatch(/my|secret/);
    }
  });

  it('the client of the Next.js handler gets the error', async () => {
    const handler = createChatHandler({
      // This frontend sends an event for an error.
      bridge: new Bridge(new OpenAIFrontendAdapter(), backend),
      transformChunk: transform,
    });
    const body = { model: 'm', messages: [{ role: 'user', content: 'hi' }] };
    const response = await handler(
      new Request('http://localhost/api/chat', { method: 'POST', body: JSON.stringify(body) })
    );
    const sent = await response.text();
    expect(sent).toContain('"error"');
    expect(sent).toContain(`but returned ${name}`);
    expect(sent).not.toMatch(/my |secret/);
  });
});

// The handler passes on `messages` and no other format of a request.
describe.each(frontends.filter(([name]) => /OpenAI|Mistral|Ollama chat|Anthropic/.test(name)))(
  'createChatHandler with %s',
  (_, create) => {
    it('transformChunk gets the text', async () => {
      const transformChunk = vi.fn(hide);
      const handler = createChatHandler({ bridge: new Bridge(create(), backend), transformChunk });
      const response = await handler(
        new Request('http://localhost/api/chat', {
          method: 'POST',
          body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
        })
      );
      const sent = await response.text();
      expect(transformChunk.mock.calls).toEqual([['my '], ['secret']]);
      expect(sent).toContain('***');
      expect(sent).not.toContain('secret');
    });

    it('transformChunk gets the text of a request with `stream: false`', async () => {
      const handler = createChatHandler({
        bridge: new Bridge(create(), backend),
        transformChunk: hide,
      });
      const response = await handler(
        new Request('http://localhost/api/chat', {
          method: 'POST',
          body: JSON.stringify({
            model: 'm',
            stream: false,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        })
      );
      const sent = await response.text();
      expect(sent).toContain('my ***');
      expect(sent).not.toContain('secret');
    });
  }
);

describe('transformStreamText', () => {
  const run = async (items: IRStreamChunk[], transform = hide) => {
    const seen: IRStreamChunk[] = [];
    for await (const chunk of transformStreamText(streamOf(items), transform)) seen.push(chunk);
    return seen;
  };

  it('changes `accumulated` and the message too', async () => {
    expect((await run(chunks())).slice(1)).toMatchObject([
      { delta: 'my ', accumulated: 'my ' },
      { delta: '***', accumulated: 'my ***' },
      { type: 'done', message: { content: 'my ***' } },
    ]);
  });

  it('adds no `accumulated` where there was none', async () => {
    const [, content] = await run([
      chunks()[0]!,
      { type: 'content', sequence: 1, delta: 'secret' } as IRStreamChunk,
    ]);
    expect(content).toEqual({ type: 'content', sequence: 1, delta: '***' });
  });

  it('keeps the other blocks of the message', async () => {
    const tool = { type: 'tool_use', id: 't', name: 'f', input: { a: 'secret' } } as const;
    const text = (value: string) => ({ type: 'text', text: value }) as const;
    const done = (await run(chunks([text('my '), tool, text('secret')]))).at(-1);
    expect(done).toMatchObject({ message: { content: [text('my ***'), tool] } });
  });

  it('changes the text of a message that came without chunks', async () => {
    const [done] = await run([chunks().at(-1)!]);
    expect(done).toMatchObject({ message: { content: 'my ***' } });
  });
});

it('without transformText the stream is the same', async () => {
  const bridge = new Bridge(new GenericFrontendAdapter(), backend);
  const request = {
    messages: [{ role: 'user', content: 'hi' }],
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  } as IRChatRequest;
  let text = '';
  for await (const chunk of bridge.chatStream(request)) {
    if (chunk.type === 'content') text += chunk.delta;
  }
  expect(text).toBe('my secret');
});
