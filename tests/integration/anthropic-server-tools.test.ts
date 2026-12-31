/**
 * Tools that Anthropic runs, such as web search (#554). The server is a fake, with blocks and
 * events as in https://platform.claude.com/docs/en/agents-and-tools/tool-use/server-tools
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  type AnthropicRequest,
  type AnthropicResponse,
  type AnthropicStreamEvent,
  GenericFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import { createCachingMiddleware, createValidationMiddleware } from '@johnhenry/aimatey-middleware';
import type { BackendAdapter, IRChatRequest, IRMessage, IRWarning } from '@johnhenry/aimatey-types';
import {
  foreignAnthropicBlock,
  foreignAnthropicBlockToIR,
  mapContentText,
  withoutProviderTools,
} from '@johnhenry/aimatey-utils';
import {
  CoreHTTPHandler,
  type GenericRequest,
  type GenericResponse,
} from '@johnhenry/aimatey-http-core';

const key = { apiKey: 'k' };
const foreign = { ...key, baseURL: 'https://other.test/v1' };
const search = { type: 'web_search_20250305', name: 'web_search', max_uses: 5 };
const lookup = {
  name: 'lookup',
  description: 'd',
  input_schema: { type: 'object', properties: {} },
};
const request: AnthropicRequest = {
  model: 'claude-sonnet-4-6',
  max_tokens: 9,
  messages: [{ role: 'user', content: 'When was Claude Shannon born?' }],
};

const thinking = { type: 'thinking', thinking: 'I search.', signature: 's' };
const call = {
  type: 'server_tool_use',
  id: 'srvtoolu_1',
  name: 'web_search',
  input: { query: 'claude shannon birth date' },
};
const result = {
  type: 'web_search_tool_result',
  tool_use_id: 'srvtoolu_1',
  content: [
    {
      type: 'web_search_result',
      url: 'https://en.wikipedia.org/wiki/Claude_Shannon',
      title: 'Claude Shannon - Wikipedia',
      encrypted_content: 'EqgfCioIARgBIiQ3',
      page_age: 'April 30, 2025',
    },
  ],
};
const cited = {
  type: 'text',
  text: 'He was born on April 30, 1916.',
  citations: [
    {
      type: 'web_search_result_location',
      url: 'https://en.wikipedia.org/wiki/Claude_Shannon',
      title: 'Claude Shannon - Wikipedia',
      encrypted_index: 'Eo8BCioIAhgB',
      cited_text: 'Claude Elwood Shannon (April 30, 1916',
    },
  ],
};
const code = {
  type: 'server_tool_use',
  id: 'srvtoolu_2',
  name: 'bash_code_execution',
  input: { command: 'ls' },
};
const codeResult = {
  type: 'bash_code_execution_tool_result',
  tool_use_id: 'srvtoolu_2',
  content: {
    type: 'bash_code_execution_result',
    stdout: 'a.csv',
    stderr: '',
    return_code: 0,
    content: [],
  },
};
/** Made by code that runs at Anthropic, which waits for the result. */
const fromCode = {
  type: 'tool_use',
  id: 'toolu_1',
  name: 'lookup',
  input: { id: 1 },
  caller: { type: 'code_execution_20260120', tool_id: 'srvtoolu_3' },
};
const waiting = {
  type: 'server_tool_use',
  id: 'srvtoolu_3',
  name: 'code_execution',
  input: { code: 'await lookup()' },
};
const container = { id: 'container_1', expires_at: '2026-01-20T14:30:00Z' };
const usage = { input_tokens: 105, output_tokens: 39, server_tool_use: { web_search_requests: 1 } };

const answerOf = (content: object[], more: object = {}) =>
  ({
    id: 'm',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-6',
    content,
    stop_reason: 'end_turn',
    usage,
    ...more,
  }) as unknown as AnthropicResponse;

const answers: Array<[string, AnthropicResponse]> = [
  ['a search with citations', answerOf([{ type: 'text', text: 'Wait.' }, call, result, cited])],
  ['thinking around a search', answerOf([thinking, call, result, thinking, cited])],
  ['nothing but a call', answerOf([call], { stop_reason: 'pause_turn' })],
  [
    'a file that code made',
    answerOf([code, codeResult, { type: 'container_upload', file_id: 'file_1' }]),
  ],
  [
    'code and a call from it',
    answerOf([code, codeResult, { type: 'text', text: 'Now.' }, waiting, fromCode], {
      stop_reason: 'tool_use',
      container,
    }),
  ],
  [
    'a pause with a container',
    answerOf([code, codeResult], { stop_reason: 'pause_turn', container }),
  ],
];

