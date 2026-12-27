/**
 * Backends whose provider has no tools say so with a warning (#17). The calls and results of a
 * conversation reach the model as text that it can read, not as the JSON of our IR (#490).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnyscaleBackendAdapter,
  GitHubModelsBackendAdapter,
  PerplexityBackendAdapter,
  ReplicateBackendAdapter,
} from '@johnhenry/aimatey-backend';
import type { IRChatRequest, IRMessage, IRWarning } from '@johnhenry/aimatey-types';

const config = { apiKey: 'k', baseURL: 'https://example.test' };
const chat = {
  id: 'c',
  object: 'chat.completion',
  created: 0,
  model: 'm',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Noon' }, finish_reason: 'stop' }],
};
const events =
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Noon' }, finish_reason: 'stop' }] })}\n\n` +
  'data: [DONE]\n\n';
const prediction = { id: 'p', version: 'v', status: 'succeeded', output: 'Noon', input: {} };

const use = (id: string, zone: string) =>
  ({ type: 'tool_use', id, name: 'time', input: { zone } }) as const;
const result = (toolUseId: string, content: string, isError?: boolean): IRMessage => ({
  role: 'tool',
  content: [{ type: 'tool_result', toolUseId, content, isError }],
});
const conversation: IRMessage[] = [
  { role: 'user', content: 'What time is it?' },
  {
    role: 'assistant',
    content: [{ type: 'text', text: 'Let me see.' }, use('a', 'UTC'), use('b', 'X')],
  },
  result('a', 'noon'),
  result('b', 'no such zone', true),
];
const request = (messages: IRMessage[], tools = false): IRChatRequest => ({
  messages,
  ...(tools && {
    tools: [{ name: 'time', description: 'd', parameters: { type: 'object', properties: {} } }],
  }),
  metadata: { requestId: 'r', timestamp: 0 },
});

const toolFields = (warnings: readonly IRWarning[] | undefined) =>
  (warnings ?? []).filter((w) => w.category === 'tool-unsupported').map((w) => w.field);

afterEach(() => void vi.restoreAllMocks());

const text = (value: string) => ({ type: 'text', text: value });

describe.each([
  ['Anyscale', () => new AnyscaleBackendAdapter(config)],
  ['GitHub Models', () => new GitHubModelsBackendAdapter(config)],
  ['Perplexity', () => new PerplexityBackendAdapter(config)],
])('%s', (_, create) => {
  it('gets the calls and results as text, in messages that alternate', () => {
    expect(create().fromIR(request(conversation)).messages).toEqual([
      { role: 'user', content: 'What time is it?' },
      {
        role: 'assistant',
        content: [
          text('Let me see.'),
          text('[Called time: {"zone":"UTC"}]'),
          text('[Called time: {"zone":"X"}]'),
        ],
      },
      {
        role: 'user',
        content: [text('[Result of time: noon]'), text('[Error of time: no such zone]')],
      },
    ]);
  });
});

it('Replicate gets them in the prompt', () => {
  const { input } = new ReplicateBackendAdapter(config).fromIR(request(conversation));
  expect(input.prompt).toContain('[Called time: {"zone":"UTC"}]');
  expect(input.prompt).toContain('User: [Result of time: noon]');
});

describe.each([
  ['Anyscale', () => new AnyscaleBackendAdapter(config)],
  ['GitHub Models', () => new GitHubModelsBackendAdapter(config)],
  ['Perplexity', () => new PerplexityBackendAdapter(config)],
  ['Replicate', () => new ReplicateBackendAdapter(config)],
])('%s without tools', (name, create) => {
  const answer = (streamed: boolean) =>
    vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          name === 'Replicate'
            ? Response.json(prediction)
            : streamed
              ? new Response(events)
              : Response.json(chat)
        )
      );

  it.each<[string, IRChatRequest, string[]]>([
    ['tools and results', request(conversation, true), ['tools', 'messages']],
    ['results only', request(conversation), ['messages']],
    ['neither', request(conversation.slice(0, 1)), []],
  ])('warns about %s, streamed too', async (_, ir, fields) => {
    expect(create().metadata.capabilities.tools).toBe(false);
    answer(false);
    expect(toolFields((await create().execute(ir)).metadata.warnings)).toEqual(fields);

    answer(true);
    for await (const chunk of create().executeStream({ ...ir, stream: true })) {
      expect(chunk.type).not.toBe('error');
      if (chunk.type === 'start') {
        expect(toolFields(chunk.metadata.warnings)).toEqual(fields);
      }
    }
  });
});
