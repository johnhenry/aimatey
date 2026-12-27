/**
 * In-stream failures on the adapters with an OpenAI-style body and streamed
 * tool calls (#197 group A).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AI21BackendAdapter,
  CerebrasBackendAdapter,
  DashScopeBackendAdapter,
  DeepInfraBackendAdapter,
  FireworksAIBackendAdapter,
  MistralBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { describeStreamFailures, openAIFrames, runStream } from './stream-failure-suite.js';

const { content, finish } = openAIFrames;
const config = { apiKey: 'k' };

const adapters = {
  AI21: () => new AI21BackendAdapter(config),
  Cerebras: () => new CerebrasBackendAdapter(config),
  DashScope: () => new DashScopeBackendAdapter(config),
  DeepInfra: () => new DeepInfraBackendAdapter(config),
  Fireworks: () => new FireworksAIBackendAdapter(config),
  Mistral: () => new MistralBackendAdapter(config),
};

for (const [name, create] of Object.entries(adapters)) describeStreamFailures(name, create);

describe('what these adapters add to the stream is kept (#197)', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(Object.entries(adapters))('%s: tool calls are still assembled', async (_, create) => {
    const call = (args: string, id = '') =>
      `data: ${JSON.stringify({
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  ...(id && { id }),
                  function: { ...(id && { name: 'f' }), arguments: args },
                },
              ],
            },
          },
        ],
      })}\n\n`;
    const { chunks } = await runStream(create(), [
      call('{"a"', 'call_1'),
      call(':1}'),
      finish.replace('"stop"', '"tool_calls"'),
      'data: [DONE]\n\n',
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'tool_use', 'tool_use', 'done']);
    const done = chunks.at(-1)!;
    if (done.type === 'done') {
      expect(done.finishReason).toBe('tool_calls');
      expect(done.message?.content).toContainEqual({
        type: 'tool_use',
        id: 'call_1',
        name: 'f',
        input: { a: 1 },
      });
    }
  });

  it.each<[string, string[], object, object, string?]>([
    ['at the start', [], {}, { retryable: true }],
    ['after text', [content('Hi')], {}, { retryable: true }],
    [
      'with a 429',
      [],
      { raw_status_code: 429 },
      { retryable: true, statusCode: 429 },
      'RATE_LIMIT_EXCEEDED',
    ],
    [
      'with a 400',
      [],
      { raw_status_code: 400 },
      { retryable: false, statusCode: 400 },
      'INVALID_REQUEST',
    ],
  ])(
    'Mistral: an error event says what went wrong, %s',
    async (_, before, status, details, code = 'PROVIDER_ERROR') => {
      const event = {
        object: 'error',
        message: 'Service tier capacity exceeded',
        type: 'service_tier_capacity_exceeded',
        param: null,
        code: '3505',
        ...status,
      };
      const { chunks } = await runStream(adapters.Mistral(), [
        ...before,
        `data: ${JSON.stringify(event)}\n\n`,
      ]);
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: {
          code,
          message: expect.stringContaining('Service tier capacity exceeded'),
          details: { type: 'service_tier_capacity_exceeded', code: '3505', ...details },
        },
      });
    }
  );

  it('Cerebras: time_info stays on the done chunk', async () => {
    const time = { completion_time: 1, prompt_time: 2, total_time: 3 };
    const { chunks } = await runStream(adapters.Cerebras(), [
      content('Hi'),
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], time_info: time })}\n\n`,
    ]);
    expect(chunks.at(-1)).toMatchObject({ type: 'done', cerebras_timing: time });
  });

  it('Fireworks: usage sent after finish_reason, with no choices, is on the done chunk (#339)', async () => {
    const { chunks } = await runStream(adapters.Fireworks(), [
      content('Hi'),
      finish,
      'data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}\n\n',
      'data: [DONE]\n\n',
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({
      usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
      message: { content: 'Hi' },
    });
  });

  it('Fireworks: usage stays on the done chunk', async () => {
    const { chunks } = await runStream(adapters.Fireworks(), [
      content('Hi'),
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}\n\n',
    ]);
    expect(chunks.at(-1)).toMatchObject({
      type: 'done',
      usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
    });
  });
});
