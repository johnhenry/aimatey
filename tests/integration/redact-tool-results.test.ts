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

describe('data in results', () => {
  const redactIn = async (content: unknown, config: ValidationConfig = {}, role = 'tool') => {
    const block = { type: 'tool_result', toolUseId: 'a', content };
    const request = { messages: [{ role, content: [block] }], metadata: {} };
    const context = { request: request as unknown as IRChatRequest };
    const middleware = createValidationMiddleware({ ...redact, logWarnings: false, ...config });
    await middleware(context as never, () => Promise.resolve({} as never));
    return (context.request.messages[0]!.content as Array<{ content: unknown }>)[0]!.content;
  };
  const data = [
    '{"created":1766700000,"ms":1766700000123,"id":1234567890123456789,"x":0.1234567891}',
    '{ "5551234567" : [ 5551234567, 1.0, 1e3 ],\n  "a@example.com": "C:\\new" }',
    '{"text":"{\\"created\\":1766700000}"}',
    '1766700000',
    '{"id":1234567890123456,"a@example.com":1}\n{"id":1234567890123457}\n',
    'event: x\ndata: {"id":1234567890123456}\r\ndata:[1234567890123456]\n\ndata: [DONE]',
    'Here:\n```json\n{\n  "id": 1234567890123456,\n  "bob@a.com": 1\n}\n```\n```\nend',
    '{"stdout":"{\\"id\\":1234567890123456}\\n{\\"id\\":1234567890123457}"}',
    '5551234567',
    'created 1766700000, took 0.1234567891 or 123.4567890, id 5551234567, 0.1234567890123456',
    '104857 2048\n1024 4096\n100\n200\n3000',
    '550e8400-e29b-41d4-a716-446655440000 12-345-678-9012',
  ];

  it.each(data)('%s stays as it is, also with block', async (text) => {
    expect(await redactIn(text)).toBe(text);
    expect(await redactIn(text, { piiAction: 'block' })).toBe(text);
    expect(await redactIn([{ type: 'text', text }])).toEqual([{ type: 'text', text }]);
  });

  it.each([
    [
      '{"id":12345678901234567890, "m":"a\\nbob@a.com"}',
      '{"id":12345678901234567890, "m":"a\\n[REDACTED_EMAIL]"}',
    ],
    ['["say \\"bob@a.com\\"", "x\\\\"]', '["say \\"[REDACTED_EMAIL]\\"", "x\\\\"]'],
    ['{"card":"4111111111111111","t":1}', '{"card":"[REDACTED_CREDITCARD]","t":1}'],
    [
      '{"text":"{\\"n\\":1766700000,\\"m\\":\\"bob@a.com\\"}"}',
      '{"text":"{\\"n\\":1766700000,\\"m\\":\\"[REDACTED_EMAIL]\\"}"}',
    ],
    ['{"cut":"a\\nbob@a.com', '{"cut":"a\\n[REDACTED_EMAIL]'],
    ['{"cut":"Bob \\u003cbob@a.com\\u003e', '{"cut":"Bob \\u003c[REDACTED_EMAIL]\\u003e'],
    ['{"cut":"bob\\u0040a.com', '{"cut":"[REDACTED_EMAIL]'],
    [
      'To bob@a.com:\n{"id":1234567890123456,"m":"Bob \\u003cbob@a.com\\u003e"}\ndata: {"m":"bob\\u0040a.com"}\nbob@a.com',
      'To [REDACTED_EMAIL]:\n{"id":1234567890123456,"m":"Bob <[REDACTED_EMAIL]>"}\ndata: {"m":"[REDACTED_EMAIL]"}\n[REDACTED_EMAIL]',
    ],
    [
      '```json\n{\n  "id": 1234567890123456,\n  "m": "bob@a.com"\n}\n```',
      '```json\n{\n  "id": 1234567890123456,\n  "m": "[REDACTED_EMAIL]"\n}\n```',
    ],
  ])('%s', async (text, expected) => {
    expect(await redactIn(text)).toBe(expected);
    await expect(redactIn(text, { piiAction: 'block' })).rejects.toThrow('PII detected');
  });

  it.each([
    '555-123-4567',
    '(555) 123-4567',
    '555.123.4567',
    '+15551234567',
    '+1 555 123 4567',
    '1-555-123-4567',
  ])('the phone number %s is one', async (phone) => {
    expect(await redactIn(`Call ${phone}.`)).toBe('Call [REDACTED_PHONE].');
    expect(await redactIn(JSON.stringify({ phone }))).toBe('{"phone":"[REDACTED_PHONE]"}');
  });

  it('patterns and detectors of the caller are used as they are', async () => {
    const text = '{"a":"id 77","b":77}';
    const expected = '{"a":"id [REDACTED_ID]","b":77}';
    expect(await redactIn(text, { piiPatterns: { id: /77/g } })).toBe(expected);
    const seen: string[] = [];
    const piiDetector = (all: string) => {
      seen.push(all);
      return { detected: true, types: ['id'], matches: [{ type: 'id', value: '77' }] };
    };
    expect(await redactIn(text, { piiDetector })).toBe(expected);
    expect(seen).toEqual(['id 77']);
  });

  it('passes blocks without the text they should have', async () => {
    const parts = [{ type: 'text' }, { type: 'text', text: null }];
    expect(await redactIn(parts)).toEqual(parts);
  });

  it('works without sanitizing (#514)', async () => {
    expect(await redactIn('bob@a.com\0', { sanitizeMessages: false })).toBe('[REDACTED_EMAIL]\0');
    const request = { messages: [{ role: 'user', content: 'bob@a.com' }], metadata: {} };
    const context = { request: request as unknown as IRChatRequest };
    const next = () => Promise.resolve({} as never);
    await createSecurityMiddleware({ sanitizeContent: false })(context as never, next);
    expect(context.request.messages[0]!.content).toBe('[REDACTED_EMAIL]');
  });

  it('is quick with large results', async () => {
    const rows = Array.from({ length: 20_000 }, (_, id) => ({ id, name: `n${id}`, v: 0.5 }));
    const start = performance.now();
    for (const text of [
      JSON.stringify(rows),
      '1'.repeat(2e6),
      '1.1'.repeat(5e5),
      'QUJD'.repeat(1e6),
      '```\n{\n'.repeat(5e4),
      '[a\n'.repeat(1e5),
      `"${'\\"'.repeat(1e6)}"`,
    ]) {
      expect(await redactIn(text)).toBe(text);
    }
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 30_000);
});

it('an answer that only has thinking is not empty', async () => {
  const thinking = [{ type: 'thinking', thinking: 'Hm', signature: 'A' }];
  const request = await new AnthropicFrontendAdapter().toIR({
    model: 'm',
    max_tokens: 9,
    messages: [
      { role: 'user', content: 'Look' },
      { role: 'assistant', content: thinking as never },
      { role: 'user', content: 'Go on' },
    ],
  });
  let reached = false;
  await createValidationMiddleware()({ request } as never, () => {
    reached = true;
    return Promise.resolve({} as never);
  });
  expect(reached).toBe(true);
});
