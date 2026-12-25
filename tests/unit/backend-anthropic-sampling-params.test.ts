/**
 * Claude Opus 4.7+ (incl. 4.8) and Sonnet 5 return HTTP 400 if
 * temperature/top_p/top_k are set to a non-default value. The Anthropic
 * adapter must omit these params for those models and surface a warning
 * instead of forwarding them into a request that will be rejected.
 */

import { describe, it, expect, vi } from 'vitest';
import { AnthropicBackendAdapter, supportsSamplingParams } from '@johnhenry/aimatey-backend';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

function makeRequest(overrides: Partial<IRChatRequest> = {}): IRChatRequest {
  return {
    messages: [{ role: 'user', content: 'hello' }],
    parameters: { temperature: 0.7, topP: 0.9, topK: 40 },
    metadata: { requestId: 'req-1', timestamp: Date.now(), provenance: {} },
    ...overrides,
  };
}

describe('supportsSamplingParams', () => {
  it.each([
    ['claude-opus-4-7', false],
    ['claude-opus-4.7', false],
    ['claude-opus-4-8', false],
    ['claude-opus-4.8', false],
    ['claude-opus-4-9', false],
    ['claude-sonnet-5', false],
    ['claude-sonnet-5-20260630', false],
    ['claude-sonnet-5-6', false],
    ['claude-opus-5', false],
    ['claude-opus-5-5', false],
    ['claude-opus-5-6', false],
    ['claude-fable-5', false],
    ['claude-fable-5-2', false],
    ['claude-haiku-5-5', false],
    ['anthropic/claude-opus-5.6', false],
    ['claude-mythos-5-2', false],
    ['claude-mythos-preview', false],
    ['some-custom-model', true],
    ['claude-opus-4-20250514', true],
    ['claude-opus-4-6', true],
    ['claude-sonnet-4-6', true],
    ['claude-3-haiku-20240307', true],
    ['claude-opus-4-5-20251101', true],
    ['claude-opus-4.5', true],
    ['claude-sonnet-4-5-20250929', true],
    ['claude-haiku-4-5-20251001', true],
    ['claude-3-5-sonnet-20241022', true],
  ])('%s -> %s', (model, expected) => {
    expect(supportsSamplingParams(model)).toBe(expected);
  });
});

