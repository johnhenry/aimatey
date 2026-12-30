/** The model that a client sees when the API of the provider names none in its answer (#586). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as providers from '@johnhenry/aimatey-backend';
import {
  AWSBedrockBackendAdapter,
  CohereBackendAdapter,
  OpenAIBackendAdapter,
  ReplicateBackendAdapter,
  signAwsRequestV4,
} from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  MistralFrontendAdapter,
  OllamaFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import { resolveModelName, resolveServedModel } from '@johnhenry/aimatey-types';
import type { BackendAdapter, FrontendAdapter } from '@johnhenry/aimatey-types';

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
const lines = (...values: object[]) => values.map((v) => `${JSON.stringify(v)}\n`).join('');
const events = (...values: object[]) =>
  values.map((v) => `data: ${JSON.stringify(v)}\n\n`).join('');

type Config = { apiKey: string; defaultModel?: string };
/** The adapter, its plain answer and its stream. */
const backends: Array<[string, (config: Config) => BackendAdapter, object, string]> = [
  [
    'Bedrock',
    (config) => new AWSBedrockBackendAdapter(config),
    {
      output: { message: { role: 'assistant', content: [{ text: 'Hi' }] } },
      stopReason: 'end_turn',
      usage,
    },
    lines(
      { messageStart: { role: 'assistant' } },
      { contentBlockDelta: { contentBlockIndex: 0, delta: { text: 'Hi' } } },
      { contentBlockStop: { contentBlockIndex: 0 } },
      { messageStop: { stopReason: 'end_turn' } },
      { metadata: { usage } }
    ),
  ],
  [
    'Cohere',
    (config) => new CohereBackendAdapter(config),
    {
      id: 'c',
      finish_reason: 'COMPLETE',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] },
    },
    events(
      { type: 'message-start', id: 'c' },
      { type: 'content-delta', index: 0, delta: { message: { content: { text: 'Hi' } } } },
      { type: 'message-end', delta: { finish_reason: 'COMPLETE' } }
    ),
  ],
  [
    'Replicate',
    (config) => new ReplicateBackendAdapter(config),
    { id: 'p', status: 'succeeded', output: ['Hi'], urls: {} },
    '',
  ],
];
const frontends: Array<() => FrontendAdapter> = [
  () => new AnthropicFrontendAdapter(),
  () => new OpenAIFrontendAdapter(),
  () => new MistralFrontendAdapter(),
  () => new OllamaFrontendAdapter(),
];

function serve(plain: object, stream: string) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const streams =
      stream &&
      (String(url).endsWith('-stream') || JSON.parse(String(init?.body ?? '{}')).stream === true);
    return streams
      ? new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
      : Response.json(plain);
  });
}
afterEach(() => void vi.restoreAllMocks());

const messages = [{ role: 'user' as const, content: 'Hi' }];

/** Every model that a client reads in an answer. */
async function modelsOf(backend: BackendAdapter, model?: string): Promise<unknown[]> {
  const models: unknown[] = [];
  const body = { max_tokens: 9, messages, ...(model && { model }) };
  for (const frontend of frontends) {
    const bridge = new Bridge(frontend(), backend);
    models.push(((await bridge.chat(body as never)) as { model: string }).model);
    for await (const chunk of bridge.chatStream({ ...body, stream: true } as never)) {
      // Mistral's frontend writes the lines of the stream itself
      const event =
        typeof chunk === 'string'
          ? JSON.parse(/^data: (\{.*\})/.exec(chunk)?.[1] ?? '{}')
          : (chunk as any);
      const named = event.message?.model ?? event.model;
      if (named !== undefined) {
        models.push(named);
      }
    }
  }
  return models;
}

