import { afterEach, expect, it, vi } from 'vitest';
import { AnyscaleBackendAdapter } from '@johnhenry/aimatey-backend';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

afterEach(() => vi.restoreAllMocks());

it('AnyscaleBackendAdapter warns once, on the first request, that it is deprecated (#203)', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));
  const request: IRChatRequest = {
    messages: [{ role: 'user', content: 'hi' }],
    metadata: { requestId: 'r', timestamp: 0 },
  };
  const adapter = new AnyscaleBackendAdapter({ apiKey: 'test' });
  adapter.fromIR(request);
  expect(warn).not.toHaveBeenCalled();

  await expect(adapter.execute(request)).rejects.toThrow();
  await expect(adapter.execute(request)).rejects.toThrow();
  for await (const _ of adapter.executeStream(request));
  expect(warn).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining('AnyscaleBackendAdapter is deprecated')
  );
});
