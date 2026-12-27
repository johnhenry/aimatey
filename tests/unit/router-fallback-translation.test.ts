/** The backend of a fallback gets the model name that it knows, with every strategy (#474). */

import { describe, expect, it } from 'vitest';
import { Router } from '@johnhenry/aimatey-core';
import type { BackendAdapter, IRChatRequest } from '@johnhenry/aimatey-types';

type Seen = Array<[backend: string, model: string | undefined, warnings: number]>;

function createBackend(name: string, seen: Seen, fails = false): BackendAdapter {
  const answer = (request: IRChatRequest) => {
    seen.push([name, request.parameters?.model, request.metadata.warnings?.length ?? 0]);
    if (fails) throw new Error('down');
    return { role: 'assistant' as const, content: 'hi' };
  };
  return {
    metadata: { name, version: '1', provider: name, capabilities: { streaming: true } },
    execute: async (request: IRChatRequest) => ({
      message: answer(request),
      finishReason: 'stop',
      metadata: request.metadata,
    }),
    async *executeStream(request: IRChatRequest) {
      const message = answer(request);
      yield { type: 'content', sequence: 0, delta: message.content, role: 'assistant' };
      yield { type: 'done', sequence: 1, finishReason: 'stop', message };
    },
  } as unknown as BackendAdapter;
}

const request: IRChatRequest = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'gpt-4' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
};

const calls = {
  execute: async (router: Router) => void (await router.execute(request)),
  executeStream: async (router: Router) => {
    for await (const _chunk of router.executeStream(request));
  },
};

describe.each(['sequential', 'parallel', 'custom'] as const)('%s fallback', (fallbackStrategy) => {
  it.each(Object.keys(calls) as Array<keyof typeof calls>)('of %s()', async (method) => {
    const seen: Seen = [];
    const router = new Router({
      routingStrategy: 'explicit',
      defaultBackend: 'first',
      fallbackStrategy,
      customFallback: async () => 'second',
      modelTranslation: { strategy: 'exact' },
    });
    router.register('first', createBackend('first', seen, true));
    router.register('second', createBackend('second', seen));
    router.setBackendTranslationMapping('second', { 'gpt-4': 'model-of-second' });

    await calls[method](router);

    expect(seen).toEqual([
      ['first', 'gpt-4', 0],
      ['second', 'model-of-second', 0],
    ]);
  });
});
