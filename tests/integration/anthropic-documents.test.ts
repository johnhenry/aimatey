/**
 * Documents of the Anthropic API (#496): every kind of source, and what is around it.
 */

import { describe, expect, it } from 'vitest';
import {
  AnthropicBackendAdapter,
  GeminiBackendAdapter,
  MistralBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

const data = 'SkZJRg'.repeat(50);
const extras = { title: 'Report', context: 'From 2026', citations: { enabled: true } };
const blocks = {
  base64: {
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data },
    ...extras,
  },
  url: { type: 'document', source: { type: 'url', url: 'https://example.test/a.pdf' }, ...extras },
  text: {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: 'The sky is blue.' },
    ...extras,
  },
  content: {
    type: 'document',
    source: { type: 'content', content: [{ type: 'text', text: 'The sky is blue.' }] },
    ...extras,
  },
  file: { type: 'document', source: { type: 'file', file_id: 'file_1' }, ...extras },
  image: { type: 'image', source: { type: 'file', file_id: 'file_2' } },
  search: {
    type: 'search_result',
    source: 'https://example.test',
    title: 'Report',
    content: [{ type: 'text', text: 'The sky is blue.' }],
    citations: { enabled: true },
  },
};
/** The turn after a call of `look`. */
const toIR = (content: unknown[]): Promise<IRChatRequest> =>
  new AnthropicFrontendAdapter().toIR({
    model: 'claude-opus-4-5',
    max_tokens: 9,
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'look', input: {} }] },
      { role: 'user', content: content as never },
    ],
  });
const inResult = (block: unknown) => ({ type: 'tool_result', tool_use_id: 't', content: [block] });
const anthropic = new AnthropicBackendAdapter({ apiKey: 'k' });

it.each(Object.entries(blocks))('%s goes through unchanged, in a result too', async (_, block) => {
  const { messages } = anthropic.fromIR(await toIR([inResult(block), block]));
  expect(JSON.parse(JSON.stringify(messages[1]!.content))).toEqual([inResult(block), block]);
});

describe('another provider', () => {
  it.each(['text', 'content', 'search'] as const)('reads the text of %s', async (kind) => {
    const body = JSON.stringify(
      new OpenAIBackendAdapter({ apiKey: 'k' }).fromIR(await toIR([blocks[kind]]))
    );
    expect(body).toContain('Report');
    expect(body).toContain('The sky is blue.');
    expect(body).not.toContain('citations');
  });

  it('gets a note for a file by id', async () => {
    const body = JSON.stringify(
      new OpenAIBackendAdapter({ apiKey: 'k' }).fromIR(await toIR([blocks.file]))
    );
    expect(body).toContain('[Document: Report]\\nFrom 2026');
    expect(body).not.toContain('file_1');
  });

  it.each([OpenAIBackendAdapter, GeminiBackendAdapter, MistralBackendAdapter])(
    'gets a note and a warning for media in a result (%o)',
    async (Backend) => {
      const adapter = new Backend({ apiKey: 'k' });
      const request = await toIR([inResult(blocks.url), inResult(blocks.base64)]);
      const body = JSON.stringify(adapter.fromIR(request));
      expect(body).toContain('https://example.test/a.pdf');
      expect(body).toContain('[Document: Report (application/pdf)]');
      expect(body).not.toContain(data);

      const saved = globalThis.fetch;
      globalThis.fetch = () => Promise.resolve(new Response('data: {}\n\n'));
      try {
        const first = (await adapter.executeStream(request).next()).value;
        expect(first).toMatchObject({
          type: 'start',
          metadata: { warnings: [{ category: 'content-type-unsupported' }] },
        });
      } finally {
        globalThis.fetch = saved;
      }
    }
  );
});

it('a text that was changed since, for example redacted, is not undone', async () => {
  const request = await toIR([blocks.text]);
  const redacted = JSON.parse(
    JSON.stringify(request).replace('The sky is blue.', '[redacted]')
  ) as IRChatRequest;
  const body = JSON.stringify(anthropic.fromIR(redacted));
  expect(body).toContain('[redacted]');
  expect(body).not.toContain('The sky is blue.');
});
