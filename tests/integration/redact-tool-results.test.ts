/**
 * With `piiAction: 'redact'` no text that the model reads has PII, wherever it is (#496).
 */

import { describe, expect, it } from 'vitest';
import { AnthropicBackendAdapter, OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  createSecurityMiddleware,
  createValidationMiddleware,
  detectPII,
  type ValidationConfig,
} from '@johnhenry/aimatey-middleware';
import type { IRChatRequest, Middleware } from '@johnhenry/aimatey-types';

const mail = 'jane@example.com';
const citations = { enabled: true };
const document = (source: object) => ({
  type: 'document',
  source,
  title: `Of ${mail}`,
  context: `From ${mail}`,
  citations,
});
const text = { type: 'text', text: `Ask ${mail}\r\nor John` };
const parts = [
  text,
  document({ type: 'base64', media_type: 'application/pdf', data: 'SkZJRg==' }),
  document({ type: 'url', url: 'https://example.test/a.pdf' }),
  document({ type: 'text', media_type: 'text/plain', data: text.text }),
  document({ type: 'content', content: [text] }),
  document({ type: 'file', file_id: 'file_1' }),
  {
    type: 'search_result',
    source: `https://a.test/${mail}`,
    title: mail,
    content: [text],
    citations,
  },
];
const toolUse = (id: string) => ({ type: 'tool_use', id, name: 'look', input: {} });
const result = (tool_use_id: string, content: unknown) => ({
  type: 'tool_result',
  tool_use_id,
  content,
});
const toIR = () =>
  new AnthropicFrontendAdapter().toIR({
    model: 'claude-opus-4-5',
    max_tokens: 9,
    messages: [
      { role: 'user', content: 'Look' },
      { role: 'assistant', content: [toolUse('a'), toolUse('b')] as never },
      { role: 'user', content: [result('a', text.text), result('b', parts), ...parts] as never },
    ],
  });

async function run(middleware: Middleware): Promise<IRChatRequest> {
  const context = { request: await toIR(), metadata: {}, state: {} };
  await middleware(context as never, () => Promise.resolve({} as never));
  return context.request;
}
const redact: ValidationConfig = {
  detectPII: true,
  piiAction: 'redact',
  blockEmptyMessages: false,
};

describe.each([
  ['validation', () => createValidationMiddleware(redact)],
  [
    'a detector',
    () =>
      createValidationMiddleware({ ...redact, piiDetector: (t) => Promise.resolve(detectPII(t)) }),
  ],
  ['security', () => createSecurityMiddleware()],
])('%s', (_, create) => {
  it('redacts everything, and keeps the kinds of blocks', async () => {
    const request = await run(create());
    const anthropic = new AnthropicBackendAdapter({ apiKey: 'k' }).fromIR(request);
    expect(JSON.stringify(anthropic)).not.toContain(mail);
    expect(JSON.stringify(anthropic)).toContain('REDACTED_EMAIL');
    expect(JSON.stringify(new OpenAIBackendAdapter({ apiKey: 'k' }).fromIR(request))).not.toContain(
      mail
    );

    // Documents are still documents, with their citations
    const content = anthropic.messages[2]!.content as Array<{ type: string; content?: unknown }>;
    const kinds = parts.map(({ type }) => type);
    expect(content.slice(2).map(({ type }) => type)).toEqual(kinds);
    const inResult = content[1]!.content as object[];
    expect(inResult).toMatchObject(
      parts.map(({ type }) => ({ type, ...(type !== 'text' && { citations }) }))
    );
  });
});

it('security says that it redacted', async () => {
  const { metadata } = await run(createSecurityMiddleware());
  expect(metadata.warnings).toMatchObject([{ category: 'content-redacted' }]);
});

it('sanitizing alone does not touch results, and keeps documents', async () => {
  const request = await run(createValidationMiddleware({ blockEmptyMessages: false }));
  const { messages } = new AnthropicBackendAdapter({ apiKey: 'k' }).fromIR(request);
  const [first, , , , , asText] = messages[2]!.content as Array<Record<string, unknown>>;
  expect(first).toMatchObject({ content: text.text });
  expect(asText).toMatchObject({ source: { data: `Ask ${mail}\nor John` }, citations });
});

it('block refuses PII in the result of a tool', async () => {
  await expect(run(createValidationMiddleware({ ...redact, piiAction: 'block' }))).rejects.toThrow(
    'PII detected in message 2'
  );
});
