// @vitest-environment jsdom
/**
 * useChat, useCompletion and useObject read each event of a stream, wherever the network
 * cuts it, and report one that says that the answer failed (#456).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useChat, useCompletion, useObject } from '@johnhenry/aimatey-react-core';
import { parseSSEStream } from '@johnhenry/aimatey-react-stream';
import { createStreamFramer, type StreamFraming } from '@johnhenry/aimatey-http-core';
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
import type { FrontendAdapter, IRChatStream } from '@johnhenry/aimatey-types';

const encoder = new TextEncoder();

/** The next `fetch` answers with these pieces, each its own read. */
function respond(pieces: Array<string | Uint8Array>): void {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const piece of pieces) {
            controller.enqueue(typeof piece === 'string' ? encoder.encode(piece) : piece);
          }
          controller.close();
        },
      })
    )
  );
}

type Result = { text: string; finished: string[]; errors: string[] };

const hooks: Record<string, (streamProtocol?: 'text') => Promise<Result>> = {
  async useChat(streamProtocol) {
    const seen: Result = { text: '', finished: [], errors: [] };
    const { result, unmount } = renderHook(() =>
      useChat({
        streamProtocol,
        onFinish: (message) => void seen.finished.push(message.content),
        onError: (error) => void seen.errors.push(error.message),
      })
    );
    await act(async () => void (await result.current.append('hi')));
    seen.text = result.current.messages.at(-1)!.content;
    expect(result.current.error?.message).toBe(seen.errors[0]);
    unmount();
    return seen;
  },
  async useCompletion(streamProtocol) {
    const seen: Result = { text: '', finished: [], errors: [] };
    const { result, unmount } = renderHook(() =>
      useCompletion({
        streamProtocol,
        onFinish: (_, completion) => void seen.finished.push(completion),
        onError: (error) => void seen.errors.push(error.message),
      })
    );
    await act(async () => void (await result.current.complete('hi')));
    seen.text = result.current.completion;
    expect(result.current.error?.message).toBe(seen.errors[0]);
    unmount();
    return seen;
  },
};

/** The object, and what the callbacks got. */
async function runObject() {
  const onFinish = vi.fn();
  const onError = vi.fn();
  const { result, unmount } = renderHook(() => useObject<{ a: string }>({ onFinish, onError }));
  await act(async () => {
    result.current.submit('hi');
    await vi.waitFor(() => expect(onFinish).toHaveBeenCalled());
  });
  const { object } = result.current;
  unmount();
  return { object, finish: onFinish.mock.calls[0]![0], onError };
}

afterEach(() => vi.restoreAllMocks());

