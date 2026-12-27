/** `ai-matey proxy` between a client and a provider, both over HTTP (#525). */

import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnthropicBackendAdapter, OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { createHandler } from '../../packages/cli/src/proxy.js';

let servers: Server[] = [];
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  servers = [];
  vi.restoreAllMocks();
});

async function listen(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const sse = (events: any[], named: boolean): string =>
  events
    .map((e) => `${named ? `event: ${e.type}\n` : ''}data: ${named ? JSON.stringify(e) : e}\n\n`)
    .join('');

const usage = { input_tokens: 5, output_tokens: 9 };
const counts = { prompt_tokens: 5, completion_tokens: 9, total_tokens: 14 };
const args = '{"city":"Oslo"}';

/** What the providers answer: a call of the tool, and text when they get its result. */
const providers = {
  anthropic(body: any) {
    const done = JSON.stringify(body.messages).includes('tool_result');
    const block = done
      ? { type: 'text', text: 'Rain' }
      : { type: 'tool_use', id: 't1', name: 'weather', input: JSON.parse(args) };
    const reason = done ? 'end_turn' : 'tool_use';
    const message = { id: 'm', type: 'message', role: 'assistant', model: 'claude-x', usage };
    if (!body.stream) return { ...message, content: [block], stop_reason: reason };
    const delta = done
      ? { type: 'text_delta', text: 'Rain' }
      : { type: 'input_json_delta', partial_json: args };
    const events = [
      { type: 'message_start', message: { ...message, content: [] } },
      {
        type: 'content_block_start',
        index: 0,
        content_block: done ? { type: 'text', text: '' } : { ...block, input: {} },
      },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 9 } },
      { type: 'message_stop' },
    ];
    return sse(events, true);
  },
  openai(body: any) {
    const done = body.messages.some(({ role }: any) => role === 'tool');
    const call = { id: 't1', type: 'function', function: { name: 'weather', arguments: args } };
    const text = done ? { content: 'Rain' } : { content: null };
    const finish_reason = done ? 'stop' : 'tool_calls';
    const base = { id: 'c', created: 1, model: 'gpt-x' };
    if (!body.stream) {
      const message = { role: 'assistant', ...text, ...(!done && { tool_calls: [call] }) };
      return { ...base, choices: [{ index: 0, message, finish_reason }], usage: counts };
    }
    const delta = {
      role: 'assistant',
      ...text,
      ...(!done && { tool_calls: [{ index: 0, ...call }] }),
    };
    const chunks = [
      { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
      { ...base, choices: [{ index: 0, delta: {}, finish_reason }] },
      { ...base, choices: [], usage: counts },
    ];
    return sse([...chunks.map((c) => JSON.stringify(c)), '[DONE]'], false);
  },
};
type Provider = keyof typeof providers;

/** A proxy in front of a fake provider. `sent` is what the provider got. */
async function start(format: string, provider: Provider, answer?: () => Response) {
  const sent: Array<{ body: any; headers: Record<string, any> }> = [];
  const upstream = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    sent.push({ body, headers: req.headers });
    if (answer) {
      const response = answer();
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
      return;
    }
    const result = providers[provider](body);
    const stream = typeof result === 'string';
    res.writeHead(200, { 'content-type': stream ? 'text/event-stream' : 'application/json' });
    res.end(stream ? result : JSON.stringify(result));
  });
  const Backend = provider === 'openai' ? OpenAIBackendAdapter : AnthropicBackendAdapter;
  const backend = new Backend({ apiKey: 'own-key', baseURL: `${upstream}/v1` }) as BackendAdapter;
  const handler = createHandler(backend, format, false);
  const url = await listen((req, res) => void handler(req, res));
  const post = (path: string, body: object | string, headers: Record<string, string> = {}) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  return { sent, post, url };
}

const events = (text: string): any[] =>
  text
    .split(/\r?\n\r?\n/)
    .map((event) => /^data: (.*)$/m.exec(event)?.[1])
    .filter((data) => data !== undefined)
    .map((data) => (data === '[DONE]' ? data : JSON.parse(data)));

const schema = { type: 'object', properties: { city: { type: 'string' } } };

