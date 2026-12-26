/**
 * A tool call whose arguments are not a JSON object must not reach the caller
 * with the input `{}` (#361): the tool would run with input that the model did
 * not send. The stream ends in `error`, as when the connection breaks there.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI21BackendAdapter,
  AnthropicBackendAdapter,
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
  OllamaBackendAdapter,
  OpenAIBackendAdapter,
  OpenRouterBackendAdapter,
  PerplexityBackendAdapter,
  TogetherAIBackendAdapter,
  XAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { GeminiFrontendAdapter, OllamaFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { parseToolArguments } from '@johnhenry/aimatey-utils';
import type { BackendAdapter, IRChatRequest, IRStreamChunk } from '@johnhenry/aimatey-types';

const config = { apiKey: 'k' };
const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'test-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

const sse = (...events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

/** One answer with a text and a tool call, in the format of a kind of provider. */
interface Format {
  stream(args: string[], finish: string): string;
  json(args: string | undefined, finish: string): object;
  readonly toolCalls: string;
  readonly length: string;
}

const openAI: Format = {
  toolCalls: 'tool_calls',
  length: 'length',
  stream: (args, finish) =>
    sse(
      { choices: [{ index: 0, delta: { content: 'Hi' } }] },
      ...args.map((text, i) => ({
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  ...(i === 0 && { id: 'c1', type: 'function' }),
                  function: { ...(i === 0 && { name: 'pay' }), arguments: text },
                },
              ],
            },
          },
        ],
      })),
      { choices: [{ index: 0, delta: {}, finish_reason: finish }] }
    ),
  json: (args, finish) => ({
    id: 'x',
    model: 'm',
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: 'Hi',
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'pay', arguments: args } }],
        },
        finish_reason: finish,
      },
    ],
  }),
};

const cohere: Format = {
  toolCalls: 'TOOL_CALL',
  length: 'MAX_TOKENS',
  stream: (args, finish) =>
    sse(
      { type: 'message-start', id: 'm' },
      { type: 'content-delta', index: 0, delta: { message: { content: { text: 'Hi' } } } },
      ...args.map((text, i) => ({
        type: i === 0 ? 'tool-call-start' : 'tool-call-delta',
        index: 0,
        delta: {
          message: {
            tool_calls: {
              ...(i === 0 && { id: 'c1', type: 'function' }),
              function: { ...(i === 0 && { name: 'pay' }), arguments: text },
            },
          },
        },
      })),
      { type: 'message-end', delta: { finish_reason: finish } }
    ),
  json: (args, finish) => ({
    id: 'x',
    finish_reason: finish,
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'Hi' }],
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'pay', arguments: args } }],
    },
  }),
};

const anthropic: Pick<Format, 'stream' | 'toolCalls' | 'length'> = {
  toolCalls: 'tool_use',
  length: 'max_tokens',
  stream: (args, finish) =>
    sse(
      {
        type: 'message_start',
        message: { id: 'm', model: 'm', usage: { input_tokens: 1, output_tokens: 1 } },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'c1', name: 'pay', input: {} },
      },
      ...args.map((partial_json) => ({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json },
      })),
      { type: 'message_delta', delta: { stop_reason: finish }, usage: { output_tokens: 2 } },
      { type: 'message_stop' }
    ),
};

const compatible: Array<[string, () => BackendAdapter, Format]> = [
  [
    'Azure OpenAI',
    () =>
      new AzureOpenAIBackendAdapter({ ...config, resourceName: 'r', deploymentId: 'd' } as never),
    openAI,
  ],
  [
    'Cloudflare',
    () => new CloudflareBackendAdapter({ ...config, accountId: 'a' } as never),
    openAI,
  ],
  ['AI21', () => new AI21BackendAdapter(config), openAI],
  ['Cerebras', () => new CerebrasBackendAdapter(config), openAI],
  ['Cohere', () => new CohereBackendAdapter(config), cohere],
  ['DashScope', () => new DashScopeBackendAdapter(config), openAI],
  ['DeepInfra', () => new DeepInfraBackendAdapter(config), openAI],
  ['Fireworks', () => new FireworksAIBackendAdapter(config), openAI],
  ['Hugging Face', () => new HuggingFaceBackendAdapter(config), openAI],
  ['Mistral', () => new MistralBackendAdapter(config), openAI],
  ['OpenAI', () => new OpenAIBackendAdapter(config), openAI],
  ['OpenRouter', () => new OpenRouterBackendAdapter(config), openAI],
  ['Together AI', () => new TogetherAIBackendAdapter(config), openAI],
  ['xAI', () => new XAIBackendAdapter(config), openAI],
];
const streaming: Array<[string, () => BackendAdapter, typeof anthropic]> = [
  ...compatible,
  ['Anthropic', () => new AnthropicBackendAdapter(config), anthropic],
];

afterEach(() => {
  vi.restoreAllMocks();
});

async function stream(backend: BackendAdapter, body: string): Promise<IRStreamChunk[]> {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of backend.executeStream(request)) chunks.push(chunk);
  return chunks;
}

