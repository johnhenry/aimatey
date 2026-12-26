/** A `data:` URL of a client is a file for every provider. */

import { expect, it } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { urlToSource } from '@johnhenry/aimatey-utils';

const url = 'data:image/png;base64,SkZJRg==';
const config = { apiKey: 'k' };
const openAI = () =>
  new OpenAIFrontendAdapter().toIR({
    model: 'm',
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }],
  });

it.each([
  [
    new AnthropicBackendAdapter(config),
    { type: 'base64', media_type: 'image/png', data: 'SkZJRg==' },
  ],
  [new GeminiBackendAdapter(config), { mimeType: 'image/png', data: 'SkZJRg==' }],
  [new AWSBedrockBackendAdapter({}), { bytes: 'SkZJRg==' }],
  [new OpenAIBackendAdapter(config), { url }],
])('an image of an OpenAI client reaches the provider %#', async (backend, expected) => {
  const body = JSON.stringify(backend.fromIR(await openAI()));
  expect(body).toContain(JSON.stringify(expected));
});

it('an image of an Anthropic client too', async () => {
  const { messages } = await new AnthropicFrontendAdapter().toIR({
    model: 'm',
    max_tokens: 9,
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url } }] }],
  });
  expect(messages[0]!.content).toEqual([{ type: 'image', source: urlToSource(url) }]);
});

it('urlToSource()', () => {
  const data = 'SkZJ'.repeat(5e6);
  expect(urlToSource(`DATA:Image/PNG;name=a.png;base64,${data}`)).toEqual({
    type: 'base64',
    mediaType: 'image/png',
    data,
  });
  // Not base64, or not a file
  for (const other of [
    'data:image/svg+xml,%3Csvg%3E',
    'https://a.test/?x=data:image/png;base64,a',
    'data:',
  ]) {
    expect(urlToSource(other)).toEqual({ type: 'url', url: other });
  }
});
