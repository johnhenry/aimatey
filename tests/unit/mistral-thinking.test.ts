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
import { createCachingMiddleware, createValidationMiddleware } from '@johnhenry/aimatey-middleware';
import type {
  BackendAdapter,
  IRChatRequest,
  IRMessage,
  IRStreamChunk,
} from '@johnhenry/aimatey-types';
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

describe('thinking goes back in the next request (#635)', () => {
  const system = { role: 'system' as const, content: 'Be brief.' };
  const question = { role: 'user' as const, content: '17 * 23?' };
  const next = { role: 'user' as const, content: 'And plus 1?' };
  const tools = [{ name: 'add', description: 'Adds', parameters: { type: 'object' as const } }];
  const whole = [thinking('Let me multiply. Done.'), text(ANSWER)];
  const of = (messages: IRMessage[], more: Partial<IRChatRequest> = {}): IRChatRequest => ({
    ...request(),
    messages,
    tools,
    ...more,
  });
  const reply = (message: object, finish_reason = 'stop') =>
    answer(
      () =>
        JSON.stringify({
          id: 'x',
          model: 'm',
          choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason }],
        }),
      'application/json'
    );
  const first = async (): Promise<IRMessage> => {
    reply({ content: whole });
    return (await mistral().execute(of([system, question]))).message;
  };
  const sentAnswer = (req: IRChatRequest, backend = mistral()) =>
    backend.fromIR(req).messages.find(({ role }) => role === 'assistant')?.content;

  it('without a stream, also from a stored history', async () => {
    const message = JSON.parse(JSON.stringify(await first())) as IRMessage;
    expect(message.content).toBe(ANSWER);
    expect(sentAnswer(of([system, question, message, next]))).toEqual(whole);

    reply({ content: 'ok' });
    const { metadata } = await mistral().execute(of([system, question, message, next]));
    expect((sent?.messages as Array<{ content: unknown }>)[2]?.content).toEqual(whole);
    expect(metadata.warnings).toBeUndefined();
  });

  it('from a stream, in one piece', async () => {
    answerStream(FULL);
    const chunks: IRStreamChunk[] = [];
    for await (const chunk of mistral().executeStream(of([system, question]))) chunks.push(chunk);
    const { message } = chunks.at(-1) as { message: IRMessage };
    expect(sentAnswer(of([system, question, message, next]))).toEqual(whole);
  });

  it('with the call of a tool, and later thinking too', async () => {
    const call = { id: 'c1', type: 'function', function: { name: 'add', arguments: '{"a":1}' } };
    reply({ content: [thinking('I need a tool.')], tool_calls: [call] }, 'tool_calls');
    const history: IRMessage[] = [system, question];
    history.push((await mistral().execute(of(history))).message, {
      role: 'tool',
      content: [{ type: 'tool_result', toolUseId: 'c1', content: '392' }],
    });
    reply({ content: whole });
    history.push((await mistral().execute(of(history))).message, next);
    expect(mistral().fromIR(of(history)).messages).toMatchObject([
      system,
      question,
      { content: [thinking('I need a tool.')], tool_calls: [call] },
      { role: 'tool', content: '392' },
      { content: whole },
      next,
    ]);
  });

  it.each<[string, (message: IRMessage) => IRChatRequest]>([
    ['the answer', (m) => of([system, question, { ...m, content: '[REDACTED]' }, next])],
    ['a message before it', (m) => of([system, { ...question, content: 'Hi' }, m, next])],
    ['the length of the history', (m) => of([system, m, next])],
    ['the system prompt', (m) => of([{ ...system, content: 'Be long.' }, question, m, next])],
    ['the tools', (m) => of([system, question, m, next], { tools: undefined })],
    [
      'the model',
      (m) => of([system, question, m, next], { parameters: { model: 'mistral-small-2603' } }),
    ],
  ])('not after a change of %s, with a warning', async (_name, change) => {
    const changed = change(await first());
    expect(typeof sentAnswer(changed)).toBe('string');
    reply({ content: 'ok' });
    const { metadata } = await mistral().execute(changed);
    expect(metadata.warnings).toMatchObject([
      { category: 'content-redacted', source: 'mistral-backend' },
    ]);
  });

  it.each([
    ['only thinking', [thinking('Let me')]],
    ['an empty text', [thinking('Let me'), text('')]],
  ])('not of an answer that was cut off: %s', async (_name, content) => {
    reply({ content }, 'length');
    const { message } = await mistral().execute(of([system, question]));
    const history = of([system, question, message, next]);
    expect(sentAnswer(history)).toBe('');
    reply({ content: 'ok' });
    expect((await mistral().execute(history)).metadata.warnings).toMatchObject([
      { category: 'content-redacted', message: expect.stringContaining('nothing but thinking') },
    ]);
  });

  it.each([{}, { content: 'x' }, { content: [null] }, { content: whole }, null, 3])(
    'not with %j in the metadata',
    (kept) => {
      const message = { role: 'assistant' as const, content: 'a', metadata: { mistral: kept } };
      expect(sentAnswer(of([question, message as IRMessage, next]))).toBe('a');
    }
  );

  it('a subclass with its own fromIR() decides what is sent', async () => {
    class Own extends MistralBackendAdapter {
      override fromIR(ir: IRChatRequest) {
        return { ...super.fromIR(ir), safe_prompt: true };
      }
    }
    const own = new Own({ apiKey: 'k' });
    answerStream(FULL);
    await collect(own);
    expect(sent).toMatchObject({ safe_prompt: true, stream: true });
    sent = undefined;
    answer(() => '{}', 'application/json');
    await own.execute(request()).catch(() => {});
    expect(sent).toMatchObject({ safe_prompt: true });
  });

  it('never to another provider, and no metadata without thinking', async () => {
    const message = await first();
    const other = new OpenAIBackendAdapter({ apiKey: 'k' });
    expect(JSON.stringify(other.fromIR(of([system, question, message, next])))).not.toContain(
      'multiply'
    );
    reply({ content: ANSWER });
    expect((await mistral().execute(of([question]))).message).toEqual({
      role: 'assistant',
      content: ANSWER,
    });
  });

  it('an answer with only thinking is not empty for the validation middleware', async () => {
    reply({ content: [thinking('Hm')] }, 'length');
    const { message } = await mistral().execute(of([question]));
    const pass = () => Promise.resolve('passed' as never);
    const context = { request: of([question, message, next]), metadata: {}, config: {} };
    await expect(createValidationMiddleware()(context as never, pass)).resolves.toBe('passed');
  });
});

