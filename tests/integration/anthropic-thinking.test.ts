/**
 * The thinking of Claude in a tool loop (#495). The API wants an answer back as it sent it,
 * with every `thinking` and `redacted_thinking` block unchanged and in its place.
 *
 * @see https://platform.claude.com/docs/en/build-with-claude/thinking/reference/tool-use
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  GeminiBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  GenericFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import { createCachingMiddleware } from '@johnhenry/aimatey-middleware';
import type { IRChatRequest, IRMessage, IRStreamChunk } from '@johnhenry/aimatey-types';
import { restoreAnthropicThinking } from '@johnhenry/aimatey-utils';

const thought = (thinking: string, signature: string) => ({
  type: 'thinking',
  thinking,
  signature,
});
const redacted = { type: 'redacted_thinking', data: 'ENCRYPTED' };
const text = (value: string) => ({ type: 'text', text: value });
const call = (id: string) => ({ type: 'tool_use', id, name: 'time', input: { zone: id } });

/** What the API answers. Each must come back unchanged. */
const answers: Array<[string, any[]]> = [
  ['before a call', [thought('Which zone?', 'SIG1'), call('a')]],
  ['without text, as with display omitted', [thought('', 'SIG1'), text('Let me see.'), call('a')]],
  ['alone, as when the token limit cut the answer', [thought('Hm', 'SIG1')]],
  ['redacted', [thought('Hm', 'SIG1'), redacted, call('a')]],
  [
    'between other blocks',
    [
      thought('One', 'SIG1'),
      text('First,'),
      thought('Two', 'SIG2'),
      text(' then.'),
      redacted,
      call('a'),
      call('b'),
    ],
  ],
];

const usage = { input_tokens: 1, output_tokens: 1 };
const message = { id: 'm', type: 'message', role: 'assistant', model: 'claude', usage };

const events = (content: any[]) => [
  { type: 'message_start', message: { ...message, content: [] } },
  ...content.flatMap((block, index) => {
    const delta = (value: object) => ({ type: 'content_block_delta', index, delta: value });
    const start = (content_block: object) => ({
      type: 'content_block_start',
      index,
      content_block,
    });
    const stop = { type: 'content_block_stop', index };
    switch (block.type) {
      case 'text':
        return [start(text('')), delta({ type: 'text_delta', text: block.text }), stop];
      case 'thinking':
        return [
          start(thought('', '')),
          // An event without text comes in every block.
          delta({ type: 'thinking_delta', thinking: '', estimated_tokens: 5 }),
          ...[...block.thinking].map((thinking) => delta({ type: 'thinking_delta', thinking })),
          delta({ type: 'signature_delta', signature: block.signature }),
          stop,
        ];
      case 'redacted_thinking':
        return [
          start(block),
          delta({ type: 'thinking_delta', thinking: '', estimated_tokens: 5 }),
          stop,
        ];
      default:
        return [
          start({ ...block, input: {} }),
          delta({ type: 'input_json_delta', partial_json: JSON.stringify(block.input) }),
          stop,
        ];
    }
  }),
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage },
  { type: 'message_stop' },
];

/** The API, which gives `content`. */
const api = (content: any[]) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation((_, init) =>
    Promise.resolve(
      JSON.parse(String(init!.body)).stream
        ? new Response(
            events(content)
              .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
              .join('')
          )
        : Response.json({ ...message, content, stop_reason: 'tool_use' })
    )
  );
const sent = (fetch: ReturnType<typeof api>) =>
  JSON.parse(String(fetch.mock.lastCall![1]!.body)) as any;

/** The message that a client of the API builds from the events of a stream. */
function assemble(stream: any[]): any[] {
  const content: any[] = [];
  let open: number | undefined;
  for (const event of stream) {
    if (event.type === 'content_block_start') {
      expect(open).toBeUndefined();
      expect(event.index).toBe(content.length);
      open = event.index;
      content.push({ ...event.content_block, ...(event.content_block.input && { input: '' }) });
    } else if (event.type === 'content_block_delta') {
      expect(event.index).toBe(open);
      const block = content[event.index];
      const { type, ...delta } = event.delta;
      if (type === 'input_json_delta') block.input += delta.partial_json;
      else if (type === 'text_delta') block.text += delta.text;
      else if (type === 'thinking_delta' && delta.thinking) block.thinking += delta.thinking;
      else if (type === 'signature_delta') block.signature += delta.signature;
    } else if (event.type === 'content_block_stop') {
      expect(event.index).toBe(open);
      open = undefined;
    }
  }
  expect(open).toBeUndefined();
  return content.map((block) =>
    block.type === 'tool_use' ? { ...block, input: JSON.parse(block.input) } : block
  );
}

const backend = () => new AnthropicBackendAdapter({ apiKey: 'k' });
const question = { role: 'user' as const, content: 'What time is it?' };
const results = (content: any[]) => ({
  role: 'user' as const,
  content: content
    .filter(({ type }) => type === 'tool_use')
    .map(({ id }) => ({ type: 'tool_result' as const, tool_use_id: id, content: 'noon' })),
});

const next = (content: any[]) =>
  content.some(({ type }) => type === 'tool_use') ? results(content) : question;

afterEach(() => void vi.restoreAllMocks());