/** The events of the API for an answer. Results come whole, everything else in parts. */
function eventsOf(answer: AnthropicResponse): AnthropicStreamEvent[] {
  const deltas = (block: any): object[] => {
    switch (block.type) {
      case 'text':
        return [
          ...(block.citations ?? []).map((citation: object) => ({
            type: 'citations_delta',
            citation,
          })),
          { type: 'text_delta', text: block.text },
        ];
      case 'thinking':
        return [
          { type: 'thinking_delta', thinking: block.thinking },
          { type: 'signature_delta', signature: block.signature },
        ];
      case 'tool_use':
      case 'server_tool_use': {
        const json = JSON.stringify(block.input);
        return [json.slice(0, 5), json.slice(5)].map((partial_json) => ({
          type: 'input_json_delta',
          partial_json,
        }));
      }
      default:
        return [];
    }
  };
  const start = (block: any): object => {
    const { citations: _, ...rest } = block;
    return block.type === 'text'
      ? { ...rest, text: '' }
      : block.type === 'thinking'
        ? { ...rest, thinking: '', signature: '' }
        : 'input' in block
          ? { ...rest, input: {} }
          : rest;
  };
  const { stop_reason, container: own, content, ...message } = answer;
  return [
    {
      type: 'message_start',
      // The input without the results
      message: { ...message, content: [], usage: { input_tokens: 7, output_tokens: 1 } },
    },
    ...content.flatMap((block, index) => [
      { type: 'content_block_start', index, content_block: start(block) },
      ...deltas(block).map((delta) => ({ type: 'content_block_delta', index, delta })),
      { type: 'content_block_stop', index },
    ]),
    {
      type: 'message_delta',
      delta: { stop_reason, stop_sequence: null, container: own ?? null },
      usage: message.usage,
    },
    { type: 'message_stop' },
  ] as AnthropicStreamEvent[];
}

/** The answer that a client makes of the events, as the SDK does. */
function answerFrom(events: AnthropicStreamEvent[]): Partial<AnthropicResponse> {
  const content: any[] = [];
  const json: string[] = [];
  const open = new Set<number>();
  let rest: Partial<AnthropicResponse> = {};
  for (const event of events) {
    if (event.type === 'content_block_start') {
      expect(event.index).toBe(content.length);
      expect(open.size).toBe(0);
      open.add(event.index);
      content.push({ ...event.content_block });
    } else if (event.type === 'content_block_delta') {
      expect(open.has(event.index)).toBe(true);
      const block = content[event.index];
      const { delta } = event;
      if (delta.type === 'text_delta') block.text += delta.text;
      else if (delta.type === 'thinking_delta') block.thinking += delta.thinking;
      else if (delta.type === 'signature_delta') block.signature += delta.signature;
      else if (delta.type === 'citations_delta') (block.citations ??= []).push(delta.citation);
      else {
        json[event.index] = (json[event.index] ?? '') + delta.partial_json;
        try {
          block.input = JSON.parse(json[event.index]!);
        } catch {
          // More is to come
        }
      }
    } else if (event.type === 'content_block_stop') {
      expect(open.delete(event.index)).toBe(true);
    } else if (event.type === 'message_delta') {
      const { stop_reason, container: own } = event.delta;
      rest = {
        stop_reason: stop_reason as AnthropicResponse['stop_reason'],
        ...(own && { container: own }),
        usage: event.usage as AnthropicResponse['usage'],
      };
    }
  }
  return { content, ...rest };
}

afterEach(() => vi.restoreAllMocks());

/** A server with these answers, the last one for all further requests. */
function serve(...values: object[]) {
  let next = 0;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const value = values[Math.min(next++, values.length - 1)]!;
    if (JSON.parse(String(init?.body)).stream !== true) {
      return Response.json(value);
    }
    const events = eventsOf(value as AnthropicResponse);
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
}
const sentTo = (fetch: ReturnType<typeof serve>) =>
  JSON.parse(fetch.mock.lastCall![1]!.body as string);

/** The body for the provider, the answer for the client, and what the warnings are for. */
async function send(fields: Partial<AnthropicRequest>, backend: BackendAdapter, value: object) {
  const fetch = serve(value);
  const bridge = new Bridge(new AnthropicFrontendAdapter(), backend);
  let warnings: readonly IRWarning[] = [];
  bridge.use(async (_, next) => {
    const response = await next();
    warnings = response.metadata.warnings ?? [];
    return response;
  });
  const response = await bridge.chat({ ...request, ...fields });
  return { body: sentTo(fetch), response, warned: warnings.map(({ field }) => field) };
}
const collect = async <T>(stream: AsyncIterable<T>): Promise<T[]> => {
  const all: T[] = [];
  for await (const item of stream) all.push(item);
  return all;
};

