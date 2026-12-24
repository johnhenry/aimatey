/**
 * In-stream failures on the adapters that keep something extra from the stream
 * (Together, OpenRouter, Hugging Face), and on Cohere's typed events and
 * Cloudflare (#197 groups C and D).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  CloudflareBackendAdapter,
  CohereBackendAdapter,
  HuggingFaceBackendAdapter,
  OpenRouterBackendAdapter,
  TogetherAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import {
  describeStreamFailures,
  openAIFrames,
  runStream,
  type StreamFrames,
} from './stream-failure-suite.js';

const { content, finish } = openAIFrames;
const config = { apiKey: 'k' };
const openrouter = () => new OpenRouterBackendAdapter(config);
const huggingface = () => new HuggingFaceBackendAdapter(config);
const cohere = () => new CohereBackendAdapter(config);

const cohereFrames: StreamFrames = {
  content: (t) =>
    `event: content-delta\ndata: {"type":"content-delta","index":0,"delta":{"message":{"content":{"text":"${t}"}}}}\n\n`,
  finish:
    'event: message-end\ndata: {"type":"message-end","delta":{"finish_reason":"COMPLETE"}}\n\n',
};

describeStreamFailures('Together AI', () => new TogetherAIBackendAdapter(config));
describeStreamFailures('OpenRouter', openrouter);
describeStreamFailures('Hugging Face', huggingface);
describeStreamFailures('Cohere', cohere, cohereFrames);
describeStreamFailures(
  'Cloudflare',
  () => new CloudflareBackendAdapter({ apiKey: 'k', accountId: 'a' })
);

describe('what these adapters add to the stream is kept (#197)', () => {
  afterEach(() => vi.restoreAllMocks());

  const usageFrame =
    'data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}\n\n';

  it.each([
    ['OpenRouter', openrouter],
    ['Hugging Face', huggingface],
  ])('%s: usage sent after finish_reason is on the single done chunk', async (_, create) => {
    const { chunks } = await runStream(create(), [
      content('Hi'),
      finish,
      usageFrame,
      'data: [DONE]\n\n',
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
    expect(chunks.at(-1)).toMatchObject({
      usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
    });
  });

  it('OpenRouter: an error event that also carries a finish_reason is not a done', async () => {
    const { chunks } = await runStream(openrouter(), [
      content('Hi'),
      'data: {"error":{"code":502,"message":"Provider disconnected"},"choices":[{"index":0,"delta":{"content":""},"finish_reason":"error"}]}\n\n',
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'error']);
    expect(chunks.at(-1)).toMatchObject({
      error: { code: 'PROVIDER_ERROR', details: { code: 502 } },
    });
  });

  it('OpenRouter: comment lines between frames are skipped', async () => {
    const { chunks } = await runStream(openrouter(), [
      ': OPENROUTER PROCESSING\n\n',
      content('Hi'),
      finish,
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
  });
});
