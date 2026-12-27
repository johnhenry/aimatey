/** A `data:` URL of a client is a file for every provider. */

import { expect, it, vi } from 'vitest';
import {
  AnthropicBackendAdapter,
  AWSBedrockBackendAdapter,
  GeminiBackendAdapter,
  OpenAIBackendAdapter,
} from '@johnhenry/aimatey-backend';
import { AnthropicFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { contentToNote, stringifyWithoutFiles, urlToSource } from '@johnhenry/aimatey-utils';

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
  [new AWSBedrockBackendAdapter({}), { format: 'png', source: { bytes: 'SkZJRg==' } }],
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
    'data:image/png;base64',
    'data:image/png;base64X',
    'data:image/png;base64,SkZJ%GG',
    `data:image/png;x=${'y'.repeat(400)};base64,SkZJ`,
  ]) {
    expect(urlToSource(other)).toEqual({ type: 'url', url: other });
  }
});

it.each([
  ['data:image/jpg;base64,SkZJ', 'image/jpeg', 'SkZJ'],
  [' data:image/png; base64,SkZJ\n', 'image/png', 'SkZJ'],
  ['data:image/png;base64,SkZJ#page', 'image/png', 'SkZJ'],
  ['data:image/png;base64,Sk%2BJ%2fg%3D%3D', 'image/png', 'Sk+J/g=='],
])('urlToSource(%j)', (other, mediaType, data) => {
  expect(urlToSource(other)).toEqual({ type: 'base64', mediaType, data });
});

it('a note never has the data of a URL with spaces', () => {
  const data = 'SkZJ'.repeat(99);
  for (const other of [
    ` data:image/png;base64,${data}`,
    `data:image/png; base64,${data}`,
    `data:image/png;name=${'x'.repeat(400)};base64,${data}`,
  ]) {
    expect(contentToNote({ type: 'image', source: { type: 'url', url: other } })).toBe(
      '[Image: attachment]'
    );
    expect(stringifyWithoutFiles({ other })).toBe(`{"other":"[${other.length} characters]"}`);
  }
  expect(stringifyWithoutFiles('data: a, b')).toBe('"data: a, b"');
});

it('image_url as a string, or missing', async () => {
  const convert = (part: object) =>
    new OpenAIFrontendAdapter().toIR({
      model: 'm',
      messages: [{ role: 'user', content: [{ type: 'image_url', ...part } as never] }],
    });
  expect((await convert({ image_url: url })).messages[0]!.content).toEqual([
    { type: 'image', source: urlToSource(url) },
  ]);
  for (const part of [{}, { image_url: {} }]) {
    await expect(async () => convert(part)).rejects.toThrow('image_url.url must be a string');
  }
});

it('Bedrock gets the format of the image', async () => {
  const bodies: string[] = [];
  vi.stubGlobal('fetch', async (_: unknown, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({
      output: { message: { role: 'assistant', content: [{ text: 'ok' }] } },
      stopReason: 'end_turn',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    });
  });
  try {
    const send = async (mediaType: string) => {
      const { metadata } = await new AWSBedrockBackendAdapter({
        region: 'us-east-1',
        awsAccessKeyId: 'a',
        awsSecretAccessKey: 'b',
      }).execute({
        messages: [
          {
            role: 'user',
            content: [{ type: 'image', source: { type: 'base64', mediaType, data: 'SkZJ' } }],
          },
        ],
        metadata: { requestId: 'r', timestamp: 0 },
      });
      return [
        JSON.parse(bodies.pop()!).messages[0].content[0],
        metadata.warnings?.map(({ category }) => category) ?? [],
      ];
    };
    for (const [mediaType, format] of [
      ['image/png', 'png'],
      ['image/jpeg', 'jpeg'],
      ['IMAGE/JPG', 'jpeg'],
      ['image/gif', 'gif'],
      ['image/webp', 'webp'],
    ] as const) {
      expect(await send(mediaType)).toEqual([{ image: { format, source: { bytes: 'SkZJ' } } }, []]);
    }
    expect(await send('image/bmp')).toEqual([
      { text: '[Image: attachment (image/bmp)]' },
      ['content-type-unsupported'],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