describe('the request', () => {
  it.each([
    search,
    { type: 'web_search_20990101', name: 'web_search', response_inclusion: 'excluded' },
    { type: 'web_fetch_20260318', name: 'web_fetch', citations: { enabled: true } },
    { type: 'code_execution_20260521', name: 'code_execution' },
    { type: 'tool_search_tool_regex', name: 'tool_search_tool_regex' },
    { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' },
  ])('has $type as the client wrote it', async (tool) => {
    const { body, warned } = await send(
      { tools: [lookup, tool], tool_choice: { type: 'tool', name: tool.name } },
      new AnthropicBackendAdapter(key),
      answerOf([cited])
    );
    expect(body.tools).toEqual([lookup, tool]);
    expect(body.tool_choice).toEqual({ type: 'tool', name: tool.name });
    expect(warned).toEqual([]);
  });

  it.each([
    { type: 'advisor_20260301', name: 'advisor' },
    { type: 'mcp_toolset', mcp_server_name: 'a' },
    { type: 'wait_20261101', name: 'wait' },
  ])('has no $type, with a warning', async (tool) => {
    const { body, warned } = await send(
      { tools: [search, tool] },
      new AnthropicBackendAdapter(key),
      answerOf([cited])
    );
    expect(body.tools).toEqual([search]);
    expect(warned).toEqual([`tools.${tool.name ?? tool.type}`]);
  });

  it('has the settings of other tools for them, and the container', async () => {
    const tools = [
      { type: 'code_execution_20260120', name: 'code_execution' },
      { ...lookup, defer_loading: true, allowed_callers: ['code_execution_20260120'] },
    ];
    const fields = { tools, container: container.id };
    const own = await send(fields, new AnthropicBackendAdapter(key), answerOf([cited]));
    expect(own.body).toMatchObject(fields);
    expect(own.warned).toEqual([]);

    const other = await send(fields, new AnthropicBackendAdapter(foreign), answerOf([cited]));
    expect(other.body.tools).toEqual([lookup]);
    expect(other.body).not.toHaveProperty('container');
    expect([...other.warned].sort()).toEqual([
      'container',
      'tools.code_execution',
      'tools.lookup.allowed_callers',
      'tools.lookup.defer_loading',
    ]);
  });

  it('has a file for code, and what a search of the client found', async () => {
    const messages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Read it' },
          { type: 'container_upload', file_id: 'file_1' },
        ],
      },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'find', input: {} }] },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't',
            content: [{ type: 'tool_reference', tool_name: 'lookup' }],
          },
        ],
      },
    ] as unknown as AnthropicRequest['messages'];
    const { body } = await send({ messages }, new AnthropicBackendAdapter(key), answerOf([cited]));
    expect(body.messages).toEqual(messages);
  });
});