describe('Anthropic backend sampling param mapping', () => {
  const adapter = new AnthropicBackendAdapter({ apiKey: 'test-key' });

  it('omits temperature/top_p/top_k for Sonnet 5', () => {
    const req = adapter.fromIR(makeRequest({ parameters: { model: 'claude-sonnet-5', temperature: 0.7, topP: 0.9, topK: 40 } }));
    expect(req.temperature).toBeUndefined();
    expect(req.top_p).toBeUndefined();
    expect(req.top_k).toBeUndefined();
  });

  it('omits temperature/top_p/top_k for Opus 4.8', () => {
    const req = adapter.fromIR(makeRequest({ parameters: { model: 'claude-opus-4-8', temperature: 0.7, topP: 0.9, topK: 40 } }));
    expect(req.temperature).toBeUndefined();
    expect(req.top_p).toBeUndefined();
    expect(req.top_k).toBeUndefined();
  });

  it.each(['claude-opus-5-6', 'claude-fable-5-2', 'claude-haiku-5-5'])(
    'omits temperature/top_p/top_k for %s (#344)',
    (model) => {
      const req = adapter.fromIR(makeRequest({ parameters: { model, temperature: 0.7, topP: 0.9, topK: 40 } }));
      expect(req.temperature).toBeUndefined();
      expect(req.top_p).toBeUndefined();
      expect(req.top_k).toBeUndefined();
    }
  );

  it('still sends temperature/top_p/top_k together for models before 4.1', () => {
    const req = adapter.fromIR(
      makeRequest({ parameters: { model: 'claude-opus-4-20250514', temperature: 0.7, topP: 0.9, topK: 40 } })
    );
    expect(req).toMatchObject({ temperature: 0.7, top_p: 0.9, top_k: 40 });
  });

  it.each(['claude-opus-4-1', 'claude-opus-4-1-20250805', 'claude-opus-4-5-20251101', 'claude-haiku-4-5-20251001', 'claude-opus-4-6', 'claude-sonnet-4-6'])(
    'sends temperature without top_p when %s gets both (#349)',
    (model) => {
      const both = adapter.fromIR(makeRequest({ parameters: { model, temperature: 0.7, topP: 0.9, topK: 40 } }));
      expect(both).toMatchObject({ temperature: 0.7, top_k: 40 });
      expect(both.top_p).toBeUndefined();

      const only = adapter.fromIR(makeRequest({ parameters: { model, topP: 0.9 } }));
      expect(only.top_p).toBe(0.9);
      expect(only.temperature).toBeUndefined();
    }
  );

  it('uses the claude-haiku-4-5 default, which still supports sampling params, with no explicit model', () => {
    const req = adapter.fromIR(makeRequest({ parameters: { temperature: 0.7, topP: 0.9, topK: 40 } }));
    expect(req.model).toBe('claude-haiku-4-5-20251001');
    expect(req.temperature).toBe(0.7);
  });

  it('adds a parameter-unsupported warning when sampling params are dropped', () => {
    const response = adapter.toIR(
      {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'hi' }],
        model: 'claude-sonnet-5',
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      },
      makeRequest({ parameters: { model: 'claude-sonnet-5', temperature: 0.7 } }),
      10
    );

    expect(response.metadata.warnings).toEqual([
      expect.objectContaining({ category: 'parameter-unsupported' }),
    ]);
  });

  it('does not add a warning when no sampling params were requested', () => {
    const response = adapter.toIR(
      {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'hi' }],
        model: 'claude-sonnet-5',
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      },
      makeRequest({ parameters: { model: 'claude-sonnet-5' } }),
      10
    );

    expect(response.metadata.warnings).toBeUndefined();
  });

  it('does not add a warning for models that still support sampling params', () => {
    const response = adapter.toIR(
      {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'text', text: 'hi' }],
        model: 'claude-opus-4-5-20251101',
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      },
      makeRequest({ parameters: { model: 'claude-opus-4-5-20251101', temperature: 0.7 } }),
      10
    );

    expect(response.metadata.warnings).toBeUndefined();
  });

  it('warns in execute and executeStream when top_p is left out for temperature (#349)', async () => {
    const request = makeRequest({ parameters: { model: 'claude-sonnet-4-6', temperature: 0.7, topP: 0.9 } });
    const message = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'hi' }],
      model: 'claude-sonnet-4-6',
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    const warning = expect.objectContaining({
      category: 'parameter-unsupported',
      message: expect.stringContaining('top_p was omitted'),
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    try {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(message)));
      expect((await adapter.execute(request)).metadata.warnings).toEqual([warning]);
      fetchMock.mockResolvedValueOnce(
        new Response(`data: ${JSON.stringify({ type: 'message_start', message })}\n\ndata: {"type":"message_stop"}\n\n`)
      );
      const { value: first } = await adapter.executeStream(request)[Symbol.asyncIterator]().next();
      expect(first).toMatchObject({ type: 'start', metadata: { warnings: [warning] } });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it.each([
    ['claude-opus-5-6', 1],
    ['claude-opus-4-5-20251101', 0],
  ])('says in the start chunk of a stream when sampling params are dropped: %s', async (model, count) => {
    const start = {
      type: 'message_start',
      message: { id: 'msg_1', model, usage: { input_tokens: 1, output_tokens: 0 } },
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(`data: ${JSON.stringify(start)}\n\ndata: {"type":"message_stop"}\n\n`));
    try {
      const chunks = [];
      for await (const chunk of adapter.executeStream(makeRequest({ parameters: { model, temperature: 0.7 } })))
        chunks.push(chunk);
      expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)).temperature).toBe(count ? undefined : 0.7);
      const first = chunks[0]!;
      expect(first.type).toBe('start');
      if (first.type === 'start') {
        const warnings = (first.metadata.warnings ?? []).filter((w) => w.category === 'parameter-unsupported');
        expect(warnings).toHaveLength(count);
      }
    } finally {
      fetchMock.mockRestore();
    }
  });
});
