/**
 * An API key with a line break in it (pasted, or read from a file) is refused by
 * the runtime with an error that quotes the whole header value. No adapter may
 * pass that text on in a thrown error, its cause, or a stream error chunk.
 */

import { inspect } from 'node:util';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import type { IRChatRequest } from '@johnhenry/aimatey-types';

const SECRET = 'topsecretvalue';
const BAD_KEY = `first-line\n${SECRET}`;

const adapters = Object.entries(backends).filter(([name]) => /BackendAdapter$/.test(name)) as Array<
  [string, new (config: Record<string, unknown>) => Record<string, any>]
>;

const make = (Adapter: (typeof adapters)[number][1], config: Record<string, unknown> = {}) =>
  new Adapter({
    apiKey: BAD_KEY,
    headers: { 'X-Custom-Auth': BAD_KEY },
    baseURL: 'http://127.0.0.1:9',
    accountId: 'account',
    resourceName: 'resource',
    deploymentId: 'deployment',
    region: 'us-east-1',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'example',
    ...config,
  });

const request = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'some-model' },
  metadata: { requestId: 'r', timestamp: 0, provenance: {} },
} as IRChatRequest;

/** Error text at every level: message, stack, cause and own properties. */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    return inspect(await run(), { depth: 10 });
  } catch (error) {
    return inspect(error, { depth: 10 });
  }
}

