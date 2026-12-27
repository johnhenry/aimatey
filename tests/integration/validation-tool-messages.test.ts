/** The default checks of a request let tools and files pass (#513). */

import { expect, it } from 'vitest';
import {
  createProductionValidationMiddleware,
  createValidationMiddleware,
} from '@johnhenry/aimatey-middleware';
import type { IRChatRequest, IRMessage, Middleware } from '@johnhenry/aimatey-types';

const run = async (middleware: Middleware, messages: IRMessage[]) => {
  const request: IRChatRequest = { messages, metadata: { requestId: 'r', timestamp: 0 } };
  let reached = false;
  await middleware({ request, metadata: {}, state: {} } as never, () => {
    reached = true;
    return Promise.resolve({} as never);
  });
  return reached;
};
const source = { type: 'base64' as const, mediaType: 'image/png', data: 'SkZJRg==' };
const conversation: IRMessage[] = [
  { role: 'user', content: [{ type: 'image', source }] },
  { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'look', input: {} }] },
  { role: 'tool', content: [{ type: 'tool_result', toolUseId: 'a', content: '' }] },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: '' },
      { type: 'tool_use', id: 'b', name: 'look', input: {} },
    ],
  },
  { role: 'user', content: [{ type: 'tool_result', toolUseId: 'b', content: 'A cat' }] },
];

it.each([createValidationMiddleware, createProductionValidationMiddleware])(
  '%o',
  async (create) => {
    expect(await run(create(), conversation)).toBe(true);
    for (const content of ['', ' \n', [], [{ type: 'text' as const, text: ' ' }]]) {
      await expect(run(create(), [{ role: 'user', content }])).rejects.toThrow(
        'Empty message at index 0'
      );
    }
  }
);

it('allowedRoles can allow the results of tools', async () => {
  const roles = ['system', 'user', 'assistant'] as const;
  const middleware = createValidationMiddleware({ allowedRoles: [...roles, 'tool'] });
  expect(await run(middleware, conversation)).toBe(true);
  await expect(
    run(createValidationMiddleware({ allowedRoles: [...roles] }), conversation)
  ).rejects.toThrow('Invalid message role: tool');
});

it('moderation gets no empty text', async () => {
  const seen: string[] = [];
  const moderationCallback = (text: string) => {
    seen.push(text);
    return { flagged: false, categories: [] };
  };
  const middleware = createValidationMiddleware({ moderationCallback });
  await run(middleware, [...conversation, { role: 'user', content: 'Hi' }]);
  expect(seen).toEqual(['Hi']);
});
