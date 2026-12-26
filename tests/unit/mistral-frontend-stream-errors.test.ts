/**
 * The Mistral frontend must surface a failed stream instead of ending it as if
 * it had finished.
 */

import { describe, expect, it } from 'vitest';
import { MistralFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRStreamChunk } from '@johnhenry/aimatey-types';

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of source) {
    out.push(item);
  }
  return out;
}

async function* from(chunks: IRStreamChunk[], thrown?: unknown): AsyncGenerator<IRStreamChunk> {
  yield* chunks;
  if (thrown !== undefined) {
    throw thrown;
  }
}

const text: IRStreamChunk = { type: 'content', sequence: 0, delta: 'Hel' };
const failed = (details?: Record<string, unknown>): IRStreamChunk => ({
  type: 'error',
  sequence: 1,
  error: { code: 'PROVIDER_ERROR', message: 'upstream\nexploded', details },
});
const events = async (source: AsyncGenerator<IRStreamChunk>): Promise<unknown[]> =>
  (await collect(new MistralFrontendAdapter().fromIRStream(source))).map((event) => {
    expect(event).toMatch(/^data: .*\n\n$/);
    const data = event.slice('data: '.length).trimEnd();
    return data === '[DONE]' ? data : JSON.parse(data);
  });

describe('MistralFrontendAdapter stream errors', () => {
  it('ends a failed stream with an error object and nothing after it', async () => {
    const all = await events(from([text, failed(), text]));
    expect(all).toHaveLength(2);
    expect(all).toMatchObject([
      { choices: [{ delta: { content: 'Hel' } }] },
      {
        object: 'error',
        message: 'upstream\nexploded',
        type: 'api_error',
        param: null,
        code: 'PROVIDER_ERROR',
      },
    ]);
  });

  it("keeps an upstream error's own type and code", async () => {
    const all = await events(from([failed({ type: 'rate_limit', code: '1300' })]));
    expect(all).toMatchObject([{ object: 'error', type: 'rate_limit', code: '1300' }]);
  });

  it.each([new Error('socket closed'), 'socket closed'])('turns a throw into one', async (e) => {
    expect(await events(from([text], e))).toMatchObject([
      { choices: [{}] },
      { object: 'error', message: 'socket closed', type: 'api_error', code: 'stream_error' },
    ]);
  });

  it('ends a complete stream with [DONE]', async () => {
    const done: IRStreamChunk = { type: 'done', sequence: 1, finishReason: 'stop' };
    expect(await events(from([text, done]))).toMatchObject([
      { choices: [{ delta: { content: 'Hel' } }] },
      { choices: [{ delta: { content: '' }, finish_reason: 'stop' }] },
      '[DONE]',
    ]);
  });
});
