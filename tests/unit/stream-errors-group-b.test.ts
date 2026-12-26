/**
 * In-stream failures on the adapters with an OpenAI-style body and no streamed
 * tool calls (#197 group B).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AnyscaleBackendAdapter,
  AzureOpenAIBackendAdapter,
  GitHubModelsBackendAdapter,
  PerplexityBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { describeStreamFailures, openAIFrames, runStream } from './stream-failure-suite.js';

const { content, finish } = openAIFrames;
const azure = () =>
  new AzureOpenAIBackendAdapter({ apiKey: 'k', resourceName: 'r', deploymentId: 'd' });
const perplexity = () => new PerplexityBackendAdapter({ apiKey: 'k' });

describeStreamFailures('Anyscale', () => new AnyscaleBackendAdapter({ apiKey: 'k' }));
describeStreamFailures('Azure OpenAI', azure);
describeStreamFailures('GitHub Models', () => new GitHubModelsBackendAdapter({ apiKey: 'k' }));
describeStreamFailures('Perplexity', perplexity);

describe('what these adapters add to the stream is kept (#197)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Azure OpenAI: a first frame with only prompt filter results is not a failure', async () => {
    const { chunks } = await runStream(azure(), [
      'data: {"choices":[],"prompt_filter_results":[{"prompt_index":0}]}\n\n',
      content('Hi'),
      finish,
    ]);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'content', 'done']);
  });

  it('Azure OpenAI: content filter results stay on the done chunk', async () => {
    const results = { hate: { filtered: true, severity: 'high' } };
    const { chunks } = await runStream(azure(), [
      content('Hi'),
      `data: ${JSON.stringify({
        choices: [
          { index: 0, delta: {}, finish_reason: 'content_filter', content_filter_results: results },
        ],
      })}\n\n`,
    ]);
    expect(chunks.at(-1)).toMatchObject({
      type: 'done',
      finishReason: 'content_filter',
      azure_content_filter: results,
    });
  });

  it('Perplexity: citations stay on the done chunk', async () => {
    const { chunks } = await runStream(perplexity(), [
      'data: {"choices":[{"index":0,"delta":{"content":"Hi"}}],"citations":["https://example.com"]}\n\n',
      finish,
    ]);
    expect(chunks.at(-1)).toMatchObject({ type: 'done', citations: ['https://example.com'] });
  });
});
