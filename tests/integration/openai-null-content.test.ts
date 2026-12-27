/**
 * An assistant message that only calls tools comes back from the client as OpenAI sent it,
 * with `content: null` (#464).
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter, type OpenAIRequest } from '@johnhenry/aimatey-frontend';
import { NodeHTTPListener } from '@johnhenry/aimatey-http';

const tool_calls = [
  { id: 'c1', type: 'function' as const, function: { name: 'time', arguments: '{"zone":"UTC"}' } },
];
const toolUse = { type: 'tool_use', id: 'c1', name: 'time', input: { zone: 'UTC' } };

const requestWith = (assistant: object): OpenAIRequest => ({
  model: 'gpt-4o',
  messages: [
    { role: 'user', content: 'What time is it?' },
    { role: 'assistant', tool_calls, ...assistant },
    { role: 'tool', tool_call_id: 'c1', content: 'noon' },
  ],
  tools: [{ type: 'function', function: { name: 'time' } }],
});

describe('toIR()', () => {
  it.each([
    ['null', { content: null }],
    ['missing', {}],
    ['empty', { content: '' }],
    ['no blocks', { content: [] }],
  ])('has only the tool call when the content is %s', async (_, assistant) => {
    const { messages } = await new OpenAIFrontendAdapter().toIR(requestWith(assistant));
    expect(messages[1]!.content).toEqual([toolUse]);
    expect(messages[2]).toMatchObject({
      role: 'tool',
      content: [{ type: 'tool_result', toolUseId: 'c1', content: 'noon' }],
    });
  });

  it('keeps the text next to a tool call', async () => {
    const { messages } = await new OpenAIFrontendAdapter().toIR(requestWith({ content: 'Hm.' }));
    expect(messages[1]!.content).toEqual([{ type: 'text', text: 'Hm.' }, toolUse]);
  });

  it('takes a tool result without content', async () => {
    const request = requestWith({ content: null });
    request.messages[2]!.content = null;
    const { messages } = await new OpenAIFrontendAdapter().toIR(request);
    expect(messages[2]!.content).toEqual([{ type: 'tool_result', toolUseId: 'c1', content: '' }]);
  });
});

describe('a tool loop over HTTP', () => {
  const servers: Server[] = [];
  const listen = async (server: Server) => {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      server.close();
    }
  });

  it.each([false, true])('gets its second answer, with stream: %s', async (stream) => {
    let received: any;
    const provider = await listen(
      createServer((req, res) => {
        void (async () => {
          let data = '';
          for await (const chunk of req) data += String(chunk);
          received = JSON.parse(data);
          const choice = { index: 0, finish_reason: 'stop' };
          if (received.stream) {
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            const event = { choices: [{ ...choice, delta: { content: 'It is noon' } }] };
            res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
          } else {
            const message = { role: 'assistant', content: 'It is noon' };
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ id: 'x', model: 'm', choices: [{ ...choice, message }] }));
          }
        })();
      })
    );
    const bridge = new Bridge(
      new OpenAIFrontendAdapter(),
      new OpenAIBackendAdapter({ apiKey: 'k', baseURL: provider })
    );
    const url = await listen(createServer(NodeHTTPListener(bridge)));
    const response = await fetch(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...requestWith({ content: null }), stream }),
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('It is noon');
    expect(received.messages[1]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'c1' }] });
    expect(received.messages[2]).toMatchObject({
      role: 'tool',
      tool_call_id: 'c1',
      content: 'noon',
    });
  });
});
