/** Images for models of Ollama that have vision (#505). https://docs.ollama.com/capabilities/vision */

import { afterEach, expect, it, vi } from 'vitest';
import { OllamaBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { OllamaFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type { IRMessage, MessageContent } from '@johnhenry/aimatey-types';

const image = (mediaType: string, data = 'iVBORw0KGgo='): MessageContent => ({
  type: 'image',
  source: { type: 'base64', mediaType, data },
});
const messagesFor = (...messages: IRMessage[]) =>
  new OllamaBackendAdapter({}).fromIR({
    messages,
    metadata: { requestId: 'r', timestamp: 0 },
  }).messages;
const user = (...content: MessageContent[]): IRMessage => ({ role: 'user', content });

afterEach(() => void vi.restoreAllMocks());

it('go in `images`, and what Ollama does not read is a note', () => {
  expect(
    messagesFor(
      user(
        { type: 'text', text: 'Compare' },
        image('image/png', 'cG5n'),
        image('Image/JPEG; q=1', 'anBn'),
        image('image/webp', 'd2VicA=='),
        image('image/gif', 'Z2lm'),
        { type: 'image', source: { type: 'url', url: 'https://example.test/a.png' } }
      )
    )
  ).toEqual([
    {
      role: 'user',
      content: 'Compare[Image: attachment (image/gif)][Image: https://example.test/a.png]',
      images: ['cG5n', 'anBn', 'd2VicA=='],
    },
  ]);
  expect(messagesFor(user(image('image/png', 'cG5n')))).toEqual([
    { role: 'user', content: '', images: ['cG5n'] },
  ]);
  expect(messagesFor(user({ type: 'text', text: 'Hi' }))[0]).not.toHaveProperty('images');
});

it('stay a note in the result of a tool', () => {
  const content = [image('image/png') as never];
  expect(
    messagesFor({ role: 'tool', content: [{ type: 'tool_result', toolUseId: 'a', content }] })
  ).toEqual([{ role: 'tool', content: '[Image: attachment (image/png)]' }]);
});

const reply = () =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () =>
      Response.json({ model: 'm', message: { role: 'assistant', content: 'A cat' }, done: true })
    );
const sent = (fetch: ReturnType<typeof reply>) =>
  JSON.parse(
    fetch.mock.calls.find(([url]) => String(url).endsWith('/api/chat'))![1]!.body as string
  );

it('come from an OpenAI client', async () => {
  const fetch = reply();
  await new Bridge(new OpenAIFrontendAdapter(), new OllamaBackendAdapter({})).chat({
    model: 'm',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        ],
      },
    ],
  });
  expect(sent(fetch).messages).toEqual([
    { role: 'user', content: 'Look', images: ['iVBORw0KGgo='] },
  ]);
});

it('come from an Ollama client as they were', async () => {
  const fetch = reply();
  const messages = [{ role: 'user' as const, content: 'Look', images: ['iVBORw0KGgo='] }];
  const bridge = new Bridge(new OllamaFrontendAdapter(), new OllamaBackendAdapter({}));
  await bridge.chat({ model: 'm', messages });
  expect(sent(fetch).messages).toEqual(messages);
});