/** One round of a client of the Anthropic API: the content of the answer and why it stopped. */
async function askAnthropic(post: any, messages: any[], stream: boolean) {
  const response = await post('/v1/messages', {
    model: 'claude-x',
    max_tokens: 2000,
    system: 'Be brief.',
    tools: [{ name: 'weather', description: 'The weather', input_schema: schema }],
    tool_choice: { type: 'any' },
    thinking: { type: 'enabled', budget_tokens: 1024 },
    messages,
    ...(stream && { stream }),
  });
  expect(response.status).toBe(200);
  if (!stream) {
    const { type, content, stop_reason, usage: used } = await response.json();
    expect({ type, usage: used }).toEqual({ type: 'message', usage });
    return { content, reason: stop_reason };
  }
  const text = await response.text();
  const got = events(text);
  expect(text.match(/^event: .*$/gm)).toEqual(got.map(({ type }) => `event: ${type}`));
  expect([got[0].type, got.at(-1).type]).toEqual(['message_start', 'message_stop']);
  const { content_block: block } = got.find(({ type }) => type === 'content_block_start');
  const deltas = got.filter(({ type }) => type === 'content_block_delta').map((e) => e.delta);
  const joined = deltas.map((d) => d.text ?? d.partial_json).join('');
  return {
    content: [
      block.type === 'text' ? { ...block, text: joined } : { ...block, input: JSON.parse(joined) },
    ],
    reason: got.find(({ type }) => type === 'message_delta').delta.stop_reason,
  };
}

/** The same for a client of the OpenAI API. */
async function askOpenAI(post: any, messages: any[], stream: boolean) {
  const response = await post('/chat/completions', {
    model: 'gpt-x',
    messages: [{ role: 'developer', content: 'Be brief.' }, ...messages],
    tools: [
      {
        type: 'function',
        function: { name: 'weather', description: 'The weather', parameters: schema },
      },
    ],
    tool_choice: 'required',
    max_completion_tokens: 2000,
    stop: null,
    ...(stream && { stream }),
  });
  expect(response.status).toBe(200);
  if (!stream) {
    const { choices, usage: used } = await response.json();
    expect(used).toEqual(counts);
    return { message: choices[0].message, reason: choices[0].finish_reason };
  }
  const got = events(await response.text());
  expect(got.pop()).toBe('[DONE]');
  const deltas = got.map(({ choices }) => choices[0].delta);
  const calls = deltas.flatMap(({ tool_calls = [] }) => tool_calls);
  return {
    message: {
      role: 'assistant',
      content: deltas.map(({ content }) => content ?? '').join('') || null,
      ...(calls.length > 0 && {
        tool_calls: [
          {
            id: calls[0].id,
            type: 'function',
            function: {
              name: calls[0].function.name,
              arguments: calls.map((call) => call.function.arguments).join(''),
            },
          },
        ],
      }),
    },
    reason: got.at(-1).choices[0].finish_reason,
  };
}

describe.each([false, true])('a loop with a tool, stream: %s', (stream) => {
  describe.each(['anthropic', 'openai'] as const)('provider: %s', (provider) => {
    /** Both requests have the tool, and the second its result. */
    function expectSent(sent: Array<{ body: any; headers: Record<string, any> }>) {
      expect(sent).toHaveLength(2);
      for (const { body, headers } of sent) {
        // The key of the client stays here
        expect(headers[provider === 'openai' ? 'authorization' : 'x-api-key']).toContain('own-key');
        expect(JSON.stringify(headers)).not.toContain('client-key');
        if (provider === 'openai') {
          expect(body.tools[0].function).toMatchObject({ name: 'weather', parameters: schema });
          expect(body.tool_choice).toBe('required');
          expect(body.messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
        } else {
          expect(body.tools[0]).toMatchObject({ name: 'weather', input_schema: schema });
          expect(body.tool_choice).toEqual({ type: 'any' });
          expect(body.system).toBe('Be brief.');
        }
        expect(body.max_tokens).toBe(2000);
      }
      const [call, result] = sent[1]!.body.messages.slice(-2);
      if (provider === 'openai') {
        expect(call.tool_calls[0]).toMatchObject({ id: 't1', function: { name: 'weather' } });
        expect(JSON.parse(call.tool_calls[0].function.arguments)).toEqual({ city: 'Oslo' });
        expect(result).toMatchObject({ role: 'tool', tool_call_id: 't1', content: '12 mm' });
      } else {
        expect(call.content[0]).toMatchObject({
          type: 'tool_use',
          id: 't1',
          input: JSON.parse(args),
        });
        expect(result.content[0]).toMatchObject({
          type: 'tool_result',
          tool_use_id: 't1',
          content: '12 mm',
        });
      }
    }

    it('a client of the Anthropic API', async () => {
      const { sent, post } = await start('anthropic', provider);
      const ask = (path: string, body: object) => post(path, body, { 'x-api-key': 'client-key' });
      const messages: any[] = [{ role: 'user', content: 'Weather in Oslo?' }];
      const first = await askAnthropic(ask, messages, stream);
      expect(first).toEqual({
        content: [{ type: 'tool_use', id: 't1', name: 'weather', input: { city: 'Oslo' } }],
        reason: 'tool_use',
      });
      messages.push(
        { role: 'assistant', content: first.content },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: '12 mm' }],
        }
      );
      expect(await askAnthropic(ask, messages, stream)).toEqual({
        content: [{ type: 'text', text: 'Rain' }],
        reason: 'end_turn',
      });
      expectSent(sent);
      if (provider === 'anthropic') {
        expect(sent[0]!.body.thinking).toEqual({ type: 'enabled', budget_tokens: 1024 });
      }
    });

    it('a client of the OpenAI API', async () => {
      const { sent, post } = await start('openai', provider);
      const ask = (path: string, body: object) =>
        post(path, body, { authorization: 'Bearer client-key' });
      const messages: any[] = [{ role: 'user', content: 'Weather in Oslo?' }];
      const first = await askOpenAI(ask, messages, stream);
      expect(first).toMatchObject({
        message: {
          content: null,
          tool_calls: [
            { id: 't1', type: 'function', function: { name: 'weather', arguments: args } },
          ],
        },
        reason: 'tool_calls',
      });
      messages.push(first.message, { role: 'tool', tool_call_id: 't1', content: '12 mm' });
      expect(await askOpenAI(ask, messages, stream)).toMatchObject({
        message: { content: 'Rain' },
        reason: 'stop',
      });
      expectSent(sent);
    });
  });
});

