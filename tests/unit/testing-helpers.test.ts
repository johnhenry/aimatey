/** The assert helpers of `@johnhenry/aimatey-testing`, and that the package needs no Vitest (#539). */

import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertReasonableUsage,
  assertResponseHasText,
  assertResponseHasToolUse,
  assertValidChatRequest,
  assertValidChatResponse,
  assertValidStreamSequence,
  buildChatRequest,
} from '@johnhenry/aimatey-testing';
import type { IRChatResponse, IRStreamChunk, MessageContent } from '@johnhenry/aimatey-types';

const root = resolve(import.meta.dirname, '../..');
const dist = join(root, 'packages/aimatey-testing/dist');

const text: MessageContent = { type: 'text', text: 'Hi' };
const call: MessageContent = { type: 'tool_use', id: 't', name: 'add', input: {} };
const usage = { promptTokens: 1, completionTokens: 2, totalTokens: 3 };
const response = (fields: Partial<IRChatResponse> = {}): IRChatResponse => ({
  message: { role: 'assistant', content: [text] },
  finishReason: 'stop',
  usage,
  metadata: { requestId: 'r', timestamp: 1 },
  ...fields,
});
const saying = (...content: MessageContent[]) => ({ role: 'assistant' as const, content });

describe('the package', () => {
  it('has no Vitest in what is built', () => {
    const files = ['esm', 'cjs', 'types'].flatMap((format) =>
      readdirSync(join(dist, format), { recursive: true, encoding: 'utf-8' })
        .filter((file) => /\.(js|d\.ts)$/.test(file))
        .map((file) => join(dist, format, file))
    );
    expect(files.length).toBeGreaterThan(10);
    const using = files.filter((file) =>
      /(?:from|import|require)\s*\(?\s*['"]vitest/.test(readFileSync(file, 'utf-8'))
    );
    expect(using).toEqual([]);
  });

  it.each([
    ['import', 'module', "const m = await import('@johnhenry/aimatey-testing');"],
    ['require', 'commonjs', "const m = require('@johnhenry/aimatey-testing');"],
  ])('loads with %s in plain Node', (_, type, load) => {
    const script = `${load} console.log(typeof m.calibrationReport, typeof m.assertValidMessage)`;
    const { stdout, stderr } = spawnSync(process.execPath, [`--input-type=${type}`, '-e', script], {
      cwd: root,
      encoding: 'utf-8',
    });
    expect(stderr).toBe('');
    expect(stdout.trim()).toBe('function function');
  });
});

describe('the assert helpers', () => {
  it('accept what is valid', () => {
    assertValidChatRequest(buildChatRequest('Hi', { systemMessage: 'Be brief.' }));
    assertValidChatResponse(response());
    assertResponseHasText(response());
    assertReasonableUsage(response());
    const calling = response({ message: saying(text, call), finishReason: 'tool_calls' });
    assertValidChatResponse(calling);
    assertResponseHasToolUse(calling);
  });

  it.each<[string, () => void, RegExp]>([
    [
      'an empty answer',
      () => assertValidChatResponse(response({ message: saying() })),
      /not a list with blocks/,
    ],
    ['no usage', () => assertValidChatResponse(response({ usage: undefined })), /has no `usage`/],
    [
      'a finish reason of an error',
      () => assertValidChatResponse(response({ finishReason: 'error' })),
      /finish reason is 'error'/,
    ],
    [
      'no messages',
      () => assertValidChatRequest({ ...buildChatRequest('Hi'), messages: [] }),
      /has no messages/,
    ],
    [
      'a block without its text',
      () =>
        assertValidChatRequest({
          ...buildChatRequest('Hi'),
          messages: [{ role: 'user', content: [{ type: 'text' } as MessageContent] }],
        }),
      /`text` block has no `text`/,
    ],
    ['no text', () => assertResponseHasText(response({ message: saying(call) })), /has no text/],
    ['no call', () => assertResponseHasToolUse(response()), /no call of a tool/],
    [
      'a wrong total',
      () => assertReasonableUsage(response({ usage: { ...usage, totalTokens: 9 } })),
      /`usage.totalTokens` is 9, not 1 \+ 2/,
    ],
  ])('refuse %s', (_, assertion, message) => {
    expect(assertion).toThrow(message);
  });

  it.each([null, undefined, '', '1', false, [], NaN, -1])('refuse %j as a token count', (count) => {
    for (const field of Object.keys(usage)) {
      const wrong = response({ usage: { ...usage, [field]: count } });
      expect(() => assertValidChatResponse(wrong)).toThrow(`\`usage.${field}\` is`);
      expect(() => assertReasonableUsage(wrong)).toThrow(/usage/);
    }
  });

  it.each([{}, { text: null }, { text: '' }])('refuse a text block with %j as text', (fields) => {
    const block = { type: 'text', ...fields } as MessageContent;
    expect(() => assertResponseHasText(response({ message: saying(block) }))).toThrow(
      'The response has no text'
    );
  });

  it('check a stream', async () => {
    async function* stream(...chunks: object[]) {
      yield* chunks as IRStreamChunk[];
    }
    const start = { type: 'start', sequence: 0 };
    const done = { type: 'done', sequence: 1 };
    await expect(assertValidStreamSequence(stream(start, done))).resolves.toHaveLength(2);
    await expect(assertValidStreamSequence(stream(start))).rejects.toThrow(/last chunk is 'start'/);
    await expect(assertValidStreamSequence(stream())).rejects.toThrow(/no chunks/);
  });
});
