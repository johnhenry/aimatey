/**
 * When the client disconnects, the route handlers of aimatey-react-nextjs stop the
 * request to the provider (#367).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createChatHandler,
  createSSEResponse,
  createStreamingResponse,
} from '@johnhenry/aimatey-react-nextjs/server';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';

const sse = (choice: object) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, ...choice }] })}\n\n`;
const text = sse({ delta: { content: 'Hi' } });

/** A provider that sends `parts` and then nothing more, until its signal is aborted. */
function silentProvider(parts: string[]) {
  const seen: { signal?: AbortSignal } = {};
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const signal = (seen.signal = init!.signal!);
    const aborted = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason))
    );
    aborted.catch(() => {});
    if (parts.length === 0) return aborted;
    return new Response(
      new ReadableStream({
        start(controller) {
          for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
          aborted.catch((error) => controller.error(error));
        },
      })
    );
  });
  return seen;
}

const bridge = new Bridge(new OpenAIFrontendAdapter(), new OpenAIBackendAdapter({ apiKey: 'k' }));

const request = (stream: boolean, signal?: AbortSignal) =>
  new Request('http://localhost/api/chat', {
    method: 'POST',
    body: JSON.stringify({ model: 'm', stream, messages: [{ role: 'user', content: 'hi' }] }),
    signal,
  });

/** Read until the body has `wanted`. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, wanted: string) {
  let seen = '';
  while (!seen.includes(wanted)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`ended before ${wanted}: ${seen}`);
    seen += new TextDecoder().decode(value);
  }
}

afterEach(() => vi.restoreAllMocks());

describe('createChatHandler', () => {
  it.each([
    ['', undefined],
    [' with transformChunk', (chunk: string) => chunk],
  ])('stops the provider when the body is cancelled%s', async (_, transformChunk) => {
    const provider = silentProvider([text]);
    const response = await createChatHandler({ bridge, transformChunk })(request(true));
    const reader = response.body!.getReader();
    await readUntil(reader, 'Hi');
    expect(provider.signal!.aborted).toBe(false);

    await reader.cancel();
    expect(provider.signal!.aborted).toBe(true);
  });

  it('stops the provider when the request of a stream is aborted', async () => {
    const provider = silentProvider([text]);
    const client = new AbortController();
    const response = await createChatHandler({ bridge })(request(true, client.signal));
    await readUntil(response.body!.getReader(), 'Hi');

    client.abort();
    expect(provider.signal!.aborted).toBe(true);
  });

  it('stops the provider when the request without a stream is aborted, and reports no error', async () => {
    const provider = silentProvider([]);
    const client = new AbortController();
    const onError = vi.fn(() => new Response());
    const pending = createChatHandler({ bridge, onError })(request(false, client.signal));
    await vi.waitFor(() => expect(provider.signal).toBeDefined());

    client.abort();
    expect((await pending).status).toBe(499);
    expect(provider.signal!.aborted).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not cancel a stream that is complete', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(`${text}${sse({ delta: {}, finish_reason: 'stop' })}data: [DONE]\n\n`)
    );
    const chatStream = vi.spyOn(bridge, 'chatStream');
    const response = await createChatHandler({ bridge })(request(true));
    expect(await response.text()).toMatch(/Hi[^]*data: \[DONE\]\n\n$/);
    expect(chatStream.mock.calls[0]![1]!.signal!.aborted).toBe(false);
  });

  it('still reports an error of the provider', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 400 }));
    const onError = vi.fn(() => new Response(null, { status: 502 }));
    const response = await createChatHandler({ bridge, onError })(request(false));
    expect(response.status).toBe(502);
  });
});

describe.each([
  ['createSSEResponse', createSSEResponse],
  ['createStreamingResponse', createStreamingResponse],
])('%s', (_, create) => {
  it('closes the stream when the body is cancelled', async () => {
    let closed = false;
    async function* source() {
      try {
        for (;;) {
          yield 'a';
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      } finally {
        closed = true;
      }
    }
    const reader = create(source()).body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('sends an error of the stream to the reader', async () => {
    async function* source() {
      yield 'a';
      throw new Error('broken');
    }
    await expect(create(source()).text()).rejects.toThrow('broken');
  });
});