it('the stream helpers of the official SDKs read the answers', async () => {
  const messages = [{ role: 'user' as const, content: 'Weather in Oslo?' }];
  const { url } = await start('anthropic', 'openai');
  const anthropic = new Anthropic({ apiKey: 'client-key', baseURL: url, maxRetries: 0 });
  const message = await anthropic.messages
    .stream({ model: 'm', max_tokens: 9, messages })
    .finalMessage();
  expect(message).toMatchObject({
    content: [{ type: 'tool_use', name: 'weather', input: { city: 'Oslo' } }],
    stop_reason: 'tool_use',
  });

  const other = await start('openai', 'anthropic');
  const openai = new OpenAI({ apiKey: 'client-key', baseURL: other.url, maxRetries: 0 });
  const { choices } = await openai.chat.completions
    .stream({ model: 'm', messages })
    .finalChatCompletion();
  expect(choices[0]).toMatchObject({
    message: { tool_calls: [{ function: { name: 'weather', arguments: args } }] },
    finish_reason: 'tool_calls',
  });
});

it('passes on images, documents, `system` as a list, `cache_control`, and stop sequences', async () => {
  const { sent, post } = await start('anthropic', 'anthropic');
  const mark = { type: 'ephemeral' };
  const system = [{ type: 'text', text: 'Be brief.', cache_control: mark }];
  const content = [
    { type: 'text', text: 'What is it?', cache_control: mark },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'BBBB' } },
  ];
  await post('/v1/messages', {
    model: 'claude-x',
    max_tokens: 9,
    cache_control: mark,
    system,
    stop_sequences: ['END'],
    messages: [{ role: 'user', content }],
  });
  const { body } = sent[0]!;
  expect(body.messages).toEqual([{ role: 'user', content }]);
  expect(body).toMatchObject({ system, cache_control: mark });
  expect(body.stop_sequences).toEqual(['END']);

  const openai = await start('openai', 'openai');
  const image = { type: 'image_url', image_url: { url: 'https://a.test/b.png' } };
  await openai.post('/v1/chat/completions', {
    model: 'gpt-x',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'What?' }, image] }],
    stop: 'END',
  });
  expect(openai.sent[0]!.body.messages[0].content[1]).toMatchObject(image);
  expect([openai.sent[0]!.body.stop].flat()).toEqual(['END']);
});