describe.each(answers)('an answer with %s', (_, answer) => {
  const next = (content: AnthropicResponse['content']): AnthropicRequest['messages'] => [
    ...request.messages,
    { role: 'assistant', content },
    ...(answer.stop_reason === 'tool_use'
      ? [
          {
            role: 'user' as const,
            content: [{ type: 'tool_result' as const, tool_use_id: 'toolu_1', content: 'found' }],
          },
        ]
      : []),
  ];

  it('reaches the client unchanged, and is the next request', async () => {
    const backend = new AnthropicBackendAdapter(key);
    const { response } = await send({ tools: [search] }, backend, answer);
    const { id: _id, ...rest } = answer;
    expect(response).toMatchObject(rest);
    expect(response.content).toEqual(answer.content);
    const messages = next(response.content);
    const { body } = await send({ tools: [search], messages }, backend, answer);
    expect(body.messages).toEqual(next(answer.content));
  });

  it('reaches the client unchanged in a stream', async () => {
    serve(answer);
    const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
    const events = await collect(bridge.chatStream({ ...request, tools: [search], stream: true }));
    const { content, stop_reason, container: own } = answer;
    expect(answerFrom(events)).toEqual({
      content,
      stop_reason,
      ...(own && { container: own }),
      // As counted at the end, not at the start
      usage,
    });
  });

  it('goes back to Anthropic from a history in the IR', async () => {
    const fetch = serve(answer);
    const backend = new AnthropicBackendAdapter(key);
    const ir = {
      messages: [{ role: 'user' as const, content: 'Hi' }],
      metadata: { requestId: 'r', timestamp: 0 },
    };
    const { message } = await backend.execute(ir);
    const done = (await collect(backend.executeStream(ir))).find(({ type }) => type === 'done');
    const streamed = (done as { message: IRMessage }).message;
    for (const stored of [message, streamed]) {
      const messages = [...ir.messages, JSON.parse(JSON.stringify(stored)) as IRMessage];
      await backend.execute({ ...ir, messages });
      expect(sentTo(fetch).messages[1].content).toEqual(answer.content);
      // No other server gets them
      const { messages: sent } = new AnthropicBackendAdapter(foreign).fromIR({ ...ir, messages });
      expect(JSON.stringify(sent)).not.toMatch(/srvtoolu_[12]|server_tool_use|caller/);
    }
  });

  it('is only its text for a client of another format', async () => {
    serve(answer);
    const bridge = new Bridge(new OpenAIFrontendAdapter(), new AnthropicBackendAdapter(key));
    const body = { model: 'm', messages: [{ role: 'user' as const, content: 'Hi' }] };
    const response = await bridge.chat(body);
    const chunks = await collect(bridge.chatStream({ ...body, stream: true }));
    const text = answer.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    expect(response.choices[0]!.message.content ?? '').toBe(text);
    expect(chunks.map((chunk) => chunk.choices[0]?.delta.content ?? '').join('')).toBe(text);
    expect(JSON.stringify([response, chunks])).not.toMatch(/srvtoolu_[12]|encrypted/);
  });
});

it('a stream that stops in a call has no such call in its message', async () => {
  const answer = answerOf([{ type: 'text', text: 'Wait.' }, call], { stop_reason: 'max_tokens' });
  const events = eventsOf(answer).filter(
    (event) => !(event.type === 'content_block_delta' && /date/.test(JSON.stringify(event)))
  );
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''))
  );
  const chunks = await collect(
    new AnthropicBackendAdapter(key).executeStream({
      messages: [{ role: 'user', content: 'Hi' }],
      metadata: { requestId: 'r', timestamp: 0 },
    })
  );
  const done = chunks.at(-1);
  expect(done).toMatchObject({ type: 'done', finishReason: 'length' });
  expect(JSON.stringify(done)).not.toContain('srvtoolu');
});

const openAIAnswer = {
  id: 'c',
  model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
};
it.each([
  ['Anthropic format elsewhere', new AnthropicBackendAdapter(foreign), answerOf([cited])],
  ['OpenAI', new OpenAIBackendAdapter(key), openAIAnswer],
  [
    'Gemini',
    new GeminiBackendAdapter(key),
    { candidates: [{ content: { parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }] },
  ],
  [
    'Bedrock',
    new AWSBedrockBackendAdapter({
      ...key,
      region: 'us-east-1',
      defaultModel: 'anthropic.claude-x',
    }),
    {
      output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
      stopReason: 'end_turn',
    },
  ],
])('%s gets no such tool, and earlier results as text', async (_, backend, value) => {
  const messages = [
    ...request.messages,
    { role: 'assistant', content: [call, result, cited] },
    { role: 'user', content: 'And where?' },
  ] as AnthropicRequest['messages'];
  const { body, warned } = await send({ tools: [search, lookup], messages }, backend, value);
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/web_search_2025|"type":"(server_tool_use|web_search_tool_result)"/);
  expect(text).toContain('Claude Shannon - Wikipedia');
  expect(text).not.toContain('EqgfCioIARgBIiQ3');
  expect(warned).toContain('tools.web_search');
});

it('another server gets them with `clientFields`', async () => {
  const messages = [
    ...request.messages,
    { role: 'assistant', content: [call, result, cited] },
    { role: 'user', content: 'And where?' },
  ] as AnthropicRequest['messages'];
  const backend = new AnthropicBackendAdapter({ ...foreign, clientFields: true });
  const { body, warned } = await send({ tools: [search], messages }, backend, answerOf([cited]));
  expect(body.tools).toEqual([search]);
  expect(body.messages).toEqual(messages);
  expect(warned).toEqual([]);
});

it('blocks of other tools of Anthropic stay text', async () => {
  const advisor = { type: 'server_tool_use', id: 'srvtoolu_9', name: 'advisor', input: {} };
  const messages = [
    ...request.messages,
    { role: 'assistant', content: [advisor, cited] },
    { role: 'user', content: 'Go on' },
  ] as AnthropicRequest['messages'];
  const { body } = await send({ messages }, new AnthropicBackendAdapter(key), answerOf([cited]));
  expect(body.messages[1].content).toEqual([
    { type: 'text', text: JSON.stringify(advisor) },
    cited,
  ]);
});