describe('the reasoning_effort of an OpenAI client (#635)', () => {
  const ask = async (model: string, reasoning_effort: string) => {
    const body = {
      id: 'x',
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: 'a' }, finish_reason: 'stop' }],
    };
    answer(() => JSON.stringify(body), 'application/json');
    const ir = await new OpenAIFrontendAdapter().toIR({
      model,
      messages: [{ role: 'user', content: 'q' }],
      reasoning_effort,
    });
    const { metadata } = await mistral().execute(ir);
    return [sent?.reasoning_effort, metadata.warnings?.map(({ category }) => category)];
  };

  it.each([
    ['mistral-large-4-0', 'none', 'low'],
    ['mistral-large-4-0', 'minimal', 'low'],
    ['mistral-large-4-0', 'xhigh', 'high'],
    ['mistral-small-2603', 'low', 'none'],
    ['mistral-small-2603', 'medium', 'high'],
    ['zai-glm-5-3', 'xhigh', 'max'],
  ])('%s: %s is sent as %s', async (model, asked, effort) => {
    expect(await ask(model, asked)).toEqual([effort, ['parameter-normalized']]);
  });

  it('is sent as it is when the model takes it', async () => {
    expect(await ask('mistral-large-4-0', 'medium')).toEqual(['medium', undefined]);
  });

  it.each([
    ['mistral-5-flash', 'high'],
    ['mistral-large-4-0', 'toString'],
  ])('%s does not get %s', async (model, asked) => {
    expect(await ask(model, asked)).toEqual([undefined, ['parameter-unsupported']]);
  });

  it('the setting of the IR comes first', () => {
    const custom = { reasoning_effort: 'high', openai: { reasoning_effort: 'none' } };
    expect(mistral().fromIR(request(custom)).reasoning_effort).toBe('high');
  });

  it('another effort is another entry of the cache', async () => {
    const cached = createCachingMiddleware({ unidentified: 'share' });
    let calls = 0;
    const run = (effort: string) =>
      cached(
        { request: request({ reasoning_effort: effort }), metadata: {}, config: {} } as never,
        () =>
          Promise.resolve({
            message: { role: 'assistant', content: String(++calls) },
            finishReason: 'stop',
            metadata: request().metadata,
          } as never)
      );
    await run('low');
    await run('low');
    await run('high');
    expect(calls).toBe(2);
  });
});