describe('errors', () => {
  const ask = { model: 'm', max_tokens: 9, messages: [{ role: 'user', content: 'Hi' }] };
  const failing =
    (status: number, headers: Record<string, string> = {}) =>
    () =>
      Response.json({ error: { message: 'Not now', type: 'x' } }, { status, headers });

  it.each([false, true])('have the status of the provider, stream: %s', async (stream) => {
    for (const [status, type, openaiType] of [
      [400, 'invalid_request_error', 'invalid_request_error'],
      [401, 'authentication_error', 'invalid_request_error'],
      [429, 'rate_limit_error', 'rate_limit_error'],
      [503, 'api_error', 'api_error'],
    ] as const) {
      const anthropic = await start(
        'anthropic',
        'anthropic',
        failing(status, { 'retry-after': '7' })
      );
      const response = await anthropic.post('/v1/messages', { ...ask, stream });
      expect(response.status).toBe(status);
      expect(response.headers.get('retry-after')).toBe('7');
      expect(await response.json()).toEqual({
        type: 'error',
        error: { type, message: expect.stringContaining('Not now') },
      });
      const openai = await start('openai', 'openai', failing(status));
      const other = await openai.post('/chat/completions', { ...ask, stream });
      expect(other.status).toBe(status);
      expect((await other.json()).error).toMatchObject({
        type: openaiType,
        message: expect.stringContaining('Not now'),
      });
    }
  });

  it.each([
    [400, 'INVALID_ARGUMENT'],
    [404, 'NOT_FOUND'],
    [422, 'INVALID_ARGUMENT'],
    [429, 'RESOURCE_EXHAUSTED'],
    [500, 'INTERNAL'],
    [503, 'UNAVAILABLE'],
  ])('Gemini: the body has the status too, %i', async (status, name) => {
    const { post } = await start('gemini', 'openai', failing(status));
    for (const method of ['generateContent', 'streamGenerateContent']) {
      const response = await post(`/v1beta/models/m:${method}`, {
        contents: [{ parts: [{ text: 'Hi' }] }],
      });
      expect(response.status).toBe(status);
      expect((await response.json()).error).toMatchObject({ code: status, status: name });
    }
  });

  it.each([false, true])('502 without a provider, stream: %s', async (stream) => {
    const backend = new OpenAIBackendAdapter({ apiKey: 'k', baseURL: 'http://127.0.0.1:1/v1' });
    const handler = createHandler(backend as BackendAdapter, 'anthropic', false);
    const url = await listen((req, res) => void handler(req, res));
    const response = await fetch(url, { method: 'POST', body: JSON.stringify({ ...ask, stream }) });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ type: 'error', error: { type: 'api_error' } });
  });

  it.each([
    ['anthropic', false],
    ['anthropic', true],
    ['openai', false],
    // Its stream has begun with the headers of the provider, so the error comes in the stream
  ] as const)('502 when the %s provider hangs up, stream: %s', async (provider, stream) => {
    const upstream = await listen((_, res) => {
      res.writeHead(200, { 'content-type': stream ? 'text/event-stream' : 'application/json' });
      res.write(stream ? ': hello\n\n' : '{');
      setTimeout(() => res.destroy(), 20);
    });
    const Backend = provider === 'openai' ? OpenAIBackendAdapter : AnthropicBackendAdapter;
    const backend = new Backend({ apiKey: 'k', baseURL: `${upstream}/v1` }) as BackendAdapter;
    const handler = createHandler(backend, provider, false);
    const url = await listen((req, res) => void handler(req, res));
    const response = await fetch(url, { method: 'POST', body: JSON.stringify({ ...ask, stream }) });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { type: 'api_error' } });
  });

  it.each([
    [{ stream: 'true' }, '`stream` must be true or false'],
    [{ temperature: '0.5' }, 'Temperature must be a number'],
    [{ messages: [{ role: 'function', name: 'f', content: 'x' }] }, 'role: function'],
    [{ tools: [{ type: 'custom', custom: { name: 'c' } }] }, 'type "custom"'],
    [
      { messages: [{ role: 'user', content: [{ type: 'file', file: { file_id: 'f' } }] }] },
      'file_id',
    ],
    [{ messages: [{ role: 'user', content: [{ type: 'video_url' }] }] }, 'type "video_url"'],
  ])('400 with a text that says what is wrong: %j', async (fields, text) => {
    const { sent, post } = await start('openai', 'openai');
    const response = await post('/', { ...ask, ...fields });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain(text);
    expect(sent).toHaveLength(0);
  });

  it.each([
    [Object.assign(new Error('Slow'), { status: 429, headers: { 'retry-after': '3' } }), 429, '3'],
    [new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }), 502, null],
    [new TypeError('fetch failed'), 502, null],
    [new TypeError('x is not a function'), 500, null],
  ])('of a backend module of its own: %s', async (error, status, retryAfter) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const backend = new OpenAIBackendAdapter({ apiKey: 'k' });
    vi.spyOn(backend, 'execute').mockRejectedValue(error);
    const handler = createHandler(backend as BackendAdapter, 'openai', false);
    const url = await listen((req, res) => void handler(req, res));
    const response = await fetch(url, { method: 'POST', body: JSON.stringify(ask) });
    expect(response.status).toBe(status);
    expect(response.headers.get('retry-after')).toBe(retryAfter);
  });

  it('a backend that throws a text', async () => {
    const backend = new OpenAIBackendAdapter({ apiKey: 'k' });
    vi.spyOn(backend, 'execute').mockRejectedValue('Out of paper');
    const handler = createHandler(backend as BackendAdapter, 'openai', false);
    const url = await listen((req, res) => void handler(req, res));
    const response = await fetch(url, { method: 'POST', body: JSON.stringify(ask) });
    expect(response.status).toBe(500);
    const { error } = await response.json();
    expect(error.message).toContain('Out of paper');
    expect(JSON.stringify(error)).not.toMatch(/middleware/i);
  });

  it.each([
    ['openai', '{not json', { error: { type: 'invalid_request_error' } }],
    ['openai', {}, { error: { type: 'invalid_request_error' } }],
    [
      'anthropic',
      { messages: [null] },
      { type: 'error', error: { type: 'invalid_request_error' } },
    ],
    ['anthropic', { ...ask, max_tokens: '9' }, { type: 'error' }],
    ['gemini', { contents: [{}] }, { error: { code: 400, status: 'INVALID_ARGUMENT' } }],
    [
      'openai',
      { ...ask, stop: 5 },
      { error: { message: expect.stringContaining('stop must be') } },
    ],
    ['openai', { ...ask, stop: ['a', 5] }, { error: { type: 'invalid_request_error' } }],
    ['anthropic', { ...ask, stop_sequences: 5 }, { type: 'error' }],
    [
      'gemini',
      { contents: [{ parts: [{ text: 'Hi' }] }], generationConfig: { stopSequences: 5 } },
      { error: { code: 400, status: 'INVALID_ARGUMENT' } },
    ],
    ['ollama', { ...ask, options: { stop: 5 } }, { error: expect.any(String) }],
    ['ollama', [], { error: expect.any(String) }],
    ['mistral', {}, { object: 'error', type: 'invalid_request_error' }],
  ])('400 for a request that is not valid: %s %j', async (format, body, error) => {
    const { sent, post } = await start(format, 'openai');
    const response = await post('/', body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject(error);
    expect(sent).toHaveLength(0);
  });
});