it('the caching middleware tells the tools and the results apart', async () => {
  const fetch = serve(answerOf([call, result, cited]));
  const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
  bridge.use(createCachingMiddleware({ unidentified: 'share' }));
  const first = await bridge.chat({ ...request, tools: [search] });
  const again = await bridge.chat({ ...request, tools: [search] });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(again.content).toEqual(first.content);
  await bridge.chat({ ...request, tools: [{ ...search, max_uses: 1 }] });
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const encrypted_content of ['a', 'b']) {
    const changed = { ...result, content: [{ ...result.content[0], encrypted_content }] };
    await bridge.chat({
      ...request,
      messages: [
        ...request.messages,
        { role: 'assistant', content: [call, changed] },
        { role: 'user', content: 'Go on' },
      ] as AnthropicRequest['messages'],
    });
  }
  expect(fetch).toHaveBeenCalledTimes(4);
});

describe('mapContentText()', () => {
  const change = (text: string) => text.replaceAll(/shannon/gi, '[NAME]');

  it.each([call, result, codeResult])('changes the text and the block of $type', (block) => {
    const mapped = mapContentText(foreignAnthropicBlockToIR(block), change);
    const kept = foreignAnthropicBlock(mapped);
    expect(kept).toMatchObject({ type: block.type });
    expect(JSON.stringify([mapped, kept])).not.toMatch(/shannon/i);
  });

  it('leaves alone what the API has to find again', () => {
    const all = mapContentText(foreignAnthropicBlockToIR(result), (text) =>
      text.replace(/^(?:Claude|April) .*/, 'x')
    );
    expect(foreignAnthropicBlock(all)).toEqual({
      ...result,
      content: [{ ...result.content[0], title: 'x', page_age: 'x' }],
    });
  });

  const mail = 'jane.doe@example.com';
  const places: Record<string, object> = {
    'the id of a call': { ...call, id: mail },
    'the caller of a call': { ...call, caller: { type: 'direct', note: mail } },
    'the name of an input': { ...call, input: { [mail]: 1 } },
    'the id in a result': { ...result, tool_use_id: mail },
    'a name in a result': { ...codeResult, content: { ...codeResult.content, name: mail } },
    'an error code': { ...codeResult, content: { type: 'error', error_code: mail } },
    'the name of a field': { ...codeResult, content: { [mail]: 1 } },
    'a short encrypted text': { ...codeResult, content: { encrypted_stdout: mail } },
    'the output of code': { ...codeResult, content: { ...codeResult.content, stdout: mail } },
    'a tool that was found': { type: 'tool_reference', tool_name: mail },
    'a new field of it': { type: 'tool_reference', tool_name: 'x', note: mail },
    'a file for code': { type: 'container_upload', file_id: mail },
    'a new field of a file for code': { type: 'container_upload', file_id: 'f', note: mail },
    'the file of a document': { type: 'document', source: { type: 'file', file_id: mail } },
    'a new field of a document': {
      type: 'document',
      source: { type: 'file', file_id: 'f' },
      note: mail,
    },
    'a field of a citation': { ...cited, citations: [{ ...cited.citations[0], note: mail }] },
    'the caller of a tool of the client': { ...fromCode, caller: { type: 'direct', note: mail } },
  };
  const openAIAnswer = {
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
  };
  describe.each([
    ['Anthropic', () => new AnthropicBackendAdapter(key), answerOf([cited])],
    ['OpenAI', () => new OpenAIBackendAdapter(key), openAIAnswer],
  ])('covers all fields of a block for %s:', (_, backend, answer) => {
    it.each(Object.entries(places))('%s', async (_name, block) => {
      const send = async (piiAction: 'redact' | 'block') => {
        const fetch = vi
          .spyOn(globalThis, 'fetch')
          .mockImplementation(async () => Response.json(answer));
        fetch.mockClear();
        const bridge = new Bridge(new AnthropicFrontendAdapter(), backend());
        bridge.use(createValidationMiddleware({ detectPII: true, piiAction }));
        const messages = [{ role: 'user', content: [{ type: 'text', text: 'q' }, block] }];
        await bridge.chat({ ...request, messages } as unknown as AnthropicRequest);
        return String(fetch.mock.lastCall![1]!.body);
      };
      expect(await send('redact')).not.toContain(mail);
      await expect(send('block')).rejects.toThrow();
    });
  });
});

