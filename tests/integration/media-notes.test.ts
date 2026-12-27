/**
 * What a backend does with content that its provider does not take (#501): the model gets a
 * note, the client a warning, and no file is written into a prompt.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, IRChatRequest, MessageContent } from '@johnhenry/aimatey-types';
import { contentToNote, stringifyWithoutFiles } from '@johnhenry/aimatey-utils';

/** A file of base64, long enough to be known as one. */
const data = 'SkZJRg'.repeat(50);
const base64 = (mediaType: string) => ({ type: 'base64' as const, mediaType, data });
const files: MessageContent[] = [
  { type: 'image', source: base64('image/png') },
  { type: 'audio', source: base64('audio/mp3') },
  { type: 'document', source: base64('application/pdf'), filename: 'a.pdf' },
  { type: 'video', source: base64('video/mp4') },
];
const url = 'https://example.test/file';
const linked = files.map(({ type }) => ({ type, source: { type: 'url', url } }) as MessageContent);
const request = (content: MessageContent[]): IRChatRequest => ({
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Look' }, ...content] }],
  metadata: { requestId: 'r', timestamp: 0 },
});

const config = {
  apiKey: 'k',
  accessKeyId: 'k',
  secretAccessKey: 's',
  region: 'us-east-1',
  accountId: 'a',
  resourceName: 'r',
  deploymentId: 'd',
  baseURL: 'https://api.example.test',
};
const adapters = Object.entries(backends)
  .filter(([name]) => name.endsWith('BackendAdapter'))
  .map(([name, Adapter]) => {
    const Class = Adapter as unknown as new (c: object) => BackendAdapter;
    return [name, new Class(config)] as const;
  })
  // Those for decisions only do not chat
  .filter(([, adapter]) => 'fromIR' in adapter);

/** Every text in a body. */
const textsOf = (value: unknown): string[] =>
  Object.entries((value ?? {}) as object).flatMap(([key, part]) =>
    typeof part === 'string'
      ? ['text', 'content', 'prompt'].includes(key)
        ? [part]
        : []
      : textsOf(part)
  );

afterEach(() => void vi.restoreAllMocks());

describe.each(adapters)('%s', (_, adapter) => {
  it('writes no file into a text', () => {
    const texts = textsOf(adapter.fromIR(request(files))).join('\n');
    expect(texts).toContain('Look');
    expect(texts).not.toContain(data);
    expect(texts).not.toContain('"type"');
  });

  it('has a note and a warning for what it does not send', async () => {
    const start = JSON.stringify({
      type: 'message_start',
      message: { id: 'm', model: 'm', usage: { input_tokens: 1 } },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(new Response(`data: ${start}\n\n`))
    );
    for (const block of [...files, ...linked]) {
      const body = JSON.stringify(adapter.fromIR(request([block])));
      const noted = body.includes(JSON.stringify(contentToNote(block)).slice(1, -1));
      // Either the file is in the body, or a note
      const sent = files.includes(block) ? body.includes(data) : body.includes(`"${url}"`);
      expect(noted).toBe(!sent);

      const first = (await adapter.executeStream(request([block])).next()).value;
      expect(first).toMatchObject({ type: 'start' });
      const { warnings = [] } = (first as { metadata: IRChatRequest['metadata'] }).metadata;
      expect(warnings.map(({ category }) => category)).toEqual(
        noted ? ['content-type-unsupported'] : []
      );
    }
  });
});

it.each([
  ['audio/mpeg', 'mp3', 'audio/mpeg'],
  ['audio/mp3', 'mp3', 'audio/mp3'],
  ['audio/wav', 'wav', 'audio/wav'],
  ['audio/x-wav', 'wav', 'audio/wav'],
  ['Audio/Wave; rate=8000', 'wav', 'audio/wav'],
  ['audio/ogg', undefined, 'audio/ogg'],
])('audio of the type %s has the name of the provider', async (mediaType, openai, gemini) => {
  const audio: MessageContent = { type: 'audio', source: base64(mediaType) };
  const asOpenAI = new backends.OpenAIBackendAdapter({
    ...config,
    baseURL: 'https://api.openai.com/v1',
  });
  const { content } = asOpenAI.fromIR(request([audio])).messages[0]!;
  // OpenAI itself takes only two formats
  expect((content as unknown[])[1]).toEqual(
    openai
      ? { type: 'input_audio', input_audio: { data, format: openai } }
      : { type: 'text', text: `[Audio: attachment (${mediaType})]` }
  );
  vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
    Promise.resolve(Response.json({ choices: [{ message: { content: 'Hi' } }] }))
  );
  const { metadata } = await asOpenAI.execute(request([audio]));
  expect((metadata.warnings ?? []).map(({ category }) => category)).toEqual(
    openai ? [] : ['content-type-unsupported']
  );

  const asGemini = new backends.GeminiBackendAdapter(config).fromIR(request([audio]));
  expect(asGemini.contents[0]!.parts[1]).toEqual({ inlineData: { mimeType: gemini, data } });

  if (openai) {
    const answer = await new OpenAIFrontendAdapter().fromIR({
      message: { role: 'assistant', content: [audio] },
      finishReason: 'stop',
      metadata: { requestId: 'r', timestamp: 0 },
    });
    expect(answer.choices[0]!.message.content).toEqual([
      { type: 'input_audio', input_audio: { data, format: openai } },
    ]);
  }
});