describe.each([
  ['the backend', backend],
  ['the Router', () => new Router({ fallbackStrategy: 'none' }).register('a', backend())],
])('an Anthropic client and %s', (_, create) => {
  it.each(answers)('keep thinking %s', async (_name, content) => {
    const fetch = api(content);
    const bridge = new Bridge(new AnthropicFrontendAdapter(), create());
    const request = {
      model: 'claude',
      max_tokens: 9,
      thinking: { type: 'adaptive', display: 'summarized' },
      tools: [{ name: 'time', input_schema: { type: 'object', properties: {} } }],
    };
    const answer = await bridge.chat({ ...request, messages: [question] });
    expect(answer.content).toEqual(content);
    expect(sent(fetch).thinking).toEqual(request.thinking);

    const stream: any[] = [];
    for await (const event of bridge.chatStream({
      ...request,
      stream: true,
      messages: [question],
    })) {
      stream.push(event);
    }
    expect(assemble(stream)).toEqual(content);

    await bridge.chat({
      ...request,
      messages: [question, { role: 'assistant', content: answer.content }, next(content)],
    });
    expect(sent(fetch).messages[1]).toEqual({ role: 'assistant', content });
  });
});

describe('a client that keeps the message of the IR', () => {
  const request = (messages: IRMessage[], stream = false): IRChatRequest => ({
    messages,
    stream,
    metadata: { requestId: 'r', timestamp: 0 },
  });

  it.each(answers)('keeps thinking %s, streamed too', async (_, content) => {
    const fetch = api(content);
    const bridge = new Bridge(new GenericFrontendAdapter(), backend());
    const first = await bridge.chat(request([question]));
    let last: IRStreamChunk | undefined;
    const sequence: number[] = [];
    for await (const chunk of bridge.chatStream(request([question], true))) {
      last = chunk;
      sequence.push(chunk.sequence);
    }
    expect(sequence).toEqual(sequence.map((__, i) => i));
    const streamed = last?.type === 'done' ? last.message! : undefined;
    expect(streamed).toEqual(first.message);

    await bridge.chat(request([question, streamed!, question]));
    expect(sent(fetch).messages[1]).toEqual({ role: 'assistant', content });
  });

  it('keeps thinking before a plain text', async () => {
    const content = [thought('Hm', 'SIG'), text('Noon')];
    const fetch = api(content);
    const { message: answer } = await backend().execute(request([question]));
    expect(answer.content).toBe('Noon');
    await backend().execute(request([question, answer, question]));
    expect(sent(fetch).messages[1].content).toEqual(content);
  });
});

describe('others', () => {
  const content = answers.at(-1)![1];

  it('get nothing of the thinking in a request', async () => {
    const ir = await new AnthropicFrontendAdapter().toIR({
      model: 'm',
      max_tokens: 9,
      thinking: { type: 'adaptive' },
      messages: [question, { role: 'assistant', content }, results(content)],
    });
    for (const other of [
      new OpenAIBackendAdapter({ apiKey: 'k' }),
      new GeminiBackendAdapter({ apiKey: 'k' }),
    ]) {
      expect(JSON.stringify(other.fromIR(ir))).not.toMatch(/thinking|SIG|ENCRYPTED/);
    }
  });

  it('get nothing of it in an answer', async () => {
    api(content);
    const bridge = new Bridge(new OpenAIFrontendAdapter(), backend());
    const request = { model: 'm', messages: [question] };
    expect(JSON.stringify((await bridge.chat(request)).choices)).not.toMatch(/SIG|ENCRYPTED/);
    for await (const chunk of bridge.chatStream({ ...request, stream: true })) {
      expect(JSON.stringify(chunk)).not.toMatch(/SIG|ENCRYPTED|thinking/);
    }
  });

  it('a user message never has thinking', async () => {
    const ir = await new AnthropicFrontendAdapter().toIR({
      model: 'm',
      max_tokens: 9,
      messages: [{ role: 'user', content: [thought('a', 'b') as never, text('Hi') as never] }],
    });
    expect(backend().fromIR(ir).messages).toEqual([{ role: 'user', content: [text('Hi')] }]);
  });
});

it('only thinking comes back from a stored message', () => {
  const block = thought('Hm', 'SIG');
  const thinking = [null, { index: 0, block: null }, { index: 0, block: text('x') }];
  const restore = (list: unknown[]) =>
    restoreAnthropicThinking(
      { role: 'assistant', content: 'Hi', metadata: { anthropic: { thinking: list } } },
      [text('Hi')]
    );
  expect(restore(thinking)).toEqual([text('Hi')]);
  expect(restore([...thinking, { index: 0, block }])).toEqual([block, text('Hi')]);
});

it('the Router can fall back after a long thinking', async () => {
  const [start, open, delta] = events([thought('Hm', 'SIG')]);
  const error = { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } };
  const cut = [start, open, ...Array(50).fill(delta), error];
  const bodies = [cut, events([text('Noon')])];
  vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
    Promise.resolve(
      new Response(
        bodies
          .shift()!
          .map((e) => `data: ${JSON.stringify(e)}\n\n`)
          .join('')
      )
    )
  );
  const router = new Router({ fallbackStrategy: 'sequential' })
    .register('a', backend())
    .register('b', backend());
  router.setFallbackChain(['a', 'b']);
  const chunks: IRStreamChunk[] = [];
  for await (const chunk of router.executeStream({
    messages: [question],
    stream: true,
    metadata: { requestId: 'r', timestamp: 0 },
  })) {
    chunks.push(chunk);
  }
  expect(chunks.at(-1)).toMatchObject({ type: 'done', message: { content: 'Noon' } });
  expect(chunks.some(({ type }) => type === 'metadata')).toBe(false);
});

it('the cache keeps answers with another thinking setting apart', async () => {
  const fetch = api([text('Noon')]);
  const bridge = new Bridge(new AnthropicFrontendAdapter(), backend());
  bridge.use(createCachingMiddleware({ unidentified: 'share' }));
  for (const type of ['adaptive', 'disabled', 'adaptive']) {
    const thinking = { type };
    await bridge.chat({ model: 'claude', max_tokens: 9, thinking, messages: [question] });
  }
  expect(fetch).toHaveBeenCalledTimes(2);
});