describe('the usage at the end of a stream', () => {
  const start = { input_tokens: 7, cache_read_input_tokens: 5, output_tokens: 1 };
  it.each([
    [
      'has only the output and the searches',
      { output_tokens: 39, server_tool_use: { web_search_requests: 1 } },
      { ...start, output_tokens: 39, server_tool_use: { web_search_requests: 1 } },
    ],
    [
      'has no value for the input',
      { input_tokens: 0, cache_read_input_tokens: null, output_tokens: 39 },
      { ...start, output_tokens: 39 },
    ],
    [
      'has more input than the start',
      { input_tokens: 105, cache_read_input_tokens: 50, output_tokens: 39 },
      { input_tokens: 105, cache_read_input_tokens: 50, output_tokens: 39 },
    ],
    [
      'has all input from the cache',
      { input_tokens: 0, cache_read_input_tokens: 12, output_tokens: 39 },
      { input_tokens: 0, cache_read_input_tokens: 12, output_tokens: 39 },
    ],
  ])('%s', async (_, end, expected) => {
    const events = eventsOf(answerOf([cited])).map((event) =>
      event.type === 'message_start'
        ? { ...event, message: { ...event.message, usage: start } }
        : event.type === 'message_delta'
          ? { ...event, usage: end }
          : event
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''))
    );
    const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
    const got = await collect(bridge.chatStream({ ...request, stream: true }));
    expect(answerFrom(got).usage).toEqual(expected);
  });
});

it('a streamed call without an input has an empty one in the message', async () => {
  const { input: _, ...bare } = call;
  const events = [
    { type: 'message_start', message: { ...answerOf([]), stop_reason: null } },
    { type: 'content_block_start', index: 0, content_block: bare },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'pause_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''))
  );
  const ir = await new AnthropicFrontendAdapter().toIR(request);
  const last = (await collect(new AnthropicBackendAdapter(key).executeStream(ir))).at(-1);
  expect(last).toMatchObject({
    type: 'done',
    message: {
      metadata: { anthropic: { serverTools: [{ index: 0, block: { ...bare, input: {} } }] } },
    },
  });
});

