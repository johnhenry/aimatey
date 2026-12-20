/**
 * Bedrock Converse rejects a conversation that does not alternate between
 * user and assistant, so adjacent same-role IR messages must be merged.
 * (generateObject/streamObject with `messages` produce them: the caller's
 * own consecutive user messages, and a repair correction after a trailing
 * user message.)
 */

import { describe, it, expect } from 'vitest';
import { AWSBedrockBackendAdapter } from '@johnhenry/aimatey-backend';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

const request = (messages: IRChatRequest['messages']): IRChatRequest => ({
  messages,
  parameters: {},
  metadata: { requestId: 'req-1', timestamp: 0, provenance: {} },
});

describe('AWS Bedrock role alternation', () => {
  const adapter = new AWSBedrockBackendAdapter({});

  it('merges consecutive user messages into one, keeping order', () => {
    const input = request([
      { role: 'system', content: 'Extract.' },
      { role: 'user', content: 'Instructions' },
      { role: 'user', content: 'Document' },
      { role: 'user', content: 'Correction' },
    ]);
    const out = adapter.fromIR(input);

    expect(out.messages).toHaveLength(1);
    expect(out.messages[0]).toEqual({
      role: 'user',
      content: [{ text: 'Instructions' }, { text: 'Document' }, { text: 'Correction' }],
    });
    expect(out.system).toEqual([{ text: 'Extract.' }]);
  });

  it('leaves an already alternating conversation alone', () => {
    const out = adapter.fromIR(
      request([
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' },
      ])
    );
    expect(out.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('does not mutate the caller messages', () => {
    const messages = [
      { role: 'user' as const, content: [{ type: 'text' as const, text: 'a' }] },
      { role: 'user' as const, content: 'b' },
    ];
    const snapshot = JSON.stringify(messages);
    adapter.fromIR(request(messages));
    expect(JSON.stringify(messages)).toBe(snapshot);
  });
});