it.each([
  ['audio/ogg; codecs=opus', 'ogg'],
  ['audio/x-flac', 'flac'],
  ['audio/mp4', 'm4a'],
  ['audio/mpeg', 'mp3'],
])('another server gets audio of the type %s', async (mediaType, format) => {
  const audio: MessageContent = { type: 'audio', source: base64(mediaType) };
  const backend = new backends.OpenAIBackendAdapter({ ...config, baseURL: 'http://localhost/v1' });
  vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
    Promise.resolve(Response.json({ choices: [{ message: { content: 'Hi' } }] }))
  );
  const { content } = backend.fromIR(request([audio])).messages[0]!;
  expect((content as unknown[])[1]).toEqual({
    type: 'input_audio',
    input_audio: { data, format },
  });
  expect((await backend.execute(request([audio]))).metadata.warnings ?? []).toEqual([]);
});

it('knows all backends', () => {
  expect(adapters.length).toBeGreaterThan(25);
});

it('notes have the name or the address, and never the file', () => {
  const url = 'https://example.test/a.pdf';
  expect(contentToNote({ type: 'document', source: { type: 'url', url } })).toBe(
    `[Document: ${url}]`
  );
  expect(contentToNote({ type: 'document', source: { type: 'url', url }, filename: 'A' })).toBe(
    `[Document: A (${url})]`
  );
  expect(contentToNote(files[2]!)).toBe('[Document: a.pdf (application/pdf)]');
  const inline = { type: 'url' as const, url: `data:image/png;base64,${data}` };
  expect(contentToNote({ type: 'image', source: inline })).toBe('[Image: attachment]');
  expect(contentToNote({ type: 'audio', source: base64('audio/mp3'), transcript: 'Hi' })).toBe(
    '[Audio transcript: Hi]'
  );
});

it('an unknown block of a client keeps its text, without files', async () => {
  const long = 'A sentence of a web page. '.repeat(20);
  const block = { type: 'web_page', title: 'T', content: long, encrypted_content: data };
  const ir = await new AnthropicFrontendAdapter().toIR({
    model: 'm',
    max_tokens: 9,
    messages: [{ role: 'user', content: [block as never] }],
  });
  const { text } = (ir.messages[0]!.content as Array<{ text: string }>)[0]!;
  expect(JSON.parse(text)).toEqual({ ...block, encrypted_content: `[${data.length} characters]` });
  // A repetition in a regular expression overflows the stack here
  for (const file of ['SkZJ'.repeat(5e6), `data:;base64,${'a'.repeat(2e7)}`]) {
    expect(stringifyWithoutFiles({ file })).toBe(`{"file":"[${file.length} characters]"}`);
  }
  expect(stringifyWithoutFiles({ data: 'c2hvcnQ=' })).toBe('{"data":"c2hvcnQ="}');
});
