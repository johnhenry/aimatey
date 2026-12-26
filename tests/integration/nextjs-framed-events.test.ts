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
async function events(frontend: FrontendAdapter, { fails = false } = {}): Promise<string[]> {
  const handler = createChatHandler({ bridge: new Bridge(frontend, backend(fails)) });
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

class PlainText extends MistralFrontendAdapter {
  override readonly yieldsFramedEvents = false;

  override async *fromIRStream(stream: IRChatStream): AsyncGenerator<string> {
    for await (const chunk of stream) if (chunk.type === 'content') yield chunk.delta;
  }
}

describe('createChatHandler: the events of a stream', () => {
  it('Mistral: each event once, one [DONE]', async () => {
    const sent = await events(new MistralFrontendAdapter());
    expect(sent.pop()).toBe('[DONE]');
    const texts = sent.map((data) => JSON.parse(data).choices[0].delta.content);
    // The last event has the finish reason, and no text.
    expect(texts).toEqual([...TEXTS, '']);
  });

  it('Mistral: an error is the last event, without [DONE]', async () => {
    const sent = await events(new MistralFrontendAdapter(), { fails: true });
    expect(sent).toHaveLength(3);
    expect(JSON.parse(sent[2]!)).toMatchObject({ object: 'error', message: 'broken' });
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
