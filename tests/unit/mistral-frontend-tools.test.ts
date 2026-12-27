/** Tools in the Mistral frontend: in a request, in an answer and in a stream (#422). */

import { describe, expect, it } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { MistralBackendAdapter } from '@johnhenry/aimatey-backend';
import { MistralFrontendAdapter, type MistralRequest } from '@johnhenry/aimatey-frontend';
import type {
  BackendAdapter,
  FinishReason,
  IRChatRequest,
  IRChatResponse,
  IRStreamChunk,
  MessageContent,
} from '@johnhenry/aimatey-types';

const frontend = new MistralFrontendAdapter();
const parameters = { type: 'object', properties: { city: { type: 'string' } } };
const tools = [{ type: 'function' as const, function: { name: 'weather', parameters } }];
const ask: MistralRequest = {
  model: 'mistral-small',
  messages: [{ role: 'user', content: 'Weather in Paris?' }],
  tools,
};
const call = (id: string, city: string) => ({
  id,
  type: 'function' as const,
  function: { name: 'weather', arguments: JSON.stringify({ city }) },
});

describe('request', () => {
  it('keeps the blocks of an assistant message that also calls a tool', async () => {
    const text = { type: 'text', text: 'Hm.' };
    const messages = [{ role: 'assistant', content: [text], tool_calls: [call('a', 'Paris')] }];
    const request = { model: 'm', messages } as unknown as MistralRequest;
    expect((await frontend.toIR(request)).messages[0]!.content).toEqual([
      text,
      { type: 'tool_use', id: 'a', name: 'weather', input: { city: 'Paris' } },
    ]);
  });

  it('has the tools', async () => {
    expect((await frontend.toIR(ask)).tools).toEqual([
      { name: 'weather', description: '', parameters },
    ]);
    const bare = await frontend.toIR({ ...ask, tools: [{ function: { name: 'now' } }] });
    expect(bare.tools).toEqual([
      { name: 'now', description: '', parameters: { type: 'object', properties: {} } },
    ]);
  });

  it.each([
    ['auto', 'auto'],
    ['none', 'none'],
    ['any', 'required'],
    ['required', 'required'],
    [{ type: 'function', function: { name: 'weather' } }, { name: 'weather' }],
  ] as const)('tool_choice %j', async (tool_choice, toolChoice) => {
    expect((await frontend.toIR({ ...ask, tool_choice })).toolChoice).toEqual(toolChoice);
  });

  it('without tools is as before', async () => {
    const ir = await frontend.toIR({ model: 'm', messages: ask.messages });
    expect(ir).not.toHaveProperty('tools');
    expect(ir).not.toHaveProperty('toolChoice');
    expect(ir.messages).toEqual(ask.messages);
  });

  it.each([
    ['text', '{"city":"Paris"}'],
    ['an object', { city: 'Paris' }],
  ])('has the calls and their results, with the arguments as %s', async (_, args) => {
    const { messages } = await frontend.toIR({
      ...ask,
      messages: [
        ...ask.messages,
        // Clients send null here.
        {
          role: 'assistant',
          content: null as unknown as string,
          tool_calls: [{ id: 'c1', function: { name: 'weather', arguments: args } }],
        },
        { role: 'tool', tool_call_id: 'c1', name: 'weather', content: '21 °C' },
      ],
    });
    expect(messages.slice(1)).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'c1', name: 'weather', input: { city: 'Paris' } }],
      },
      {
        role: 'tool',
        name: 'weather',
        content: [{ type: 'tool_result', toolUseId: 'c1', content: '21 °C' }],
      },
    ]);
  });

  it('comes out of the Mistral backend as it went in', async () => {
    const request: MistralRequest = {
      ...ask,
      tool_choice: 'auto',
      messages: [
        ...ask.messages,
        { role: 'assistant', content: 'Let me see.', tool_calls: [call('c1', 'Paris')] },
        { role: 'tool', tool_call_id: 'c1', content: '21 °C' },
      ],
    };
    const sent = new MistralBackendAdapter({ apiKey: 'k' }).fromIR(await frontend.toIR(request));
    expect(sent.messages).toEqual(request.messages);
    expect(sent).toMatchObject({ tools: [{ function: { name: 'weather', parameters } }] });
  });
});

const answer = async (content: string | MessageContent[], finishReason: FinishReason) =>
  (
    await frontend.fromIR({
      message: { role: 'assistant', content },
      finishReason,
      metadata: { requestId: 'r', timestamp: 0, provenance: {} },
    } as IRChatResponse)
  ).choices[0];

describe('answer', () => {
  it('has the calls and the text', async () => {
    const content: MessageContent[] = [
      { type: 'text', text: 'Let me see.' },
      { type: 'tool_use', id: 'c1', name: 'weather', input: { city: 'Paris' } },
    ];
    expect(await answer(content, 'tool_calls')).toEqual({
      index: 0,
      message: { role: 'assistant', content: 'Let me see.', tool_calls: [call('c1', 'Paris')] },
      finish_reason: 'tool_calls',
    });
  });

  it('without calls has no `tool_calls`', async () => {
    const { message } = (await answer('Hi', 'stop'))!;
    expect(message).toEqual({ role: 'assistant', content: 'Hi' });
  });
});

