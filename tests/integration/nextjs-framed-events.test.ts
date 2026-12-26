/**
 * The Next.js route handler sends the events of a frontend that yields complete ones as
 * they are (#451).
 */

import { describe, expect, it } from 'vitest';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';
import { Bridge } from '@johnhenry/aimatey-core';
import { MistralFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, FrontendAdapter, IRChatStream } from '@johnhenry/aimatey-types';

const TEXTS = ['Hi', 'data: [DONE]\n\n'];

const backend = (fails = false) =>
  ({
    metadata: { name: 'fake', version: '1', provider: 'Fake', capabilities: { streaming: true } },
    async *executeStream() {
      yield { type: 'start', sequence: 0, metadata: {} };
      for (const delta of TEXTS) yield { type: 'content', sequence: 1, delta, role: 'assistant' };
      yield fails
        ? { type: 'error', sequence: 2, error: { code: 'PROVIDER_ERROR', message: 'broken' } }
        : { type: 'done', sequence: 2, finishReason: 'stop' };
    },
  }) as unknown as BackendAdapter;

/** The data of each event in the answer of the handler. */
async function events(
  frontend: FrontendAdapter,
  options: { fails?: boolean; transformChunk?: (chunk: string) => string } = {}
): Promise<string[]> {
  const { fails, transformChunk } = options;
  const handler = createChatHandler({
    bridge: new Bridge(frontend, backend(fails)),
    transformChunk,
  });
  const response = await handler(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
    })
  );
  const body = await response.text();
  expect(body.endsWith('\n\n')).toBe(true);
  return body
    .slice(0, -2)
    .split('\n\n')
    .map((event) => {
      expect(event).toMatch(/^data: /);
      return event.slice(6);
    });
}

const delta = (content: string) => JSON.stringify({ choices: [{ delta: { content } }] });

class PlainText extends MistralFrontendAdapter {
  override readonly yieldsFramedEvents = false;

  override async *fromIRStream(stream: IRChatStream): AsyncGenerator<string> {
    for await (const chunk of stream) if (chunk.type === 'content') yield chunk.delta;
  }
}

describe('createChatHandler: the events of a stream', () => {
  it('Mistral: each event once, one [DONE]', async () => {
    expect(await events(new MistralFrontendAdapter())).toEqual([...TEXTS.map(delta), '[DONE]']);
  });

  it('Mistral: an error is the last event, without [DONE]', async () => {
    const sent = await events(new MistralFrontendAdapter(), { fails: true });
    expect(sent).toHaveLength(3);
    expect(JSON.parse(sent[2]!)).toMatchObject({ object: 'error', message: 'broken' });
  });

  it('Mistral: transformChunk gets the whole event', async () => {
    const transformChunk = (event: string) => event.replace('Hi', 'Ho');
    expect((await events(new MistralFrontendAdapter(), { transformChunk }))[0]).toBe(delta('Ho'));
  });

  it('a subclass that yields raw text can turn the flag off: text stays text', async () => {
    expect(await events(new PlainText())).toEqual([
      ...TEXTS.map((text) => JSON.stringify(text)),
      '[DONE]',
    ]);
  });

  it('OpenAI: objects are sent as JSON, as before', async () => {
    const sent = await events(new OpenAIFrontendAdapter());
    expect(sent.at(-1)).toBe('[DONE]');
    expect(sent.filter((data) => data === '[DONE]')).toHaveLength(1);
    expect(sent.join()).toContain('"content":"Hi"');
  });
});
