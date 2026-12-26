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