async function collect(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const chunks: unknown[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

describe('credentials in transport errors', () => {
  beforeEach(() => {
    // The runtime's own checks of the URL and headers, without a network.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!URL.canParse(url)) throw new TypeError(`Failed to parse URL from ${url}`);
        new Headers(init?.headers);
        throw new TypeError('fetch failed');
      })
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('covers every exported adapter', () => {
    expect(adapters.length).toBeGreaterThan(30);
  });

  it.each(adapters)('%s: execute, executeStream, embed and listModels', async (_name, Adapter) => {
    const chat = await outcome(() => make(Adapter).execute(request));
    expect(chat).not.toContain(SECRET);
    expect(chat).toContain('Error');

    const stream = await outcome(() => collect(make(Adapter).executeStream(request)));
    expect(stream).not.toContain(SECRET);

    const adapter = make(Adapter);
    if (adapter.embed) {
      const embed = await outcome(() =>
        adapter.embed({ input: ['hi'], parameters: { model: 'm' }, metadata: request.metadata })
      );
      expect(embed).not.toContain(SECRET);
    }
    if (adapter.listModels) {
      const models = await outcome(() => adapter.listModels({ forceRefresh: true }));
      expect(models).not.toContain(SECRET);
    }
  });

  it('says which header is wrong', async () => {
    const adapter = new backends.OpenAIBackendAdapter({ apiKey: BAD_KEY });
    await expect(adapter.execute(request)).rejects.toThrow(
      /"Authorization" header cannot be sent.*line break/
    );
  });

  it('does not refuse a key that ends in a line break, which the runtime trims', async () => {
    const adapter = new backends.OpenAIBackendAdapter({ apiKey: 'key\n' });
    await expect(adapter.execute(request)).rejects.toThrow(/fetch failed/);
  });

  it('leaves the key out when the base URL is malformed', async () => {
    const config = { apiKey: SECRET, headers: {}, baseURL: 'not-a-url' };
    const adapter = make(backends.GeminiBackendAdapter as never, config);
    const text = await outcome(() => adapter.execute(request));
    expect(text).toMatch(/`baseURL` option: it is not a valid HTTP URL/);
    expect(text).not.toContain('not-a-url');
    expect(text).not.toContain(SECRET);
  });

  // What each runtime throws when a request with a good URL cannot connect.
  it.each([
    [
      'Bun',
      (url: string) =>
        Object.assign(new Error('Unable to connect.'), { code: 'ConnectionRefused', path: url }),
    ],
    [
      'Deno',
      (url: string) =>
        new TypeError('fetch failed', {
          cause: new Error(`error sending request for url (${new URL(url).href}): refused`),
        }),
    ],
  ])('leaves the key out when %s cannot connect', async (_runtime, failure) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        throw failure(url);
      })
    );
    // Characters that URLs encode, so the runtime's spelling differs from ours.
    const adapter = make(backends.GeminiBackendAdapter as never, {
      apiKey: `a "<${SECRET}`,
      headers: {},
    });
    for (const run of [
      () => adapter.execute(request),
      () => collect(adapter.executeStream(request)),
      () => adapter.embed({ input: ['hi'], parameters: {}, metadata: request.metadata }),
    ]) {
      const text = await outcome(run);
      expect(text).toMatch(/Unable to connect|fetch failed/);
      expect(text).not.toContain(SECRET);
    }
    const error = await adapter.execute(request).catch((e: Error) => e);
    expect(inspect(error, { depth: 10 })).toMatch(/ConnectionRefused|refused/);
  });

  it.each(adapters)('%s: leaves out a password in the base URL', async (_name, Adapter) => {
    const headers = {};
    for (const host of ['127.0.0.1:9', 'host:99999999']) {
      const config = { apiKey: 'key', headers, baseURL: `http://user:${SECRET}@${host}` };
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          throw new TypeError(
            `Request cannot be constructed from a URL that includes credentials: ${url}`
          );
        })
      );
      expect(await outcome(() => make(Adapter, config).execute(request))).not.toContain(SECRET);
      const adapter = make(Adapter, config);
      if (adapter.listModels) {
        const models = await outcome(() => adapter.listModels({ forceRefresh: true }));
        expect(models).not.toContain(SECRET);
      }
    }
  });

  // The part after a raw `/`, `?` or `#` is not a password to the URL parser, and
  // what comes before it can even be the host.
  describe('a base URL that holds a password in a place we do not expect', () => {
    const PARTS = ['qwerty', 'asdfgh'];
    const separators = ['/', '?', '#', '@', '%', '\\', ':', ' ', '%2F'];
    const forms: Array<[string, (secret: string) => string]> = [
      ['password', (secret) => `http://user:${secret}@127.0.0.1:9/v1`],
      ['password, bad port', (secret) => `http://user:${secret}@host:99999999/v1`],
      ['token', (secret) => `https://${secret}@127.0.0.1:9/v1`],
      ['no scheme', (secret) => `user:${secret}@127.0.0.1:9/v1`],
      ['only slashes', (secret) => `//user:${secret}@127.0.0.1:9/v1`],
      ['one slash', (secret) => `http:/user:${secret}@127.0.0.1:9/v1`],
      ['backslashes', (secret) => `http:\\\\user:${secret}@127.0.0.1:9/v1`],
      ['other scheme', (secret) => `ftp://user:${secret}@127.0.0.1:9/v1`],
      ['query', (secret) => `http://127.0.0.1:9/v1?key=${secret}`],
      ['query, other name', (secret) => `http://127.0.0.1:9/v1?k=${secret}`],
      ['fragment', (secret) => `http://127.0.0.1:9/v1#token=${secret}`],
    ];
    // Node, with the URL as written; Bun; Deno, which quotes a part of it.
    const failures: Array<(url: string) => Error> = [
      (url) => new TypeError(`Failed to parse URL from ${url}`),
      (url) =>
        Object.assign(new Error('Unable to connect.'), {
          path: URL.canParse(url) ? new URL(url).href : url,
        }),
      (url) => {
        const { protocol, host, hostname, pathname, search } = new URL(url);
        const cause = new Error(`for url (${protocol}//${host}${pathname}${search})`);
        return new TypeError('fetch failed', { cause: Object.assign(cause, { hostname }) });
      },
    ];

    // Every adapter and URL: several seconds on a busy machine.
    it.each(forms)(
      '%s',
      async (_form, baseURLFor) => {
        const leaks: string[] = [];
        for (const failure of failures) {
          vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => {
              throw failure(url);
            })
          );
          for (const separator of separators) {
            const baseURL = baseURLFor(PARTS.join(separator));
            for (const [name, Adapter] of adapters) {
              const adapter = make(Adapter, { apiKey: 'key', headers: {}, baseURL });
              const embed = {
                input: ['hi'],
                parameters: { model: 'm' },
                metadata: request.metadata,
              };
              const text = await outcome(() =>
                Promise.all([
                  outcome(() => adapter.execute(request)),
                  outcome(() => collect(adapter.executeStream(request))),
                  outcome(() => adapter.embed?.(embed)),
                  outcome(() => adapter.listModels?.({ forceRefresh: true })),
                ])
              );
              if (PARTS.some((part) => text.toLowerCase().includes(part))) {
                leaks.push(`${name} ${baseURL}`);
              }
            }
          }
        }
        expect(leaks).toEqual([]);
      },
      60_000
    );
  });

  // A format that `redactSecrets` does not know.
  describe('a provider that repeats the key it refuses', () => {
    const answers: Array<[string, () => Response]> = [
      [
        'HTTP error body',
        () => Response.json({ error: { message: `bad ${SECRET}` } }, { status: 401 }),
      ],
      ['status text', () => new Response('{}', { status: 500, statusText: `bad ${SECRET}` })],
      ['body that is not JSON', () => new Response(`bad ${SECRET}`)],
      [
        'error event',
        () =>
          new Response(
            `data: {"type":"error","error":{"type":"x","code":"${SECRET}","message":"bad ${SECRET}"}}\n\n`
          ),
      ],
      ['event that is not JSON', () => new Response(`data: {bad ${SECRET}\n\n`)],
      ['line that is not JSON', () => new Response(`{bad ${SECRET}\n`)],
      ['event without choices', () => new Response(`data: {"x":"${SECRET}"}\n\n`)],
    ];
    it.each(answers)('%s', async (_kind, answer) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => answer())
      );
      const logged: unknown[] = [];
      const warn = vi.spyOn(console, 'warn').mockImplementation((...args) => {
        logged.push(args);
      });
      try {
        for (const [name, Adapter] of adapters) {
          const config = { apiKey: SECRET, headers: { 'X-Custom-Auth': SECRET } };
          const adapter = make(Adapter, config);
          expect(await outcome(() => adapter.execute(request)), name).not.toContain(SECRET);
          // Replicate streams plain text: whatever comes is the model's output.
          if (name !== 'ReplicateBackendAdapter' || !answer().ok) {
            const stream = await outcome(() => collect(adapter.executeStream(request)));
            expect(stream, name).not.toContain(SECRET);
          }
        }
      } finally {
        warn.mockRestore();
      }
      // Half a key is a leak too: V8 quotes a part of text that is not JSON.
      expect(inspect(logged, { depth: 10 })).not.toContain(SECRET.slice(0, 6));
    });
  });

  it('Replicate leaves the key out of the error of a failed prediction', async () => {
    const answer = { status: 'failed', error: `bad ${SECRET}` };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(answer)));
    const adapter = make(backends.ReplicateBackendAdapter as never, {
      apiKey: SECRET,
      headers: {},
    });
    await expect(adapter.execute(request)).rejects.toThrow('failed: bad [REDACTED]');
  });

  it('Gemini sends its key in a header, never in the URL', async () => {
    const send = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', send);
    const adapter = make(backends.GeminiBackendAdapter as never, { apiKey: SECRET, headers: {} });
    await outcome(() => adapter.execute(request));
    await outcome(() => collect(adapter.executeStream(request)));
    await outcome(() =>
      adapter.embed({ input: ['hi'], parameters: {}, metadata: request.metadata })
    );
    await adapter.listModels({ forceRefresh: true });
    await adapter.healthCheck();
    expect(send).toHaveBeenCalledTimes(5);
    for (const [url, init] of send.mock.calls as unknown as Array<[string, RequestInit]>) {
      expect(url).not.toContain(SECRET);
      expect(url).not.toContain('key=');
      expect(new Headers(init.headers).get('x-goog-api-key')).toBe(SECRET);
    }
  });

  it('a custom Gemini key header replaces the configured key', async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', send);
    const headers = { 'X-Goog-Api-Key': 'from-headers' };
    const adapter = make(backends.GeminiBackendAdapter as never, { apiKey: SECRET, headers });
    await outcome(() => adapter.execute(request));
    expect(new Headers(send.mock.calls[0]![1].headers).get('x-goog-api-key')).toBe('from-headers');
  });

  // Bun: `path` when the connection drops, the message when decoding fails.
  describe('a body that fails while it is read', () => {
    const failures: Array<[string, (url: string) => Error]> = [
      [
        'dropped connection',
        (url) => Object.assign(new Error('Socket closed'), { code: 'ECONNRESET', path: url }),
      ],
      ['decoding', (url) => new Error(`Decompression error: ZlibError fetching "${url}"`)],
    ];
    const cases = failures.flatMap(([kind, failure]) =>
      [200, 500].map((status) => [kind, status, failure] as const)
    );
    it.each(cases)('%s, status %i: no adapter quotes the URL', async (_kind, status, failure) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          const body = new ReadableStream({ pull: (c) => c.error(failure(url)) });
          return new Response(body, { status });
        })
      );
      const baseURL = `http://user:${SECRET}@127.0.0.1:9`;
      for (const [name, Adapter] of adapters) {
        const adapter = make(Adapter, { apiKey: 'key', headers: {}, baseURL });
        const embed = { input: ['hi'], parameters: { model: 'm' }, metadata: request.metadata };
        const runs = [
          () => adapter.execute(request),
          () => collect(adapter.executeStream(request)),
          () => adapter.embed?.(embed),
          () => adapter.listModels?.({ forceRefresh: true }),
        ];
        for (const run of runs) {
          expect(await outcome(run), name).not.toContain(SECRET);
        }
      }
    });
  });

  it('passes on an error that quotes no credential unchanged', async () => {
    const failure = new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(failure));
    const adapter = make(backends.GeminiBackendAdapter as never, { apiKey: SECRET, headers: {} });
    await expect(adapter.execute(request)).rejects.toMatchObject({ cause: failure });
  });
});
