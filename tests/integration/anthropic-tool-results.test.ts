/**
 * The second turn of a tool loop, as the Anthropic backend sends it. The Messages API has no
 * `tool` role: the results of all calls of an answer are in the user message after it, before
 * any text (#489).
 *
 * @see https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge, Router } from '@johnhenry/aimatey-core';
import {
  AnthropicFrontendAdapter,
  GeminiFrontendAdapter,
  GenericFrontendAdapter,
  OllamaFrontendAdapter,
  OpenAIFrontendAdapter,
} from '@johnhenry/aimatey-frontend';
import type { BackendAdapter, FrontendAdapter, IRMessage } from '@johnhenry/aimatey-types';

let server: Server;
let baseURL: string;
let received: any;

/** Refuses what the documentation says that the API refuses. */
function problem(messages: any[]): string | undefined {
  let calls: string[] = [];
  for (const { role, content } of messages) {
    if (role !== 'user' && role !== 'assistant') {
      return `Unexpected role "${role}"`;
    }
    const blocks: any[] = typeof content === 'string' ? [{ type: 'text' }] : content;
    const results = blocks.filter(({ type }) => type === 'tool_result');
    if (blocks.slice(0, results.length).some(({ type }) => type !== 'tool_result')) {
      return 'tool_result blocks must come first';
    }
    const ids = results.map(({ tool_use_id }) => tool_use_id);
    if (ids.length !== calls.length || calls.some((id) => !ids.includes(id))) {
      return `Results for ${ids.join()}, calls were ${calls.join()}`;
    }
    calls = blocks.filter(({ type }) => type === 'tool_use').map(({ id }) => id);
  }
  return calls.length > 0 ? 'tool_use without tool_result' : undefined;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void (async () => {
      let data = '';
      for await (const chunk of req) data += String(chunk);
      received = JSON.parse(data);
      const message = problem(received.messages);
      const usage = { input_tokens: 1, output_tokens: 1 };
      const answer = { id: 'm', type: 'message', role: 'assistant', model: 'claude', usage };
      if (message) {
        res.writeHead(400, { 'content-type': 'application/json' });
        const error = { type: 'invalid_request_error', message };
        res.end(JSON.stringify({ type: 'error', error }));
      } else if (received.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const event of [
          { type: 'message_start', message: { ...answer, content: [], stop_reason: null } },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'It is noon' },
          },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage },
          { type: 'message_stop' },
        ]) {
          res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        }
        res.end();
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        const content = [{ type: 'text', text: 'It is noon' }];
        res.end(JSON.stringify({ ...answer, content, stop_reason: 'end_turn' }));
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => void (received = undefined));
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const backend = () => new AnthropicBackendAdapter({ apiKey: 'k', baseURL });
const send = async (messages: IRMessage[]) => {
  await backend().execute({ messages, metadata: { requestId: 'r', timestamp: 0 } });
  return received.messages;
};

const parameters = { type: 'object', properties: { zone: { type: 'string' } } };
const zones = ['UTC', 'CET'];
const question = 'What time is it?';
const anthropicTool = { name: 'time', input_schema: parameters };
const functionTool = { type: 'function', function: { name: 'time', parameters } };

/** Two calls in one answer and their results, as the clients of each format send them. */
const requests: Array<[string, FrontendAdapter, object]> = [
  [
    'OpenAI',
    new OpenAIFrontendAdapter(),
    {
      model: 'claude',
      tools: [functionTool],
      messages: [
        { role: 'user', content: question },
        {
          role: 'assistant',
          content: 'Let me see.',
          tool_calls: zones.map((zone, i) => ({
            id: `c${i}`,
            type: 'function',
            function: { name: 'time', arguments: JSON.stringify({ zone }) },
          })),
        },
        ...zones.map((zone, i) => ({ role: 'tool', tool_call_id: `c${i}`, content: `in ${zone}` })),
      ],
    },
  ],
  [
    'Anthropic',
    new AnthropicFrontendAdapter(),
    {
      model: 'claude',
      max_tokens: 10,
      tools: [anthropicTool],
      messages: [
        { role: 'user', content: question },
        {
          role: 'assistant',
          content: zones.map((zone, i) => ({
            type: 'tool_use',
            id: `c${i}`,
            name: 'time',
            input: { zone },
          })),
        },
        {
          role: 'user',
          content: zones.map((zone, i) => ({
            type: 'tool_result',
            tool_use_id: `c${i}`,
            content: `in ${zone}`,
          })),
        },
      ],
    },
  ],
  [
    'Gemini',
    new GeminiFrontendAdapter(),
    {
      model: 'claude',
      tools: [{ functionDeclarations: [{ name: 'time', parameters }] }],
      contents: [
        { role: 'user', parts: [{ text: question }] },
        {
          role: 'model',
          parts: zones.map((zone) => ({ functionCall: { name: 'time', args: { zone } } })),
        },
        {
          role: 'user',
          parts: zones.map((zone) => ({
            functionResponse: { name: 'time', response: { result: `in ${zone}` } },
          })),
        },
      ],
    },
  ],
  [
    'Ollama',
    new OllamaFrontendAdapter(),
    {
      model: 'claude',
      stream: false,
      tools: [functionTool],
      messages: [
        { role: 'user', content: question },
        {
          role: 'assistant',
          content: '',
          tool_calls: zones.map((zone) => ({ function: { name: 'time', arguments: { zone } } })),
        },
        ...zones.map((zone) => ({ role: 'tool', tool_name: 'time', content: `in ${zone}` })),
      ],
    },
  ],
  [
    'Generic',
    new GenericFrontendAdapter(),
    {
      messages: [
        { role: 'user', content: question },
        {
          role: 'assistant',
          content: zones.map((zone, i) => ({
            type: 'tool_use',
            id: `c${i}`,
            name: 'time',
            input: { zone },
          })),
        },
        ...zones.map((zone, i) => ({
          role: 'tool',
          content: [{ type: 'tool_result', toolUseId: `c${i}`, content: `in ${zone}` }],
        })),
      ],
      metadata: { requestId: 'r', timestamp: 0 },
    },
  ],
];