const TEXT = 'Zoë 👋 says: \n"hi"';
const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`;
const [first, second] = [TEXT.slice(0, 6), TEXT.slice(6)];
const DONE = 'data: [DONE]';

describe.each(Object.keys(hooks))('%s', (name) => {
  const run = hooks[name]!;
  const complete = { text: TEXT, finished: [TEXT], errors: [] };

  it.each([
    ['\\n', '\n'],
    ['\\r\\n', '\r\n'],
  ])('reads the whole text wherever the body is cut, with %s', async (_, br) => {
    const body = encoder.encode([delta(first), delta(second), DONE].join(br + br) + br + br);
    const wrong: number[] = [];
    for (let at = 1; at < body.length; at++) {
      respond([body.slice(0, at), body.slice(at)]);
      if ((await run()).text !== TEXT) wrong.push(at);
    }
    expect(wrong).toEqual([]);
  });

  it('reads a body that comes byte by byte', async () => {
    const body = encoder.encode(`${delta(first)}\n\n${delta(second)}\n\n${DONE}\n\n`);
    respond(Array.from(body, (byte) => Uint8Array.of(byte)));
    expect(await run()).toEqual(complete);
  });

  it('reads a last event without a line break', async () => {
    respond([`${delta(first)}\n\n`, delta(second)]);
    expect(await run()).toEqual(complete);
  });

  it('skips comments, other fields and data that is not JSON', async () => {
    respond([`: ping\n\nevent: x\n${delta(first)}\n\ndata: ping\n\n${delta(second)}\n\n`]);
    expect(await run()).toEqual(complete);
  });

  it('reads nothing after [DONE]', async () => {
    respond([`${delta(TEXT)}\n\n${DONE}\n\n`, `${delta('more')}\n\n`]);
    expect(await run()).toEqual(complete);
  });

  it('reports a body that ends in the middle of an event', async () => {
    respond([`${delta(first)}\n\n`, delta(second).slice(0, 30)]);
    expect(await run()).toEqual({ text: first, finished: [], errors: ['The answer was cut off'] });
  });

  it.each([
    'data: "Zo',
    'data: ',
    'data',
    'event: x',
    'event: x\n',
    'event: x\nid: 1\n',
    'event: x\nid: 1',
    'data: finished',
    'i',
  ])('reports a body that ends with %j', async (end) => {
    respond([`${delta(first)}\n\n`, end]);
    expect(await run()).toEqual({
      text: first,
      finished: [],
      errors: ['The answer was cut off'],
    });
  });

  it.each([
    '\r',
    ' ',
    ': ping',
    ':',
    'id: 1',
    'retry: 10',
    'data: ping\n',
    'event: ping\ndata: ping\n',
    `${DONE}\n\nevent: x`,
  ])('takes a body that ends with %j as whole', async (end) => {
    respond([`${delta(TEXT)}\n\n`, end]);
    expect(await run()).toEqual(complete);
  });

  it.each([
    { done: true, message: { content: TEXT } },
    { done: true, response: TEXT },
    { choices: [{ delta: { content: TEXT } }] },
  ])('reads only the field of an own server once it was used, not %j', async (last) => {
    const own = (text: string) => JSON.stringify({ content: text, text });
    const events = [own(first), own(second), JSON.stringify(last)];
    respond(events.map((event) => `data: ${event}\n\n`));
    expect(await run()).toEqual(complete);
  });

  it.each([
    ['the question sent back', { message: { role: 'user', content: 'hi' } }, ''],
    ['the question, in the own field', { role: 'user', content: 'hi', text: 'hi' }, ''],
    ['a status', { response: 'ok' }, 'ok'],
    ['a string', 'starting', 'starting'],
  ])('shows the own texts after %s', async (_, before, shown) => {
    const own = (text: string) => ({ content: text, text });
    const events = [before, own(first), own(second)];
    respond(events.map((event) => `data: ${JSON.stringify(event)}\n\n`));
    const text = shown + TEXT;
    expect(await run()).toEqual({ text, finished: [text], errors: [] });
  });

  it.each([
    { choices: [{ delta: { role: 'user', content: 'hi' } }] },
    { candidates: [{ content: { role: 'user', parts: [{ text: 'hi' }] } }] },
    { message: { role: 'user', content: 'hi' }, done: false },
    { type: 'content', role: 'user', delta: 'hi' },
  ])('does not show a message with the role `user`, %j', async (event) => {
    respond([`data: ${JSON.stringify(event)}\n\n${delta(TEXT)}\n\n${DONE}\n\n`]);
    expect(await run()).toEqual(complete);
  });

  it.each(['', 'ai', 'Assistant', 'user'])('with the role %j', async (role) => {
    const formats = [
      (content: string) => ({ role, content, text: content }),
      (content: string) => ({ choices: [{ delta: { role, content } }] }),
    ];
    for (const format of formats) {
      respond([first, second].map((text) => `data: ${JSON.stringify(format(text))}\n\n`));
      const text = role === 'user' ? '' : TEXT;
      expect(await run()).toEqual({ text, finished: [text], errors: [] });
    }
  });

  it('skips an own text that is the whole answer again', async () => {
    const formats = [
      (content: string) => ({ message: { content }, done: false }),
      (response: string) => ({ response, done: false }),
      (text: string) => ({ type: 'content', delta: text }),
    ];
    for (const format of formats) {
      const events = [format(first), format(second), { done: true, content: TEXT, text: TEXT }];
      respond(events.map((event) => `data: ${JSON.stringify(event)}\n\n`));
      expect(await run()).toEqual(complete);
    }
  });

  it.each([[null], ['x', null], null, 'x', {}])('takes the Gemini parts %j', async (...args) => {
    const parts = args.length > 1 ? args : args[0];
    const event = JSON.stringify({ candidates: [{ content: { parts } }] });
    respond([`data: ${event}\n\n${delta(TEXT)}\n\n`]);
    expect(await run()).toEqual(complete);
  });

  // Formats that always have an end, without it and with it
  const openai = (delta: object, finish_reason: string | null = null) => ({
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason }],
  });
  const claude = [
    {
      type: 'message_start',
      message: { type: 'message', role: 'assistant', content: [], stop_reason: null },
    },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: TEXT } },
    { type: 'content_block_stop', index: 0 },
  ];
  const generic = [
    { type: 'start', sequence: 0, metadata: {} },
    { type: 'content', sequence: 1, delta: TEXT },
  ];
  it.each([
    ['Anthropic', claude, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    ['Anthropic', claude, { type: 'message_stop' }],
    ['OpenAI', [openai({ content: TEXT })], openai({}, 'stop')],
    ['Ollama chat', [{ message: { content: TEXT }, done: false }], { done: true }],
    ['Ollama generate', [{ response: TEXT, done: false }], { response: '', done: true }],
    ['Generic', generic, { type: 'done', sequence: 2, finishReason: 'stop' }],
  ])('%s without its end is cut off, %#', async (_name, events, end) => {
    const lines = (list: object[]) => list.map((event) => `data: ${JSON.stringify(event)}\n\n`);
    const cut = { text: TEXT, finished: [], errors: ['The answer was cut off'] };
    respond(lines(events));
    expect(await run()).toEqual(cut);
    respond(lines([...events, end]));
    expect(await run()).toEqual(complete);
    respond([...lines(events), `${DONE}\n\n`]);
    expect(await run()).toEqual(complete);
    // What comes after the end, such as the usage, does not open it again
    respond(lines([...events, end, { ...events[0]!, choices: [] }]));
    expect((await run()).errors).toEqual([]);
  });

  it.each([
    [{ choices: [{ delta: { content: TEXT }, finish_reason: null }] }],
    [{ type: 'start' }, { content: TEXT, text: TEXT }],
    [{ content: TEXT, text: TEXT, done: false }],
    // Not the one of Anthropic, whose event always has a message with this type
    [{ type: 'message_start' }, { content: TEXT, text: TEXT }, { type: 'message_end' }],
    [{ type: 'message_start', message: { id: 'm' } }, { content: TEXT, text: TEXT }],
  ])('needs no end after events that a server writes by hand, %#', async (...events) => {
    respond(events.map((event) => `data: ${JSON.stringify(event)}\n\n`));
    expect(await run()).toEqual(complete);
  });

  it('with the text protocol, takes the body as it is', async () => {
    respond(Array.from(encoder.encode(TEXT), (byte) => Uint8Array.of(byte)));
    expect(await run('text')).toEqual(complete);
  });
});

// ----------------------------------------------------------------------------
// The events of each frontend, as the HTTP handlers send them
// ----------------------------------------------------------------------------

const frontends: Array<[string, () => FrontendAdapter, StreamFraming]> = [
  ['OpenAI', () => new OpenAIFrontendAdapter(), 'openai'],
  ['Anthropic', () => new AnthropicFrontendAdapter(), 'anthropic'],
  ['Gemini', () => new GeminiFrontendAdapter(), 'gemini'],
  ['Mistral', () => new MistralFrontendAdapter(), 'framed'],
  ['Ollama chat', () => new OllamaFrontendAdapter(), 'generic'],
  ['Ollama chat, NDJSON', () => new OllamaFrontendAdapter(), 'ollama'],
  ['Ollama generate', () => new OllamaGenerateFrontendAdapter(), 'generic'],
  ['Chrome AI', () => new ChromeAIFrontendAdapter(), 'generic'],
  ['Generic', () => new GenericFrontendAdapter(), 'generic'],
];

async function* answer(texts: string[], fails: boolean): IRChatStream {
  yield {
    type: 'start',
    sequence: 0,
    metadata: { requestId: 'r', timestamp: 0, provenance: {} },
  } as never;
  for (const [i, text] of texts.entries()) {
    yield { type: 'content', sequence: i + 1, delta: text, role: 'assistant' } as never;
  }
  yield fails
    ? ({
        type: 'error',
        sequence: 9,
        error: { code: 'PROVIDER_ERROR', message: 'broken' },
      } as never)
    : ({
        type: 'done',
        sequence: 9,
        finishReason: 'stop',
        message: { role: 'assistant', content: texts.join('') },
      } as never);
}

/** The body, cut into pieces of 7 bytes. */
async function bodyOf(
  create: () => FrontendAdapter,
  framing: StreamFraming,
  texts: string[],
  fails = false
): Promise<Uint8Array[]> {
  const framer = createStreamFramer(framing);
  let body = '';
  for await (const chunk of create().fromIRStream!(answer(texts, fails))) {
    body += framer.frame(chunk);
  }
  const bytes = encoder.encode(body + framer.end());
  return Array.from({ length: Math.ceil(bytes.length / 7) }, (_, i) =>
    bytes.slice(i * 7, i * 7 + 7)
  );
}

describe.each(frontends)('the events of %s', (frontend, create, framing) => {
  it.each(Object.keys(hooks))('%s takes no part of an event for an end', async (name) => {
    const whole = Buffer.concat(await bodyOf(create, framing, [first, second]));
    const wrong: string[] = [];
    for (let at = 1; at < whole.length; at++) {
      const body = whole.subarray(0, at);
      const last = body.toString('latin1').split('\n').at(-1)!.trim();
      // These formats always have an end
      const text = body.toString('latin1');
      const lacksEnd =
        /"message_start"|"chat\.completion\.chunk"|"done":false|"type":"start"/.test(text) &&
        !/"message_stop"|_reason":"|"done":true|"type":"done"|\[DONE\]/.test(text);
      // Between two lines, or after a whole line that only lacks its line break, nothing
      // shows that more was to come, unless an event was named and has no data.
      const isWhole =
        (last === '' && !/(^|\n)event:[^\n]*\n$/.test(body.toString('latin1'))) ||
        ((last.startsWith('data:') || last.startsWith('{')) && [10, 13].includes(whole[at]!));
      respond([body]);
      const { errors } = await hooks[name]!();
      if (errors[0] !== (isWhole && !lacksEnd ? undefined : 'The answer was cut off')) {
        wrong.push(body.toString().slice(-40));
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(Object.keys(hooks))('%s gets the text', async (name) => {
    respond(await bodyOf(create, framing, [first, second]));
    expect(await hooks[name]!()).toEqual({ text: TEXT, finished: [TEXT], errors: [] });
  });

  it('useObject gets the object', async () => {
    respond(await bodyOf(create, framing, ['{"a":"', 'Zoë"}']));
    const { object, finish } = await runObject();
    expect(object).toEqual({ a: 'Zoë' });
    expect(finish).toEqual({ object: { a: 'Zoë' }, error: undefined });
  });

  // The stream of the Chrome AI frontend throws instead: it has no event for an error.
  it.skipIf(frontend === 'Chrome AI')('an error is reported, and the text stays', async () => {
    const body = await bodyOf(create, framing, [first], true);
    for (const run of Object.values(hooks)) {
      respond(body);
      expect(await run()).toEqual({ text: first, finished: [], errors: ['broken'] });
    }
    respond(body);
    const { finish, onError } = await runObject();
    expect(onError).toHaveBeenCalledWith(new Error('broken'));
    expect(finish).toMatchObject({ object: undefined, error: { message: 'broken' } });
  });
});

describe('useObject, with events of an own server', () => {
  it('does not read a message with the role `user`', async () => {
    const json = '{"a":"x"}';
    const events = [
      { message: { role: 'user', content: 'hi' } },
      { type: 'content', role: 'user', delta: 'hi' },
      { delta: json },
    ];
    respond(events.map((event) => `data: ${JSON.stringify(event)}\n\n`));
    expect((await runObject()).finish).toEqual({ object: { a: 'x' }, error: undefined });
  });

  it.each(['object', 'partial', 'delta'])('reads only `%s` once it was used', async (field) => {
    const json = '{"a":"x"}';
    const own = { [field]: field === 'object' ? JSON.parse(json) : json };
    respond(
      [own, { done: true, response: '{"a":"y"}' }].map((e) => `data: ${JSON.stringify(e)}\n\n`)
    );
    expect((await runObject()).object).toEqual({ a: 'x' });
  });

  it.each([
    ['object', ['{"object":{"a":"x"}}'], undefined],
    ['partial', ['{"partial":"{\\"a\\":"}', '{"partial":"{\\"a\\":\\"x\\"}"}'], { a: 'x' }],
    ['delta', ['{"delta":"{\\"a\\":"}', '{"delta":"\\"x\\"}"}'], { a: 'x' }],
  ])('reads `%s` wherever the body is cut', async (_, events, finished) => {
    const body = encoder.encode(events.map((event) => `data: ${event}\n\n`).join(''));
    for (let at = 1; at < body.length; at += 3) {
      respond([body.slice(0, at), body.slice(at)]);
      const { object, finish } = await runObject();
      expect(object, `cut at ${at}`).toEqual({ a: 'x' });
      expect(finish.object).toEqual(finished);
    }
  });
});

describe('parseSSEStream', () => {
  it.each(['\n', '\r\n'])(
    'reads events with the line break %j wherever the body is cut',
    async (br) => {
      const text = ['event: a', 'id: 1', 'data: é', 'data: 2', '', ': ping', '', 'data: 3'].join(
        br
      );
      const body = encoder.encode(text);
      for (let at = 1; at < body.length; at++) {
        respond([body.slice(0, at), body.slice(at)]);
        const events = [];
        for await (const event of parseSSEStream(await fetch('/x'))) events.push(event);
        expect(events, `cut at ${at}`).toEqual([
          { event: 'a', id: '1', data: 'é\n2' },
          { data: '3' },
        ]);
      }
    }
  );

  it('gives nothing when it was aborted before', async () => {
    respond(['data: 1\n\n']);
    const events = [];
    const signal = AbortSignal.abort();
    for await (const event of parseSSEStream(await fetch('/x'), { signal })) events.push(event);
    expect(events).toEqual([]);
  });
});