/** The only terminal chunk; there must not be a second one. */
function terminal(chunks: IRStreamChunk[]): IRStreamChunk {
  const ends = chunks.filter((c) => c.type === 'done' || c.type === 'error');
  expect(ends).toHaveLength(1);
  expect(chunks.at(-1)).toBe(ends[0]);
  return ends[0]!;
}

const DONE = 'data: [DONE]\n\n';
const call = (input: object) => ({ type: 'tool_use', id: 'c1', name: 'pay', input });

describe.each(streaming)('%s, a stream with a tool call', (_, create, format) => {
  it.each([
    ['is cut short', ['{"amount":', ' 1']],
    ['is not an object', ['[1]']],
    ['is not JSON', ['amount=1']],
  ])('ends in a retryable error when its input %s', async (__, args) => {
    for (const end of [DONE, '']) {
      const chunks = await stream(create(), format.stream(args, format.toolCalls) + end);
      expect(terminal(chunks)).toMatchObject({
        type: 'error',
        error: {
          code: 'STREAM_INTERRUPTED',
          message: expect.stringContaining('"pay" are not a JSON object'),
          details: { retryable: true, partialLength: 2 },
        },
      });
      // What did arrive has been delivered, so a caller can still repair it.
      const input = chunks.map((c) => (c.type === 'tool_use' ? (c.inputDelta ?? '') : '')).join('');
      expect(input).toBe(args.join(''));
    }
  });

  it.each([
    ['no arguments', ['']],
    ['blank arguments', [' ']],
    ['null', ['null']],
    ['an empty object', ['{', '}']],
  ])('has the input {} for %s', async (__, args) => {
    const chunks = await stream(create(), format.stream(args, format.toolCalls) + DONE);
    expect(terminal(chunks)).toMatchObject({
      type: 'done',
      finishReason: 'tool_calls',
      message: { content: [{ type: 'text', text: 'Hi' }, call({})] },
    });
  });

  it('keeps done, without the call, when the token limit cut it', async () => {
    const chunks = await stream(create(), format.stream(['{"amount":'], format.length) + DONE);
    expect(terminal(chunks)).toMatchObject({
      type: 'done',
      finishReason: 'length',
      message: { content: 'Hi' },
    });
  });
});

describe.each(compatible)('%s, a response with a tool call', (_, create, format) => {
  const execute = (args: string | undefined, finish: string) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(format.json(args, finish)));
    return create().execute(request);
  };

  it.each(['{"amount":', '[1]'])('is an error for the arguments %s', async (args) => {
    await expect(execute(args, format.toolCalls)).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      isRetryable: true,
      message: expect.stringContaining('"pay" are not a JSON object'),
    });
  });

  it.each([undefined, '', '{}'])('has the input {} for the arguments %j', async (args) => {
    const { message } = await execute(args, format.toolCalls);
    expect(message.content).toEqual([{ type: 'text', text: 'Hi' }, call({})]);
  });

  it('leaves the call out when the token limit cut it', async () => {
    expect(await execute('{"amount":', format.length)).toMatchObject({
      finishReason: 'length',
      message: { content: 'Hi' },
    });
  });
});

const openAIStyle = compatible.filter(([, , format]) => format === openAI);

describe.each(compatible)('%s, arguments that are an object', (_, create, format) => {
  // Mistral documents an object or a string; some servers send {} for a tool without arguments.
  it.each([{}, { amount: 1 }])('has the input %j', async (args) => {
    const raw = args as unknown as string;
    const chunks = await stream(create(), format.stream([raw], format.toolCalls) + DONE);
    expect(chunks.filter((c) => c.type === 'tool_use').map((c) => c.inputDelta)).toEqual([
      JSON.stringify(args),
    ]);
    const content = [{ type: 'text', text: 'Hi' }, call(args)];
    expect(terminal(chunks)).toMatchObject({ type: 'done', message: { content } });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(format.json(raw, format.toolCalls))
    );
    expect((await create().execute(request)).message.content).toEqual(content);
  });
});

describe.each<[string, () => BackendAdapter]>([
  ['Anyscale', () => new AnyscaleBackendAdapter(config)],
  ['Perplexity', () => new PerplexityBackendAdapter(config)],
])('%s, which does not deliver tool calls', (_, create) => {
  it('is not disturbed by arguments that are an object', async () => {
    const raw = {} as unknown as string;
    const chunks = await stream(create(), openAI.stream([raw], 'tool_calls') + DONE);
    expect(terminal(chunks)).toMatchObject({ type: 'done', message: { content: 'Hi' } });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(openAI.json(raw, 'tool_calls')));
    expect((await create().execute(request)).message.content).toBe('Hi');
  });
});

describe.each(openAIStyle)('%s, a call that a content filter cut', (_, create, format) => {
  it('is left out, without an error', async () => {
    const chunks = await stream(create(), format.stream(['{"amount":'], 'content_filter') + DONE);
    const cut = { finishReason: 'content_filter', message: { content: 'Hi' } };
    expect(terminal(chunks)).toMatchObject({ type: 'done', ...cut });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(format.json('{"amount":', 'content_filter'))
    );
    expect(await create().execute(request)).toMatchObject(cut);
  });
});