describe.each(backends)('%s', (_, create, plain, stream) => {
  it('the model that was asked for, plain and in a stream', async () => {
    serve(plain, stream);
    const models = await modelsOf(create({ apiKey: 'k' }), 'asked');
    expect(models.length).toBeGreaterThanOrEqual(2 * frontends.length);
    expect(new Set(models)).toEqual(new Set(['asked']));
  });

  it('is the default of the backend for a request without one', async () => {
    serve(plain, stream);
    const { metadata } = await create({ apiKey: 'k', defaultModel: 'mine' }).execute!({
      messages,
      metadata: { requestId: 'r', timestamp: 0 },
    });
    expect(resolveModelName(metadata.provenance)).toBe('mine');
    // Nobody reported what answered
    expect(resolveServedModel(metadata.provenance)).toBeUndefined();
  });

  it('is the one that a router changed it to', async () => {
    serve(plain, stream);
    const failing = create({ apiKey: 'k' });
    for (const method of ['execute', 'executeStream'] as const) {
      failing[method] = () => {
        throw new Error('down');
      };
    }
    const router = new Router({ fallbackStrategy: 'sequential' })
      .register('down', failing)
      .register('one', create({ apiKey: 'k' }))
      .setModelTranslationMapping({ asked: 'changed' });
    expect(new Set(await modelsOf(router, 'asked'))).toEqual(new Set(['changed']));
  });
});

const chunk = (delta: object, finish_reason: string | null = null) => ({
  id: 'x',
  object: 'chat.completion.chunk',
  choices: [{ index: 0, delta, finish_reason }],
});
const openai = {
  plain: {
    id: 'x',
    choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
  },
  stream: events(chunk({ role: 'assistant', content: 'Hi' }), chunk({}, 'stop')),
};
const own: Record<string, typeof openai> = {
  Anthropic: {
    plain: {
      id: 'x',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'Hi' }],
      stop_reason: 'end_turn',
      usage,
    },
    stream: events(
      { type: 'message_start', message: { id: 'x', role: 'assistant', content: [] } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' }
    ),
  },
  Gemini: {
    plain: {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
    },
    stream: events({
      candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }],
    }),
  },
  Ollama: {
    plain: { message: { role: 'assistant', content: 'Hi' }, done: true, done_reason: 'stop' },
    stream: lines(
      { message: { role: 'assistant', content: 'Hi' }, done: false },
      { message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' }
    ),
  },
};
/** Every other backend for chats (#589). TypeSafe and SystemOne only make decisions. */
const others = Object.entries(providers).filter(
  ([name]) =>
    /BackendAdapter$/.test(name) && !/^(AWSBedrock|Cohere|Replicate|TypeSafe|SystemOne)/.test(name)
) as unknown as Array<[string, new (config: object) => BackendAdapter]>;

describe.each(others)('%s, when the server names no model', (name, Adapter) => {
  const { plain, stream } = own[name.replace('BackendAdapter', '')] ?? openai;
  const create = (more?: object) =>
    new Adapter({
      apiKey: 'k',
      accountId: 'a',
      resourceName: 'r',
      deploymentId: 'd',
      baseURL: 'http://localhost:9',
      ...more,
    });

  it('names the one that was asked for, not the adapter', async () => {
    serve(plain, stream);
    expect(new Set(await modelsOf(create(), 'asked'))).toEqual(new Set(['asked']));
  });

  it('names its default, not the one of an earlier answer', async () => {
    serve(plain, stream);
    const request = {
      messages,
      metadata: {
        requestId: 'r',
        timestamp: 0,
        provenance: { backend: 'x', servedModel: 'old', requestedModel: 'old' },
      },
    };
    const backend = create({ defaultModel: 'mine', deploymentId: 'mine' });
    const { metadata } = await backend.execute(request);
    expect(resolveModelName(metadata.provenance)).toBe('mine');
    expect(resolveServedModel(metadata.provenance)).toBeUndefined();
    for await (const part of backend.executeStream({ ...request, stream: true })) {
      if (part.type === 'start') {
        expect(resolveModelName(part.metadata.provenance)).toBe('mine');
      }
    }
  });
});

