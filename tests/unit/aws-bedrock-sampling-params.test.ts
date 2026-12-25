/**
 * Claude on Bedrock has the sampling limits of Anthropic's own API: 4.7 and
 * later take no sampling params, 4.5 and 4.6 not temperature with top_p (#349).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { AWSBedrockBackendAdapter } from '@johnhenry/aimatey-backend';
import type { IRChatRequest, IRWarning } from '@johnhenry/aimatey-types';

const adapter = new AWSBedrockBackendAdapter({});
const request = (parameters: IRChatRequest['parameters']): IRChatRequest => ({
  messages: [{ role: 'user', content: 'hi' }],
  parameters,
  metadata: { requestId: 'req-1', timestamp: 0, provenance: {} },
});
const config = (model: string) => {
  const { temperature, topP } = adapter.fromIR(
    request({ model, temperature: 0.7, topP: 0.9 })
  ).inferenceConfig!;
  return { temperature, topP };
};

describe('AWS Bedrock sampling params for Claude (#349)', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    'anthropic.claude-opus-5-5',
    'global.anthropic.claude-sonnet-5-5',
    'us.anthropic.claude-opus-4-7',
    'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-4-8',
  ])('sends neither temperature nor topP to %s', (model) => {
    expect(config(model)).toEqual({ temperature: undefined, topP: undefined });
  });

  it.each([
    'us.anthropic.claude-opus-4-1-20250805-v1:0',
    'global.anthropic.claude-haiku-4-5-20251001-v1:0',
    'anthropic.claude-sonnet-4-5-20250929-v1:0',
    'us.anthropic.claude-opus-4-6-v1',
  ])('sends temperature without topP to %s', (model) => {
    expect(config(model)).toEqual({ temperature: 0.7, topP: undefined });
  });

  it.each([
    'anthropic.claude-3-haiku-20240307-v1:0',
    'anthropic.claude-sonnet-4-20250514-v1:0',
    'anthropic.claude-opus-4-20250514-v1:0',
    'meta.llama3-1-8b-instruct-v1:0',
    'amazon.nova-pro-v1:0',
  ])('sends both to %s', (model) => {
    expect(config(model)).toEqual({ temperature: 0.7, topP: 0.9 });
  });

  it('applies the limits to the default model', () => {
    const { inferenceConfig } = adapter.fromIR(request({ temperature: 0.7, topP: 0.9 }));
    expect(inferenceConfig).toMatchObject({ temperature: 0.7, topP: undefined });
  });

  it.each([
    ['global.anthropic.claude-opus-5-5', 1],
    ['meta.llama3-1-8b-instruct-v1:0', 0],
  ])('execute and executeStream report what was left out: %s', async (model, count) => {
    const dropped = (warnings?: readonly IRWarning[]) =>
      (warnings ?? []).filter((w) => w.category === 'parameter-unsupported');
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const input = request({ model, temperature: 0.7 });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output: { message: { role: 'assistant', content: [{ text: 'hi' }] } },
          stopReason: 'end_turn',
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        })
      )
    );
    expect(dropped((await adapter.execute(input)).metadata.warnings)).toHaveLength(count);

    fetchMock.mockResolvedValueOnce(new Response('{"messageStop":{"stopReason":"end_turn"}}\n'));
    const chunks = [];
    for await (const chunk of adapter.executeStream(input)) chunks.push(chunk);
    expect(chunks.map((c) => c.type)).toEqual(['start', 'done']);
    const [first] = chunks;
    if (first?.type === 'start') expect(dropped(first.metadata.warnings)).toHaveLength(count);

    for (const [, init] of fetchMock.mock.calls)
      expect(JSON.parse(String(init!.body)).inferenceConfig.temperature).toBe(
        count ? undefined : 0.7
      );
  });
});