describe.each(openAIStyle)('%s, tool calls without an index', (_, create) => {
  const delta = (...tool_calls: object[]) => ({ choices: [{ index: 0, delta: { tool_calls } }] });
  const finish = { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] };
  const one = (name: string, args: string, id?: string) => ({
    ...(id && { id }),
    type: 'function',
    function: { name, arguments: args },
  });
  const more = (args: string) => ({ function: { arguments: args } });

  it.each([
    [
      'ids, in fragments',
      [
        delta(one('pay', '{"a":', 'c1')),
        delta(more('1}')),
        delta(one('pay', '{"b":', 'c2')),
        delta(more('2}')),
      ],
    ],
    ['ids, in one chunk', [delta(one('pay', '{"a":1}', 'c1'), one('pay', '{"b":2}', 'c2'))]],
    ['no ids', [delta(one('pay', '{"a":1}')), delta(one('pay', '{"b":2}'))]],
    [
      'the index null',
      [
        delta({ ...one('pay', '{"a":1}', 'c1'), index: null }),
        delta({ ...one('pay', '{"b":2}', 'c2'), index: null }),
      ],
    ],
  ])('delivers both calls with %s', async (__, events) => {
    const end = terminal(await stream(create(), sse(...events, finish) + DONE));
    expect(end).toMatchObject({
      type: 'done',
      message: {
        content: [
          { type: 'tool_use', name: 'pay', input: { a: 1 } },
          { type: 'tool_use', name: 'pay', input: { b: 2 } },
        ],
      },
    });
  });
});

describe('Ollama backend, arguments that are text', () => {
  const reply = (args: unknown, done_reason = 'stop') => ({
    model: 'm',
    message: {
      role: 'assistant',
      content: 'Hi',
      tool_calls: [{ id: 'c1', function: { name: 'pay', arguments: args } }],
    },
    done: true,
    done_reason,
  });
  const run = (args: unknown, reason?: string) =>
    stream(new OllamaBackendAdapter({} as never), `${JSON.stringify(reply(args, reason))}\n`);
  const execute = (args: unknown, reason?: string) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(reply(args, reason)));
    return new OllamaBackendAdapter({} as never).execute(request);
  };

  it.each([
    [{ amount: 1 }, { amount: 1 }],
    ['{"amount":1}', { amount: 1 }],
    ['', {}],
    [undefined, {}],
  ])('has the input of %j', async (args, input) => {
    const content = [{ type: 'text', text: 'Hi' }, call(input)];
    expect(terminal(await run(args))).toMatchObject({ type: 'done', message: { content } });
    expect((await execute(args)).message.content).toEqual(content);
  });

  it('is an error when it is cut, unless the limit cut it', async () => {
    expect(terminal(await run('{"amount":'))).toMatchObject({
      type: 'error',
      error: { code: 'STREAM_INTERRUPTED', details: { retryable: true } },
    });
    await expect(execute('{"amount":')).rejects.toMatchObject({ isRetryable: true });
    expect(terminal(await run('{"amount":', 'length'))).toMatchObject({
      type: 'done',
      message: { content: 'Hi' },
    });
    expect((await execute('{"amount":', 'length')).message.content).toBe('Hi');
  });
});

describe.each([
  ['Ollama', () => new OllamaFrontendAdapter()],
  ['Gemini', () => new GeminiFrontendAdapter()],
])('the %s frontend', (_, create) => {
  it('does not send a call that was cut', async () => {
    async function* source(): AsyncGenerator<IRStreamChunk> {
      const part = { type: 'tool_use', name: 'pay' } as const;
      yield { type: 'start', sequence: 0, metadata: request.metadata };
      yield { ...part, sequence: 1, id: 'c1', inputDelta: '', index: 0 };
      yield { ...part, sequence: 2, id: 'c2', name: 'cut', inputDelta: '{"amount":', index: 1 };
      yield { type: 'done', sequence: 3, finishReason: 'length' };
    }
    const events: unknown[] = [];
    for await (const event of create().fromIRStream(source())) events.push(event);
    const text = JSON.stringify(events);
    expect(text).toContain('"pay"');
    expect(text).not.toContain('"cut"');
  });
});

describe('parseToolArguments', () => {
  it.each([undefined, null, '', '  \n', 'null', '{}'])('gives {} for %j', (args) => {
    expect(parseToolArguments(args)).toEqual({});
  });
  it('takes an object as it is', () => {
    expect(parseToolArguments({ a: 1 })).toEqual({ a: 1 });
    expect(parseToolArguments([1])).toBeUndefined();
  });
  it.each(['{"a":', '[]', '1', '"{}"', '{} {}', 'undefined'])('gives nothing for %j', (args) => {
    expect(parseToolArguments(args)).toBeUndefined();
  });
});
