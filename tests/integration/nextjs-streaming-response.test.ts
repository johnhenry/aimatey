/** Which of the two functions for a route of your own fits which stream (#598). */

import { afterEach, expect, it, vi } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { MistralFrontendAdapter, OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { createSSEResponse, createStreamingResponse } from '@johnhenry/aimatey-react-nextjs/server';
import type { BackendAdapter, FrontendAdapter } from '@johnhenry/aimatey-types';

const backend = {
  metadata: { name: 'b', version: '1.0.0', provider: 'b', capabilities: { streaming: true } },
  async *executeStream(request) {
    yield { type: 'start', sequence: 0, metadata: request.metadata };
    yield { type: 'content', sequence: 1, delta: 'Hello', role: 'assistant' };
    yield { type: 'done', sequence: 2, finishReason: 'stop' };
  },
} as unknown as BackendAdapter;

const chat = (frontend: FrontendAdapter): AsyncIterable<any> =>
  new Bridge(frontend, backend).chatStream({
    model: 'm',
    stream: true,
    messages: [{ role: 'user', content: 'x' }],
  } as never);

afterEach(() => void vi.restoreAllMocks());

it('createStreamingResponse() refuses objects, and says what to use', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = createStreamingResponse(chat(new OpenAIFrontendAdapter()));
  await expect(response.text()).rejects.toThrow('createSSEResponse()');
  expect(log).toHaveBeenCalledTimes(1);
});

it('createStreamingResponse() sends the events of a frontend that writes them', async () => {
  const text = await createStreamingResponse(chat(new MistralFrontendAdapter())).text();
  expect(text).toMatch(/^data: \{/);
  expect(text).toContain('Hello');
  expect(text).toMatch(/data: \[DONE\]\n\n$/);
});

it('createStreamingResponse() sends text as it is', async () => {
  async function* texts() {
    yield 'a';
    yield '';
    yield 'b';
  }
  expect(await createStreamingResponse(texts()).text()).toBe('ab');
});

it('createSSEResponse() makes events of the objects', async () => {
  const text = await createSSEResponse(chat(new OpenAIFrontendAdapter())).text();
  expect(text).toContain('"content":"Hello"');
  expect(text).toMatch(/data: \[DONE\]\n\n$/);
});
