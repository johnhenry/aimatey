/** The stream events of the Mistral frontend have the fields of Mistral's API (#465). */

import { describe, expect, it } from 'vitest';
import { MistralFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRStreamChunk } from '@johnhenry/aimatey-types';

async function events(...chunks: object[]): Promise<any[]> {
  const out: unknown[] = [];
  const source = (async function* () {
    yield* chunks as IRStreamChunk[];
  })();
  for await (const event of new MistralFrontendAdapter().fromIRStream(source)) {
    const data = /^data: (.*)\n\n$/.exec(event)![1]!;
    out.push(data === '[DONE]' ? data : JSON.parse(data));
  }
  return out;
}

const start = {
  type: 'start',
  metadata: { requestId: 'r1', timestamp: 5_000, provenance: { servedModel: 'mistral-large' } },
};
const text = (delta: string) => ({ type: 'content', delta, role: 'assistant' });
const done = (more: object = {}) => ({ type: 'done', finishReason: 'stop', ...more });
const usage = { promptTokens: 3, completionTokens: 2, totalTokens: 5 };
const sent = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 };

describe('MistralFrontendAdapter.fromIRStream()', () => {
  it('sends whole chunks, with the finish reason and the usage in the last one', async () => {
    const head = { id: 'r1', object: 'chat.completion.chunk', created: 5, model: 'mistral-large' };
    const choice = (delta: object, finish_reason: string | null = null) => ({
      ...head,
      choices: [{ index: 0, delta, finish_reason }],
    });
    expect(await events(start, text('Hel'), text('lo'), done({ usage }))).toEqual([
      choice({ role: 'assistant', content: 'Hel' }),
      choice({ content: 'lo' }),
      { ...choice({ content: '' }, 'stop'), usage: sent },
      '[DONE]',
    ]);
  });

  it('takes the usage from events before the last one', async () => {
    const metadata = [
      { type: 'metadata', usage: { promptTokens: 3 } },
      { type: 'metadata', usage: { completionTokens: 2 } },
    ];
    expect((await events(start, ...metadata, done())).at(-2)).toMatchObject({ usage: sent });
  });

  it('has no usage when the backend gave none, or a part of it', async () => {
    for (const part of [undefined, { promptTokens: 3 }]) {
      const all = await events(start, text('a'), done({ usage: part }));
      expect(all.at(-2)).not.toHaveProperty('usage');
    }
  });

  it.each([
    ['length', 'length'],
    ['tool_calls', 'length'],
    ['content_filter', 'error'],
    ['cancelled', 'error'],
    ['error', 'error'],
    // From a custom backend
    [undefined, null],
  ])('finish reason %s, without a tool call', async (finishReason, finish_reason) => {
    const all = await events(start, text('a'), done({ finishReason }));
    expect(all.at(-2).choices[0].finish_reason).toBe(finish_reason);
  });

  it('finish reason of a tool call, when the backend gives none', async () => {
    const call = { type: 'tool_use', id: 'c', name: 'f', inputDelta: '{}' };
    const all = await events(start, call, done({ finishReason: undefined }));
    expect(all.at(-2).choices[0].finish_reason).toBe('tool_calls');
  });

  it('has an id, a time and a model also without a start', async () => {
    const [first, last] = await events(text('a'), done());
    expect(first).toMatchObject({
      id: expect.stringMatching(/^mistral-\d+$/),
      created: expect.any(Number),
      model: 'mistral-small',
    });
    expect(last.id).toBe(first.id);
    const [untimed] = await events({ ...start, metadata: { requestId: 'r1' } }, text('a'));
    expect(untimed).toMatchObject({ id: 'r1', created: expect.any(Number) });
  });
});