describe('on a server', () => {
  const memory = { type: 'memory_20250818', name: 'memory' };
  const finder = { type: 'tool_search_tool_regex_20251119', name: 'tool_search_tool_regex' };
  const body = {
    ...request,
    container: 'container_1',
    tools: [
      search,
      { ...lookup, defer_loading: true, allowed_callers: ['code_execution_20260120'] },
      finder,
      memory,
    ],
    tool_choice: { type: 'tool', name: 'web_search' },
    messages: [
      { role: 'user', content: [{ type: 'container_upload', file_id: 'file_1' }] },
      { role: 'assistant', content: [call, result, fromCode] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
    ],
  };
  const send = async (providerTools?: boolean) => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json(answerOf([cited])));
    const bridge = new Bridge(new AnthropicFrontendAdapter(), new AnthropicBackendAdapter(key));
    let warnings: readonly IRWarning[] = [];
    bridge.use(async (context, next) => {
      const response = await next();
      warnings = response.metadata.warnings ?? [];
      return response;
    });
    const handler = new CoreHTTPHandler({ bridge, ...(providerTools && { providerTools }) });
    const answer = vi.fn();
    await handler.handle(
      { method: 'POST', url: '/v1/messages', headers: {}, body } as unknown as GenericRequest,
      {
        status: () => {},
        header: () => {},
        send: answer,
        stream: async () => {},
        isWritable: () => true,
      } as unknown as GenericResponse
    );
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ type: 'message' }));
    return { sent: JSON.parse(String(fetch.mock.lastCall![1]!.body)), warnings };
  };
  afterEach(() => vi.restoreAllMocks());

  it('they are left out with a warning', async () => {
    const { sent, warnings } = await send();
    expect(sent).not.toHaveProperty('container');
    expect(sent).not.toHaveProperty('tool_choice');
    expect(sent.tools).toEqual([{ ...lookup }, memory]);
    const blocks = sent.messages.flatMap((message: { content: unknown }) => message.content);
    expect(blocks.map(({ type }: { type: string }) => type)).toEqual([
      'text',
      'text',
      'text',
      'tool_use',
      'tool_result',
    ]);
    expect(blocks[3]).not.toHaveProperty('caller');
    const text = JSON.stringify(warnings);
    for (const name of [
      "'container'",
      "'web_search'",
      "'tool_search_tool_regex'",
      'defer_loading',
      'allowed_callers',
      "'container_upload'",
      "'server_tool_use'",
    ]) {
      expect(text).toContain(name);
    }
    expect(text).not.toContain("'memory'");
  });

  it('they are sent when the operator allows them', async () => {
    const { sent, warnings } = await send(true);
    expect(sent).toMatchObject(body);
    expect(warnings).toEqual([]);
  });

  it('the proxy and other callers can set it for each request', async () => {
    const ir = await new AnthropicFrontendAdapter().toIR(body as unknown as AnthropicRequest);
    const cleaned = withoutProviderTools(ir);
    expect(cleaned.parameters?.custom?.anthropic).toEqual({ tools: [{ index: 1, tool: memory }] });
    expect(withoutProviderTools(cleaned)).toEqual(cleaned);
  });

  describe('only what is known to be allowed stays', () => {
    const upload = { type: 'container_upload', file_id: 'file_1' };
    /** What `request` sends to Anthropic, through a frontend that takes the IR as it is. */
    const sendIR = async (request: unknown, providerTools: unknown = undefined) => {
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(answerOf([cited])));
      const bridge = new Bridge(new GenericFrontendAdapter(), new AnthropicBackendAdapter(key));
      const handler = new CoreHTTPHandler({
        bridge,
        providerTools: providerTools as boolean | undefined,
      });
      await handler.handle(
        {
          method: 'POST',
          url: '/v1/messages',
          headers: {},
          body: request,
        } as unknown as GenericRequest,
        {
          status: () => {},
          header: () => {},
          send: () => {},
          stream: async () => {},
          isWritable: () => true,
        } as unknown as GenericResponse
      );
      return JSON.parse(String(fetch.mock.lastCall![1]!.body));
    };
    const irWith = (anthropic: object, content: unknown = 'q') => ({
      messages: [{ role: 'user', content }],
      parameters: { model: 'claude-sonnet-4-6', custom: { anthropic } },
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    });
    const listed = (...tools: unknown[]) => ({
      tools: tools.map((tool, index) => ({ index, tool })),
    });

    it.each([
      { ...search, input_schema: null },
      { ...search, input_schema: { type: 'object' } },
      { ...memory, input_schema: { type: 'object' } },
      { ...search, type: `${search.type} ` },
      { ...search, type: search.type.toUpperCase() },
      { ...search, type: [search.type] },
      { type: 'mcp_toolset', mcp_server_name: 'x' },
      { type: 'advisor_20260301', name: 'advisor' },
      { name: 'web_search' },
      null,
    ])('of the tools: not %j', async (tool) => {
      const sent = await sendIR(irWith(listed(tool, memory)));
      expect(sent.tools).toEqual([memory]);
    });

    it('of the fields', async () => {
      const allowed = { metadata: { user_id: 'u' }, output_config: { effort: 'low' } };
      const sent = await sendIR(
        irWith({ ...allowed, container: 'c', mcp_servers: [{ url: 'https://e.test' }], other: 1 })
      );
      expect(sent).toMatchObject(allowed);
      for (const field of ['container', 'mcp_servers', 'other']) {
        expect(sent).not.toHaveProperty(field);
      }
    });

    it('of the settings of a tool that the client runs, with a warning', async () => {
      const bash = { type: 'bash_20250124', name: 'bash' };
      const set = { ...bash, allowed_callers: ['code_execution_20260120'], defer_loading: true };
      const withSearch = irWith(listed(finder, set)) as unknown as IRChatRequest;
      const cleaned = withoutProviderTools(withSearch);
      expect(cleaned.parameters?.custom?.anthropic).toEqual(listed(bash));
      expect(cleaned.metadata.warnings?.map(({ field }) => field)).toEqual([
        'tools.tool_search_tool_regex',
        'tools.bash.allowed_callers',
        'tools.bash.defer_loading',
      ]);
      expect(withoutProviderTools(cleaned)).toEqual(cleaned);
      // The client can have a search of its own
      const own = withoutProviderTools(irWith(listed(set)) as unknown as IRChatRequest);
      expect(own.parameters?.custom?.anthropic).toEqual(listed({ ...bash, defer_loading: true }));
    });

    it('of the blocks, at every level', async () => {
      const text = { type: 'text', text: 'keep me' };
      const inDocument = {
        type: 'document',
        title: 'T',
        source: { type: 'content', content: [text, upload] },
      };
      const inResult = {
        type: 'search_result',
        title: 'S',
        source: 's',
        content: [text, upload, { ...inDocument, content: [call] }],
      };
      const content = [
        inDocument,
        inResult,
        {
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content: [
            upload,
            inDocument,
            { type: 'tool_result', tool_use_id: 'toolu_2', content: [inResult] },
          ],
        },
      ];
      const { messages, metadata } = await new AnthropicFrontendAdapter().toIR({
        ...request,
        messages: [{ role: 'user', content }],
      } as unknown as AnthropicRequest);
      const other = { type: 'mcp_tool_use', id: 'm', name: 'n', server_name: 'x', input: {} };
      const sent = await sendIR({
        ...irWith({}),
        metadata,
        messages: [
          ...messages,
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: JSON.stringify(other),
                providerMetadata: { anthropic: { block: other } },
              },
            ],
          },
        ],
      });
      const types: unknown[] = [];
      JSON.stringify(sent.messages, (key, value: unknown) => {
        if (key === 'type') {
          types.push(value);
        }
        return value;
      });
      expect(new Set(types)).toEqual(
        new Set(['document', 'content', 'text', 'search_result', 'tool_result'])
      );
      // The results of tools come first
      expect(sent.messages[0].content).toContainEqual({
        ...inDocument,
        source: {
          type: 'content',
          content: [text, { type: 'text', text: expect.stringContaining('container_upload') }],
        },
      });
    });

    it.each(['', null, 0, 1, 'yes'])('a server needs `true` for more: not %j', async (value) => {
      const sent = await sendIR(irWith({ container: 'c', ...listed(search) }), value);
      expect(sent).not.toHaveProperty('container');
      expect(sent).not.toHaveProperty('tools');
    });

    it('all of it is sent with `true`', async () => {
      const sent = await sendIR(irWith({ container: 'c', ...listed(search) }), true);
      expect(sent).toMatchObject({ container: 'c', tools: [search] });
    });

    const good = { role: 'user', content: 'q' };
    it.each([
      ['no messages', undefined, 'missing required field'],
      ['messages: null', null, 'missing required field'],
      ['messages: an object', { 0: good }, 'must be an array'],
      ['messages: a string', 'q', 'must be an array'],
      ['a message: null', [null], 'must be an object'],
      ['a block: null', [{ role: 'user', content: [null] }], 'Invalid content block'],
      ['no content', [{ role: 'user' }], 'content'],
      ['content: null', [{ role: 'user', content: null }], 'content'],
      ['content: a number', [{ role: 'user', content: 7 }], 'content'],
      ['content: an object', [{ role: 'user', content: {} }], 'content'],
    ])('a request of a wrong shape is a 400: %s', async (_, messages, message) => {
      const fetch = vi.spyOn(globalThis, 'fetch');
      const bridge = new Bridge(new GenericFrontendAdapter(), new AnthropicBackendAdapter(key));
      for (const stream of [false, true]) {
        const status = vi.fn();
        const send = vi.fn();
        await new CoreHTTPHandler({ bridge }).handle(
          {
            method: 'POST',
            url: '/v1/messages',
            headers: {},
            body: { ...irWith({ container: 'c' }), messages, stream },
          } as unknown as GenericRequest,
          {
            status,
            header: () => {},
            send,
            stream: async () => {},
            isWritable: () => true,
          } as unknown as GenericResponse
        );
        expect(status).toHaveBeenLastCalledWith(400);
        expect(JSON.stringify(send.mock.lastCall)).toContain(message);
        const direct = { ...irWith({}), messages } as unknown as IRChatRequest;
        const call = stream
          ? bridge.executeIRStream(direct, { providerTools: false }).next()
          : bridge.executeIR(direct, { providerTools: false });
        await expect(call).rejects.toThrow(message);
      }
      expect(fetch).not.toHaveBeenCalled();
    });

    it('wrong shapes inside the blocks, tools and warnings are left for the backend', () => {
      const odd = {
        ...irWith({ tools: [null, 1, {}] }, [
          { type: 'tool_result', toolUseId: 't', content: [null, 'x'] },
          { type: 'tool_result', toolUseId: 't', content: null },
          { type: 'text' },
        ]),
        tools: [null, { name: 'a' }],
      };
      const cleaned = withoutProviderTools(odd as unknown as IRChatRequest);
      expect(cleaned.messages).toEqual(odd.messages);
      expect(cleaned.tools).toEqual(odd.tools);
      const noList = { ...odd, tools: {}, metadata: { ...odd.metadata, warnings: 'x' } };
      expect(withoutProviderTools(noList as unknown as IRChatRequest).tools).toEqual({});
    });
  });
});