const part = (id: string, inputDelta?: string, index?: number): IRStreamChunk => ({
  type: 'tool_use',
  sequence: 0,
  id,
  name: 'weather',
  inputDelta,
  index,
});
const done = (finishReason: FinishReason = 'tool_calls'): IRStreamChunk => ({
  type: 'done',
  sequence: 9,
  finishReason,
});

/** The data of each event of a stream of these chunks. */
async function events(...chunks: IRStreamChunk[]): Promise<unknown[]> {
  const out: unknown[] = [];
  const source = (async function* () {
    yield* chunks;
  })();
  for await (const event of frontend.fromIRStream(source)) {
    const data = /^data: (.*)\n\n$/.exec(event)![1]!;
    out.push(data === '[DONE]' ? data : JSON.parse(data));
  }
  return out;
}

const callsEvent = (...calls: object[]) => ({
  choices: [
    {
      delta: { content: '', tool_calls: calls.map((c, index) => ({ ...c, index })) },
      finish_reason: 'tool_calls',
    },
  ],
});

describe('stream', () => {
  it('has the calls whole, after the text and before [DONE]', async () => {
    const all = await events(
      { type: 'content', sequence: 0, delta: 'Hm.' },
      part('b', '{"city":', 1),
      part('a', '{"city":"Paris"}', 0),
      part('b', '"Rome"}', 1),
      done()
    );
    expect(all).toMatchObject([
      { choices: [{ delta: { content: 'Hm.' } }] },
      callsEvent(call('a', 'Paris'), call('b', 'Rome')),
      '[DONE]',
    ]);
  });

  it('a call without arguments has `{}`', async () => {
    const now = { id: 'a', type: 'function', function: { name: 'weather', arguments: '{}' } };
    expect(await events(part('a'), done())).toMatchObject([callsEvent(now), '[DONE]']);
  });

  it('leaves out a call that was cut', async () => {
    const [event, end] = (await events(
      part('a', '{"city":"Paris"}'),
      part('b', '{"ci'),
      done('length')
    )) as [ReturnType<typeof callsEvent>, string];
    expect(event.choices[0]).toMatchObject({ finish_reason: 'length' });
    expect(event.choices[0]!.delta.tool_calls).toEqual([{ ...call('a', 'Paris'), index: 0 }]);
    expect(end).toBe('[DONE]');
    // Without a call that is left, `tool_calls` would make the client wait for one.
    for (const reason of ['length', 'tool_calls'] as const) {
      const [last, ...rest] = await events(part('b', '{"ci'), done(reason));
      expect(last).toMatchObject({ choices: [{ finish_reason: 'length' }] });
      expect(last).not.toHaveProperty('choices.0.delta.tool_calls');
      expect(rest).toEqual(['[DONE]']);
    }
  });

  it('that fails has no calls, only the error', async () => {
    const error = { code: 'PROVIDER_ERROR', message: 'x' };
    const all = await events(part('a', '{}'), { type: 'error', sequence: 1, error });
    expect(all).toMatchObject([{ object: 'error', message: 'x' }]);
    expect(all).toHaveLength(1);
  });
});

it('a bridge gives the tools to the backend and the calls to the client', async () => {
  let seen: IRChatRequest | undefined;
  const backend = {
    metadata: {
      name: 'b',
      version: '1.0.0',
      provider: 'b',
      capabilities: {
        streaming: true,
        multiModal: false,
        tools: true,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: true,
      },
    },
    execute: () => Promise.reject(new Error('not used')),
    async *executeStream(request: IRChatRequest) {
      seen = request;
      yield { type: 'start', sequence: 0, metadata: request.metadata };
      yield part('a', '{"city":"Paris"}');
      yield done();
    },
  } as unknown as BackendAdapter;
  const out: string[] = [];
  for await (const event of new Bridge(frontend, backend).chatStream(ask)) out.push(event);
  expect(seen!.tools).toHaveLength(1);
  expect(JSON.parse(out[0]!.slice(6))).toMatchObject(callsEvent(call('a', 'Paris')));
  expect(out[1]).toBe('data: [DONE]\n\n');
});

describe('MistralFrontendAdapter: values that are not valid', () => {
  const frontend = new MistralFrontendAdapter();
  const convert = (message: object, fields: object = {}) =>
    (async () => frontend.toIR({ model: 'm', messages: [message], ...fields } as never))();

  it.each([5, {}, true])('`content` %j', async (content) => {
    for (const message of [
      { role: 'user', content },
      { role: 'tool', tool_call_id: 'c', content },
    ]) {
      await expect(convert(message)).rejects.toThrow('`content` must be a string or a list');
    }
  });

  it.each([
    ['END', ['END']],
    [
      ['a', 'b'],
      ['a', 'b'],
    ],
    [null, undefined],
  ])('`stop` %j', async (stop, stopSequences) => {
    const ir = await convert({ role: 'user', content: 'Hi' }, { stop });
    expect(ir.parameters?.stopSequences).toEqual(stopSequences);
  });

  it('`stop` that is a number', async () => {
    await expect(convert({ role: 'user', content: 'Hi' }, { stop: 5 })).rejects.toThrow('stop');
  });
});
