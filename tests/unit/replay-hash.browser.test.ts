// @vitest-environment jsdom
/**
 * Replay request hashing in a browser-like environment (#271): the
 * browser-safe entry, loaded under jsdom, must produce the same hash Node
 * does for the same request.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryReplayStore, createReplayBackend } from '@johnhenry/aimatey-testing/replay';
import { PINNED_CHAT_HASH } from './replay-hash.pin.js';

describe('replay hashing under jsdom', () => {
  it('runs in a DOM environment', () => {
    expect(typeof window).toBe('object');
    expect(typeof document).toBe('object');
  });

  it('produces the pinned hash regardless of key order', async () => {
    const backend = createReplayBackend({ store: createMemoryReplayStore() });
    const request = {
      metadata: { timestamp: Date.now(), requestId: crypto.randomUUID() },
      parameters: { temperature: 0, model: 'mock-model' },
      messages: [
        { role: 'system', content: 'You are a gate guard.' },
        { content: [{ type: 'text', text: 'Open the gate.' }], role: 'user' },
      ],
    };
    expect(await backend.hashRequest('chat', request)).toBe(PINNED_CHAT_HASH);
  });
});
