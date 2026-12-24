/**
 * `IRMessage.trust` (#275): set by the text and code tool protocols, carried
 * through the IR, never sent to a provider.
 */

import { describe, it, expect } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import * as backends from '@johnhenry/aimatey-backend';
import { codeProtocol, textProtocol, type CodeExecutor } from '@johnhenry/aimatey-tool-protocols';
import { createReplayBackend } from '@johnhenry/aimatey-testing';
import type {
  BackendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRMessage,
  ToolDefinition,
} from '@johnhenry/aimatey-types';

function backend(replies: string[]): BackendAdapter & { requests: IRChatRequest[] } {
  let call = 0;
  const requests: IRChatRequest[] = [];
  return {
    metadata: {
      name: 'fake',
      version: '1.0.0',
      provider: 'Mock',
      capabilities: {
        streaming: false,
        multiModal: false,
        tools: false,
        systemMessageStrategy: 'in-messages',
        supportsMultipleSystemMessages: false,
      },
    },
    requests,
    fromIR: (r: unknown) => r,
    execute: (request: IRChatRequest): Promise<IRChatResponse> => {
      requests.push(request);
      return Promise.resolve({
        message: { role: 'assistant', content: replies[Math.min(call++, replies.length - 1)] },
        finishReason: 'stop',
        metadata: request.metadata,
      } as IRChatResponse);
    },
  } as unknown as BackendAdapter & { requests: IRChatRequest[] };
}

const tools: Record<string, ToolDefinition> = {
  echo: {
    description: 'Echo',
    parameters: { type: 'object', properties: { text: { type: 'string' } } },
    execute: ({ text }) => {
      if (text === 'fail') {
        throw new Error('nope');
      }
      return text;
    },
  },
};
const fence = (lang: string, body: string): string => '```' + lang + '\n' + body + '\n```';
const labels = (messages: readonly IRMessage[]): unknown[] => messages.map((m) => [m.role, m.trust]);

describe('tool protocols label their feedback', () => {
  it.each([
    ['a result', '{"tool":"echo","args":{"text":"x"}}'],
    ['a failed call', '{"tool":"echo","args":{"text":"fail"}}'],
    ['an unreadable reply', '{"tool": nope'],
  ])('text: %s', async (_name, action) => {
    const b = backend([fence('json', action), 'done']);
    const result = await new Bridge(new OpenAIFrontendAdapter(), b).runTools({
      prompt: 'hi',
      tools,
      protocol: textProtocol(),
    });
    // The user's own prompt stays unlabelled; only the feedback is marked.
    expect(labels(b.requests[1].messages)).toEqual([
      ['system', undefined],
      ['user', undefined],
      ['assistant', undefined],
      ['user', 'tool'],
    ]);
    expect(result.messages.filter((m) => m.trust === 'tool')).toHaveLength(1);
  });

  it.each([
    ['output', { logs: ['x'] }],
    ['an error', { logs: [], error: { name: 'Error', message: 'nope' } }],
  ])('code: %s', async (_name, run) => {
    const executor: CodeExecutor = { run: () => Promise.resolve(run) };
    const b = backend([fence('js', 'work()'), 'done']);
    await new Bridge(new OpenAIFrontendAdapter(), b).runTools({
      prompt: 'hi',
      tools,
      protocol: codeProtocol({ executor }),
    });
    expect(labels(b.requests[1].messages)).toEqual([
      ['system', undefined],
      ['user', undefined],
      ['assistant', undefined],
      ['user', 'tool'],
    ]);
  });
});

function request(label: boolean): IRChatRequest {
  const mark = (trust: IRMessage['trust']): Partial<IRMessage> => (label ? { trust } : {});
  return {
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'What is in the page?', ...mark('user') },
      { role: 'assistant', content: 'Let me look.' },
      { role: 'user', content: [{ type: 'text', text: 'Page text.' }], ...mark('third-party') },
      { role: 'assistant', content: 'And the tool?' },
      { role: 'user', content: 'Tool text.', ...mark('tool') },
    ],
    parameters: { model: 'm' },
    metadata: { requestId: 'r', timestamp: 1, provenance: {} },
  };
}

describe('adapters do not send the label', () => {
  type Ctor = new (config: Record<string, unknown>) => { fromIR: (r: IRChatRequest) => unknown };
  const exported = Object.entries(backends).filter(
    ([name, value]) => typeof value === 'function' && /BackendAdapter$/.test(name)
  ) as unknown as [string, Ctor][];
  // Decision-only adapters take no chat messages, so they have no `fromIR`.
  const decisionOnly = ['SystemOneBackendAdapter', 'TypeSafeBackendAdapter'];
  const adapters = exported.filter(([name]) => !decisionOnly.includes(name));

  it('covers every exported chat adapter', () => {
    expect(adapters.length).toBeGreaterThanOrEqual(30);
    const without = exported.filter(([, A]) => !('fromIR' in A.prototype)).map(([name]) => name);
    expect(without.sort()).toEqual(decisionOnly);
  });

  it.each(adapters)('%s', async (_name, Adapter) => {
    const adapter = new Adapter({
      apiKey: 'test-key',
      baseURL: 'https://example.test',
      accountId: 'a',
      region: 'us-east-1',
      accessKeyId: 'a',
      secretAccessKey: 's',
      resourceName: 'r',
      deploymentId: 'd',
    });
    const plain = JSON.stringify(await adapter.fromIR(request(false)));
    const labelled = JSON.stringify(await adapter.fromIR(request(true)));
    expect(plain).toContain('Tool text.');
    expect(labelled).toBe(plain);
  });
});

describe('replay cassettes', () => {
  it('a label does not change the request hash; other message changes do', async () => {
    const replay = createReplayBackend();
    const plain = await replay.hashRequest('chat', request(false));
    expect(await replay.hashRequest('chat', request(true))).toBe(plain);
    const renamed = request(true);
    const changed = {
      ...renamed,
      messages: renamed.messages.map((m) => ({ ...m, name: 'someone' })),
    };
    expect(await replay.hashRequest('chat', changed)).not.toBe(plain);
  });

  it('does not touch the request it hashes', async () => {
    const r = request(true);
    await createReplayBackend().hashRequest('chat', r);
    expect(r).toEqual(request(true));
  });
});