const router = (): BackendAdapter => new Router().register('claude', backend());

describe.each(requests)('a request in the format of %s', (_, frontend, request) => {
  it.each<[string, () => BackendAdapter, boolean]>([
    ['the backend', backend, false],
    ['the backend, streamed', backend, true],
    ['the Router', router, false],
    ['the Router, streamed', router, true],
  ])('has both results in one user message, with %s', async (_name, create, streamed) => {
    const bridge = new Bridge(frontend, create());
    let answer: unknown;
    if (streamed) {
      const events: unknown[] = [];
      for await (const event of bridge.chatStream({ ...request, stream: true } as never)) {
        events.push(event);
      }
      answer = events;
    } else {
      answer = await bridge.chat(request as never);
    }

    expect(JSON.stringify(answer)).toContain('It is noon');
    const { messages } = received;
    expect(messages.map(({ role }: any) => role)).toEqual(['user', 'assistant', 'user']);
    const calls = messages[1].content.filter(({ type }: any) => type === 'tool_use');
    expect(calls.map(({ input }: any) => input)).toEqual(zones.map((zone) => ({ zone })));
    expect(messages[2].content).toMatchObject(
      zones.map((zone, i) => ({
        type: 'tool_result',
        tool_use_id: calls[i].id,
        content: expect.stringContaining(`in ${zone}`),
      }))
    );
  });
});

describe('AnthropicBackendAdapter', () => {
  const calls = (...ids: string[]): IRMessage => ({
    role: 'assistant',
    content: ids.map((id) => ({ type: 'tool_use', id, name: 'time', input: {} })),
  });
  const result = (toolUseId: string, isError?: boolean) =>
    ({ type: 'tool_result', toolUseId, content: 'noon', isError }) as const;
  const sent = (tool_use_id: string) => ({ type: 'tool_result', tool_use_id, content: 'noon' });
  const text = { type: 'text', text: 'Go on' } as const;
  const user: IRMessage = { role: 'user', content: 'Hi' };

  it('sends is_error only for a result that is one', async () => {
    const messages = await send([
      user,
      calls('a', 'b', 'c'),
      { role: 'tool', content: [result('a', true)] },
      { role: 'tool', content: [result('b', false), result('c')] },
    ]);
    expect(messages[2].content).toEqual([{ ...sent('a'), is_error: true }, sent('b'), sent('c')]);
  });

  it('puts the results before the text of the same message', async () => {
    const messages = await send([
      user,
      calls('a', 'b'),
      { role: 'user', content: [text, result('a')] },
      { role: 'tool', content: [result('b')] },
    ]);
    expect(messages.slice(2)).toEqual([{ role: 'user', content: [sent('a'), sent('b'), text] }]);
  });

  it('does not join the results of two rounds', async () => {
    const messages = await send([
      user,
      calls('a'),
      { role: 'tool', content: [result('a')] },
      calls('b'),
      { role: 'tool', content: [result('b')] },
    ]);
    expect(messages[2]).toEqual({ role: 'user', content: [sent('a')] });
    expect(messages[4]).toEqual({ role: 'user', content: [sent('b')] });
  });

  it('keeps messages without results as they are', async () => {
    const messages = await send([user, { role: 'user', content: [text] }, user]);
    expect(messages).toEqual([user, { role: 'user', content: [text] }, user]);
  });

  it('sends a tool message of plain text as one of the user', async () => {
    expect(await send([user, { role: 'tool', content: 'noon' }])).toEqual([
      user,
      { role: 'user', content: 'noon' },
    ]);
  });
});