describe('is not stricter than the provider', () => {
  const messages = [{ role: 'user', content: 'Hi' }];
  const png = 'data:image/png;base64,AAAA';

  it.each([false, true])('numbers out of the limits, stream: %s', async (stream) => {
    const { sent, post } = await start('openai', 'openai');
    const fields = { temperature: 2.5, top_p: 2, frequency_penalty: 3, max_tokens: 0 };
    const response = await post('/', { model: 'm', messages, stream, ...fields });
    expect(response.status).toBe(200);
    expect(sent[0]!.body).toMatchObject(fields);
  });

  it('messages without text: a system message is left out, others stay', async () => {
    const { sent, post } = await start('openai', 'openai');
    const response = await post('/', {
      model: 'm',
      messages: [
        { role: 'system', content: '' },
        ...messages,
        { role: 'assistant', content: '' },
        { role: 'user', content: [] },
      ],
    });
    expect(response.status).toBe(200);
    expect(sent[0]!.body.messages).toEqual([
      ...messages,
      { role: 'assistant', content: '' },
      { role: 'user', content: '' },
    ]);
  });

  it('OpenAI: `refusal` and `file` parts', async () => {
    const { sent, post } = await start('openai', 'anthropic');
    const pdf = { filename: 'a.pdf', file_data: 'data:application/pdf;base64,AAAA' };
    const response = await post('/', {
      model: 'm',
      messages: [
        ...messages,
        { role: 'assistant', content: [{ type: 'refusal', refusal: 'No.' }] },
        { role: 'user', content: [{ type: 'file', file: pdf }] },
      ],
    });
    expect(response.status).toBe(200);
    const [, refusal, file] = sent[0]!.body.messages;
    expect(refusal.content).toEqual([{ type: 'text', text: 'No.' }]);
    expect(file.content[0]).toMatchObject({
      type: 'document',
      title: 'a.pdf',
      source: { type: 'base64', media_type: 'application/pdf', data: 'AAAA' },
    });
  });

  it.each([png, { url: png }])('Mistral: `image_url` as %j', async (image_url) => {
    const { sent, post } = await start('mistral', 'openai');
    const content = [
      { type: 'text', text: 'Look' },
      { type: 'image_url', image_url },
    ];
    await post('/', { model: 'm', messages: [{ role: 'user', content }] });
    expect(sent[0]!.body.messages[0].content[1]).toEqual({
      type: 'image_url',
      image_url: { url: png },
    });
  });

  it.each([
    [[null], 'must be an object'],
    [[{ type: 'image_url' }], 'image_url'],
    [[{ type: 'document_url', document_url: 5 }], 'document_url'],
  ])('Mistral: 400 for the content %j', async (content, text) => {
    const { sent, post } = await start('mistral', 'openai');
    const response = await post('/', { model: 'm', messages: [{ role: 'user', content }] });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(text);
    expect(sent).toHaveLength(0);
  });

  it.each([{ content: null }, {}])('Mistral: the provider judges %j', async (fields) => {
    const { sent, post } = await start('mistral', 'openai');
    await post('/', { model: 'm', messages: [...messages, { role: 'assistant', ...fields }] });
    expect(sent[0]!.body.messages[1]).toEqual({ role: 'assistant', content: '' });
  });

  it('Ollama: `num_predict: -1` is no limit', async () => {
    const { sent, post } = await start('ollama', 'openai');
    const body = { model: 'm', messages, stream: false, options: { num_predict: -1 } };
    expect((await post('/api/chat', body)).status).toBe(200);
    expect(sent[0]!.body).not.toHaveProperty('max_tokens');
  });
});