it.each(others)('%s: a subclass can have a resolveModel() of its own', async (name, Adapter) => {
  class Own extends (Adapter as unknown as new (config: object) => OpenAIBackendAdapter) {
    resolveModel(): string {
      return 'of the subclass';
    }
  }
  const { plain, stream } = own[name.replace('BackendAdapter', '')] ?? openai;
  serve(plain, stream);
  const backend = new Own({
    apiKey: 'k',
    accountId: 'a',
    resourceName: 'r',
    deploymentId: 'd',
    baseURL: 'http://localhost:9',
  });
  expect(new Set(await modelsOf(backend, 'asked'))).toEqual(new Set(['asked']));
});

const ARN = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc';
const ENCODED = encodeURIComponent(ARN);
it.each([
  ARN,
  ENCODED,
  ENCODED.toLowerCase(),
  ` ${ARN}`,
  encodeURIComponent(` ${ARN}`),
  ARN.replace('/', '%2F'),
  ARN.replace('/', ':'),
])('Bedrock: the number of the account stays out, for "%s"', async (arn) => {
  const [, create, plain, stream] = backends[0]!;
  serve(plain, stream);
  expect(new Set(await modelsOf(create({ apiKey: 'k', defaultModel: arn })))).toEqual(
    new Set(['abc'])
  );
});

it.each([
  ['us.anthropic.claude-x-v1:0', 'us.anthropic.claude-x-v1:0', 'us.anthropic.claude-x-v1%3A0'],
  [ARN, ARN.replace('/', '%2F'), ARN.replaceAll(':', '%3A').replace('/', '%252F')],
  // Encoded by the caller: not a second time in the address
  [ENCODED, ENCODED, ENCODED.replaceAll('%', '%25')],
  // Encoded in part
  [ENCODED.replace('%2F', '/'), ENCODED, ENCODED.replaceAll('%', '%25')],
  [String.raw`a%20\..\b?c#d`, 'a%20%5C..%5Cb%3Fc%23d', 'a%2520%255C..%255Cb%253Fc%2523d'],
  ['50%', '50%25', '50%2525'],
])('Bedrock: "%s" is one segment of the path, sent and signed', async (id, sent, signed) => {
  const [, , plain, stream] = backends[0]!;
  serve(plain, stream);
  const keys = { awsAccessKeyId: 'AKIDEXAMPLE', awsSecretAccessKey: 'test' };
  const backend = new AWSBedrockBackendAdapter({ apiKey: '', region: 'us-east-1', ...keys });
  const request = {
    messages,
    parameters: { model: id },
    metadata: { requestId: 'r', timestamp: 0 },
  };
  await backend.execute(request);
  for await (const chunk of backend.executeStream(request)) {
    void chunk;
  }
  const calls = vi.mocked(fetch).mock.calls;
  expect(calls).toHaveLength(2);
  for (const [index, operation] of ['converse', 'converse-stream'].entries()) {
    const [address, init] = calls[index]!;
    const url = new URL(String(address));
    expect(url.pathname).toBe(`/model/${sent}/${operation}`);
    const headers = new Headers(init?.headers);
    const amzDate = headers.get('x-amz-date')!;
    const own = await signAwsRequestV4({
      method: 'POST',
      path: url.pathname,
      headers: { host: url.host, 'x-amz-date': amzDate },
      body: String(init?.body),
      region: 'us-east-1',
      service: 'bedrock',
      accessKeyId: keys.awsAccessKeyId,
      secretAccessKey: keys.awsSecretAccessKey,
      amzDate,
    });
    expect(own.canonicalRequest.split('\n')[1]).toBe(`/model/${signed}/${operation}`);
    expect(headers.get('authorization')).toBe(own.authorizationHeader);
  }
});

it('what a provider reported goes before what was asked for, also of a far hop', () => {
  expect(resolveModelName({ requestedModel: 'a', servedModel: 'b' })).toBe('b');
  expect(
    resolveModelName({ backend: 'tunnel', requestedModel: 'a', upstream: { servedModel: 'b' } })
  ).toBe('b');
  expect(resolveModelName({ backend: 'tunnel', upstream: { requestedModel: 'a' } })).toBe('a');
  expect(resolveModelName({ backend: 'tunnel' })).toBeUndefined();
});