it.each([
  ['openai', '/'],
  ['anthropic', '/'],
  ['gemini', '/v1beta/models/asked:streamGenerateContent?alt=sse'],
  ['ollama', '/api/chat'],
  ['mistral', '/'],
])('a stream names the model, not the backend: %s', async (format, path) => {
  const { post } = await start(format, 'openai');
  const messages = [{ role: 'user', content: 'Hi' }];
  const contents = [{ parts: [{ text: 'Hi' }] }];
  const body = format === 'gemini' ? { contents } : { model: 'asked', messages, stream: true };
  const text = await (await post(path, body)).text();
  expect(text).toMatch(/"(model|modelVersion)":"(asked|gpt-x)"/);
  expect(text).not.toMatch(/openai-backend|unknown|mistral-small/);
});

describe('streams of the other formats', () => {
  const messages = [{ role: 'user', content: 'Weather in Oslo?' }];

  it('Gemini, which has the model and the stream in the URL', async () => {
    const { sent, post } = await start('gemini', 'openai');
    const body = { contents: [{ role: 'user', parts: [{ text: 'Weather in Oslo?' }] }] };
    const path = '/v1beta/models/gemini-x:streamGenerateContent';
    const lines = events(await (await post(`${path}?alt=sse`, body)).text());
    const parts = lines.flatMap(({ candidates }) => candidates[0].content?.parts ?? []);
    expect(parts).toContainEqual({
      functionCall: { id: 't1', name: 'weather', args: { city: 'Oslo' } },
    });
    expect(sent[0]!.body.model).toBe('gemini-x');
    // Without `alt=sse` it is a list
    expect(Array.isArray(await (await post(path, body)).json())).toBe(true);
    const whole = await post('/v1beta/models/gemini-x:generateContent', body);
    expect((await whole.json()).candidates).toHaveLength(1);
  });

  it('Ollama, which streams by default', async () => {
    const { post } = await start('ollama', 'openai');
    const response = await post('/api/chat', { model: 'gpt-x', messages });
    expect(response.headers.get('content-type')).toBe('application/x-ndjson');
    const lines = (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines.at(-1).done).toBe(true);
    const whole = await post('/api/chat', { model: 'gpt-x', messages, stream: false });
    expect((await whole.json()).message.tool_calls[0].function.name).toBe('weather');
  });

  it('Mistral', async () => {
    const { post } = await start('mistral', 'openai');
    const response = await post('/v1/chat/completions', { model: 'x', messages, stream: true });
    const got = events(await response.text());
    expect(got.pop()).toBe('[DONE]');
    expect(got.at(-1).choices[0]).toMatchObject({
      delta: { tool_calls: [{ id: 't1' }] },
      finish_reason: 'tool_calls',
    });
  });
});
