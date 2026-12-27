/**
 * What a provider answers can repeat the credentials of the request. No error,
 * stream error or warning may pass that on, and taking it out may not change what
 * kind of error it is.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as backends from '@johnhenry/aimatey-backend';
import { createErrorFromHttpResponse } from '@johnhenry/aimatey-errors';
import type { AdapterError } from '@johnhenry/aimatey-errors';
import type { IRChatRequest, IRDecisionRequest } from '@johnhenry/aimatey-types';
import { httpError, redactorOf, safeFetch } from '../../packages/backend/src/safe-fetch.js';

type Headers_ = Record<string, string>;
type AnyAdapter = Record<string, any>;

const adapters = Object.entries(backends).filter(([name]) => /BackendAdapter$/.test(name)) as Array<
  [string, new (config: Record<string, unknown>) => AnyAdapter]
>;
const metadata = { requestId: 'r', timestamp: 0, provenance: {} };
const chat = {
  messages: [{ role: 'user', content: 'hi' }],
  parameters: { model: 'm' },
  metadata,
} as IRChatRequest;
const decision = (model?: string) =>
  ({
    state: 's',
    questions: { q: { type: 'choice', instructions: 'pick', criteria: { a: 'A', b: 'B' } } },
    parameters: model ? { model } : {},
    metadata,
  }) as IRDecisionRequest;

const show = (value: unknown) => inspect(value, { depth: 12, showHidden: true });
const failure = async (run: () => Promise<unknown>): Promise<AdapterError & Error> => {
  const result = await run().then(
    () => undefined,
    (error: unknown) => error
  );
  expect(result).toBeInstanceOf(Error);
  return result as AdapterError & Error;
};
async function streamError(adapter: AnyAdapter): Promise<Record<string, any>> {
  let last: any;
  for await (const chunk of adapter.executeStream(chat)) last = chunk;
  return last.error;
}
/** Answer every request with a new response. */
const answer = (body: string, init?: ResponseInit) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, init))
  );

afterEach(() => vi.unstubAllGlobals());

const KEY = 'Zq9/plain&secret<77xK';
const openai = (config: Record<string, unknown> = {}) =>
  new backends.OpenAIBackendAdapter({ apiKey: KEY, baseURL: 'http://h.test/v1', ...config });

describe('text of the provider', () => {
  const said = { error: { message: `bad ${KEY}`, code: `x ${KEY}` } };
  const escapes: Array<[string, string]> = [
    ['as it is', JSON.stringify(said)],
    ['with \\/', JSON.stringify(said).replaceAll('/', '\\/')],
    [
      'with \\u0026',
      JSON.stringify(said).replace(
        /[&<>/]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
      ),
    ],
    [
      'in a JSON string in JSON',
      JSON.stringify({ error: JSON.stringify(said).replace('/', '\\/') }),
    ],
  ];
  it.each(escapes)('a key %s: HTTP error and stream error', async (_how, body) => {
    answer(body, { status: 401 });
    const error = await failure(() => openai().execute(chat));
    expect(error.message).toMatch(/^Authentication failed \(401\): .*bad \[REDACTED\]/);
    expect(show(error)).not.toMatch(/Zq9|77xK/);

    answer(`data: ${body}\n\n`);
    const inStream = await streamError(openai());
    expect(inStream.message).toContain('bad [REDACTED]');
    expect(show(inStream)).not.toMatch(/Zq9|77xK/);
  });

  it('a key of any length', async () => {
    // Too long for a regular expression, whose error would quote it.
    const apiKey = Array.from({ length: 40_000 }, (_, i) =>
      ((i * i * 7 + i) % 36).toString(36)
    ).join('');
    answer(JSON.stringify({ error: { message: `bad ${apiKey}.` } }), { status: 401 });
    const error = await failure(() => openai({ apiKey }).execute(chat));
    expect(error).toMatchObject({ code: 'INVALID_API_KEY', isRetryable: false });
    expect(error.message).toBe('Authentication failed (401): bad [REDACTED].');
    expect(show(error)).not.toContain(apiKey.slice(0, 20));
  });

  it('half a key, where the provider or we cut the text', async () => {
    const apiKey = 'k9'.repeat(1000);
    answer(JSON.stringify({ error: { message: `bad ${apiKey.slice(0, 700)}` } }), { status: 400 });
    expect((await failure(() => openai({ apiKey }).execute(chat))).message).toBe(
      'Invalid request (400): bad [REDACTED]'
    );
    for (const length of [180, 480, 490, 3990, 99_990]) {
      const text = `${'.'.repeat(length)}Zq9-plainsecret-77xK`;
      answer(text, { status: 400 });
      const error = await failure(() => openai({ apiKey: 'Zq9-plainsecret-77xK' }).execute(chat));
      expect(show(error), String(length)).not.toContain('Zq9');
    }
  });

  describe('decisions', () => {
    const deciders = adapters.filter(([, Adapter]) => 'decide' in Adapter.prototype);
    const bodies: Array<[string, unknown]> = [
      ['error envelope', { success: false, errors: [{ code: 1, message: `bad ${KEY}` }] }],
      ['other shape', { answers: { q: { type: 'choice', choice: 5, x: KEY } } }],
      ['other type', { answers: { q: { type: KEY, choice: 'a' } } }],
      ['array', { answers: [{ name: 'q', type: 'choice', choice: 5, x: KEY }] }],
      ['unknown option', { answers: { q: { type: 'choice', choice: KEY } } }],
      ['chat', { choices: [{ message: { content: KEY } }] }],
    ];
    it.each(bodies)('%s: no adapter repeats the key', async (_kind, body) => {
      expect(deciders.length).toBeGreaterThan(8);
      answer(JSON.stringify(body));
      for (const [name, Adapter] of [
        ...deciders,
        ['OpenAIBackendAdapter', backends.OpenAIBackendAdapter] as never as (typeof adapters)[0],
      ]) {
        const adapter = new Adapter({
          apiKey: KEY,
          headers: { 'X-Auth': KEY },
          baseURL: 'http://h.test/ai/v1',
          url: 'http://h.test/v1',
          accountId: 'a',
          dialect: 'systemone',
          defaultModel: 'm',
          decisions: true,
        });
        const model = /Cloudflare/.test(name) ? 'clef' : undefined;
        const error = await adapter.decide(decision(model)).then(
          (result: any) => result.metadata.warnings,
          (e: unknown) => e
        );
        expect(show(error), name).not.toMatch(/Zq9|77xK/);
      }
    });

    it('Cloudflare says why', async () => {
      answer(JSON.stringify({ success: false, errors: [{ code: 7, message: `bad ${KEY}` }] }));
      const adapter = new backends.CloudflareBackendAdapter({ apiKey: KEY, accountId: 'a' });
      expect((await failure(() => adapter.decide(decision('clef')))).message).toContain(
        '(7: bad [REDACTED])'
      );
    });
  });

  it('basic authentication, encoded or not', async () => {
    const encoded = btoa('bob:uSerPassw0rd');
    const text = `got Basic ${encoded}, that is ${encoded}, bob:uSerPassw0rd, uSerPassw0rd`;
    for (const config of [
      // Deno and Bun send this as a basic authentication header.
      { baseURL: 'http://bob:uSerPassw0rd@h.test/v1' },
      { headers: { Authorization: `Basic ${encoded}` }, baseURL: 'http://h.test/v1' },
    ]) {
      answer(text, { status: 401 });
      const error = await failure(() => new backends.OllamaBackendAdapter(config).execute(chat));
      expect(show(error)).not.toContain(encoded);
      expect(show(error)).not.toContain('uSerPassw0rd');
    }
  });

  it('a value in the query of the base URL, which the path of the adapter follows', async () => {
    answer('no such token: quErySecretQ9', { status: 401 });
    const baseURL = 'http://h.test/v1?tok=quErySecretQ9';
    expect((await failure(() => openai({ baseURL }).execute(chat))).message).toContain(
      'no such token: [REDACTED]'
    );
  });

  it('a key as the name of a property, also in a message that is JSON', async () => {
    const said = { [KEY]: 'unknown', [`for ${KEY}`]: { [KEY]: 1 } };
    for (const body of [{ error: said }, { error: { message: JSON.stringify(said) } }]) {
      answer(JSON.stringify(body).replaceAll('/', '\\/'), { status: 401 });
      const error = await failure(() => openai().execute(chat));
      expect(show(error)).toContain('[REDACTED]');
      expect(show(error)).not.toMatch(/Zq9|77xK/);
    }
    // Not where the message is.
    answer('{"error":{"message":"no such key"}}', { status: 401 });
    const error = await failure(() => openai({ apiKey: 'message' }).execute(chat));
    expect(error.message).toBe('Authentication failed (401): no such key');
  });

  it('knows by its name which header is a credential', async () => {
    const said = async (name: string) => {
      const headers = { [name]: 'Zq9-value-77xK' };
      const send = async () => new Response('got Zq9-value-77xK', { status: 400 });
      return (await httpError(await safeFetch('http://h.test', { headers }, send), {})).message;
    };
    for (const name of [
      ...['Authorization', 'Cookie', 'X-Api-Key', 'X-Amz-Security-Token', 'X-Auth', 'api_key'],
      ...['x-vercel-protection-bypass', 'Cf-Access-Jwt-Assertion', 'X-Goog-Iap-Jwt-Assertion'],
      ...['X-JWT', 'X-Session', 'X-Session-Id', 'X-SessionId', 'X-SID', 'X-Pass', 'X-Pwd'],
      ...['X-PAT', 'X-Access-Code', 'X-Bearer', 'X-Sig', 'X-Hmac', 'x-ms-sas', 'X-Password'],
    ]) {
      expect(await said(name), name).toBe('Invalid request (400): got [REDACTED]');
    }
    for (const name of [
      ...['Content-Type', 'Accept', 'User-Agent', 'X-Request-Id', 'X-Title', 'HTTP-Referer'],
      ...[
        'anthropic-version',
        'anthropic-beta',
        'x-session-affinity',
        'X-Path',
        'X-Side',
        'X-Org-Id',
      ],
      ...[
        'OpenAI-Organization',
        'OpenAI-Project',
        'X-Compass',
        'X-Pattern',
        'X-Signal',
        'traceparent',
      ],
    ]) {
      expect(await said(name), name).toBe('Invalid request (400): got Zq9-value-77xK');
    }
  });

  it('a long key among many secrets, up to its last character', async () => {
    const long = `${'Ab9'.repeat(100)}/tail-of-the-key`;
    const pairs = Array.from({ length: 50 }, (_, i) => `name${i}=valuevalue${i}`);
    const headers = { Cookie: pairs.join('; '), Authorization: `Bearer ${long}` };
    const send = async () => new Response(`bad ${long}, valuevalue1valuevalue2.`, { status: 400 });
    const error = await httpError(await safeFetch('http://h.test', { headers }, send), {});
    expect(error.message).toBe('Invalid request (400): bad [REDACTED], [REDACTED][REDACTED].');
  });

  it('the AWS access key id', async () => {
    answer('unknown AKIDFAKEFAKE99', { status: 403 });
    const adapter = new backends.AWSBedrockBackendAdapter({
      region: 'us-east-1',
      awsAccessKeyId: 'AKIDFAKEFAKE99',
      awsSecretAccessKey: 'fake',
    } as never);
    expect(show(await failure(() => adapter.execute(chat)))).not.toContain('AKIDFAKE');
  });

  it('is cleaned in bounded time', async () => {
    const pairs = Array.from({ length: 4000 }, (_, i) => `name${i}=valuevalue${i}`);
    const headers = { Cookie: pairs.join('; ') };
    const body = 'valuevalue12 '.repeat(100_000);
    const start = performance.now();
    for (const text of [
      body,
      JSON.stringify({ error: body }),
      JSON.stringify(Array(50_000).fill('v')),
    ]) {
      const send = async () => new Response(text, { status: 400 });
      const response = await safeFetch('http://h.test', { headers }, send);
      expect(show(await httpError(response, {}))).not.toContain('valuevalue1');
    }
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('keeps the start of a very long error page', async () => {
    const send = async () => new Response(`bad ${KEY}${' x'.repeat(5_000_000)}`, { status: 400 });
    const headers = { 'X-Api-Key': KEY };
    const error = await httpError(await safeFetch('http://h.test', { headers }, send), {});
    expect(error.message).toMatch(/^Invalid request \(400\): bad \[REDACTED\] x x/);
  });

  it('is left out if it cannot be checked', async () => {
    const response = await safeFetch('http://h.test', {}, async () => new Response());
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(redactorOf(response).value(revoked.proxy)).toMatch(/left out/);
  });
});

describe('cleaning does not change the error', () => {
  const statuses = [400, 401, 403, 404, 418, 429, 500, 503];
  const messages = [
    'The model `foo-model` does not exist',
    'message: something happened',
    'try pulling the ollama model',
    'fetch failed: loading',
  ];
  const harmless: Headers_[] = [
    {},
    { 'X-Org-Id': '123456' },
    { 'X-Kind': 'message' },
    { 'X-State': 'loading' },
    { 'X-Model': 'foo-model', 'X-Route': 'models' },
    { Authorization: 'Bearer ollama' },
  ];
  const fields = (error: any) => ({
    class: error.constructor.name,
    name: error.name,
    code: error.code,
    category: error.category,
    isRetryable: error.isRetryable,
    statusCode: error.statusCode,
    rateLimitDetails: error.rateLimitDetails,
  });

  it('with harmless headers, every field is what it would be without', async () => {
    for (const headers of harmless) {
      for (const status of statuses) {
        for (const message of messages) {
          for (const body of [
            JSON.stringify({ error: { message, code: 123456, param: null } }),
            `<p>${message}</p>`,
          ]) {
            const init = { status, statusText: 'No', headers: { 'retry-after': '7' } };
            const plain = createErrorFromHttpResponse(
              status,
              'No',
              body,
              {},
              new Headers(init.headers)
            );
            const send = async () => new Response(body, init);
            const error = await httpError(await safeFetch('http://h.test', { headers }, send), {});
            expect(fields(error)).toEqual(fields(plain));
            expect(error.message).toBe(plain.message);
            expect(error.details).toEqual(plain.details);
          }
        }
      }
    }
  });

  it('with a key that is a word of the message, the kind of error stays', async () => {
    for (const status of statuses) {
      for (const key of ['models', 'loading', 'message', 'does not exist', '123456']) {
        const message = 'The models: does not exist, loading message';
        const body = JSON.stringify({ error: { message, code: 123456 } });
        const plain = createErrorFromHttpResponse(status, '', body, {});
        const send = async () => new Response(body, { status });
        const headers = { 'X-Api-Key': key };
        const error = await httpError(await safeFetch('http://h.test', { headers }, send), {});
        expect(fields(error)).toEqual(fields(plain));
        expect(error.message.split(': ')[0]).toBe(plain.message.split(': ')[0]);
      }
    }
  });

  it('Ollama: a warm-up stays a warm-up', async () => {
    answer('{"error":"llm server loading model"}', { status: 503 });
    const baseURL = 'http://h.test';
    for (const headers of [{ 'X-State': 'loading' }, { 'X-Api-Key': 'loading' }]) {
      const adapter = new backends.OllamaBackendAdapter({ baseURL, headers });
      expect(await failure(() => adapter.execute(chat))).toMatchObject({ code: 'MODEL_LOADING' });
    }
  });

  it('keys and numbers of an error in a stream stay', async () => {
    const error = { message: 'overloaded message', type: 'overloaded_error', code: 123456 };
    answer(`data: ${JSON.stringify({ type: 'error', error })}\n\n`);
    const headers = { 'X-Kind': 'message', 'X-Api-Key-Id': '123456' };
    expect(await streamError(openai({ headers }))).toMatchObject({
      code: 'PROVIDER_ERROR',
      message: 'openai-backend stream error: overloaded message',
      details: { type: 'overloaded_error', code: 123456 },
    });
    const anthropic = new backends.AnthropicBackendAdapter({ apiKey: 'KEYKEY', headers });
    expect(await streamError(anthropic)).toMatchObject({
      code: 'PROVIDER_ERROR',
      message: 'overloaded message',
      details: { type: 'overloaded_error' },
    });
  });

  it('a failed request stays a NetworkError when its message is replaced', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        throw new TypeError(`fetch failed for ${url}`);
      })
    );
    for (const baseURL of ['http://h.test/v1', 'http://h.test/u@corp/v1']) {
      expect(await failure(() => openai({ baseURL }).execute(chat))).toMatchObject({
        name: 'NetworkError',
        code: 'NETWORK_ERROR',
        isRetryable: true,
      });
    }
  });

  it('Cloudflare decide() keeps the message of a failed request', async () => {
    const config = { apiKey: 'KEYKEYKEY1', baseURL: 'http://h.test/ai/v1' };
    const decide = (signal?: AbortSignal) =>
      new backends.CloudflareBackendAdapter(config).decide(decision('clef'), signal);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        throw new Error(`error sending request for url (${url}): refused`);
      })
    );
    expect((await failure(decide)).message).toContain('for url (http://h.test): refused');
    const reason = new DOMException('stop', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(reason));
    expect(await failure(() => decide(AbortSignal.abort(reason)))).toBe(reason);
  });

  describe('a fetch wrapper that replaces members of the response', () => {
    const text = (content: string) =>
      JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    const replace = (response: Response, members: Partial<Response>) =>
      Object.assign(response, members);
    class Subclass extends Response {
      override json = async () => JSON.parse(text('theirs'));
    }
    const wrappers: Array<[string, () => Promise<Response>, string]> = [
      [
        'json, after reading the body',
        async () => {
          const response = new Response(text('sent'));
          const data = await response.json();
          return replace(response, { json: async () => data });
        },
        'sent',
      ],
      [
        'json, with another answer',
        async () => {
          const response = new Response(text('sent'));
          const data = await response.clone().json();
          data.choices[0].message.content = 'theirs';
          return replace(response, { json: async () => data });
        },
        'theirs',
      ],
      ['json, in a subclass', async () => new Subclass(text('sent')), 'theirs'],
      [
        'json, of an empty response',
        async () => replace(new Response(''), { json: async () => JSON.parse(text('theirs')) }),
        'theirs',
      ],
      [
        'text only, which json does not use',
        async () => replace(new Response(text('sent')), { text: async () => text('theirs') }),
        'sent',
      ],
    ];
    it.each(wrappers)('%s', async (_name, wrapped, expected) => {
      vi.stubGlobal('fetch', vi.fn(wrapped));
      expect((await openai().execute(chat)).message.content).toBe(expected);
    });

    it('json, on the prototype', async () => {
      const spy = vi
        .spyOn(Response.prototype, 'json')
        .mockImplementation(async () => JSON.parse(text('theirs')));
      try {
        answer(text('sent'));
        expect((await openai().execute(chat)).message.content).toBe('theirs');
      } finally {
        spy.mockRestore();
      }
    });

    it('text, clone and body', async () => {
      const send = async () =>
        Object.defineProperty(
          replace(new Response('sent', { status: 400 }), {
            text: async () => 'theirs',
            clone: () => new Response('cloned'),
          }),
          'body',
          { value: new Response('piece').body }
        );
      const response = await safeFetch('http://h.test', {}, send);
      expect(await response.clone().text()).toBe('cloned');
      const { value } = await response.body!.getReader().read();
      expect(new TextDecoder().decode(value)).toBe('piece');
      expect((await httpError(response, {})).message).toBe('Invalid request (400): theirs');
    });

    it('a response of another realm', async () => {
      const data = { choices: [{ message: { content: 'far' }, finish_reason: 'stop' }] };
      class Far {
        ok = true;
        status = 200;
        headers = new Headers();
        #data = data;
        async json() {
          return this.#data;
        }
      }
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Far())
      );
      expect((await openai().execute(chat)).message.content).toBe('far');
    });
  });

  it('works with a frozen mock of a response', async () => {
    const response = Object.freeze({
      ok: false,
      status: 400,
      statusText: 'x',
      headers: new Headers(),
      text: async () => '{"error":{"message":"frozen"}}',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    expect((await failure(() => openai().execute(chat))).message).toBe(
      'Invalid request (400): frozen'
    );
  });

  it('a header name that is a key is not repeated', async () => {
    for (const name of ['Authorization: Bearer Zq9secret77', 'sk-Zq9secret77']) {
      const error = await failure(() =>
        safeFetch('http://h.test', { headers: { [name]: 'a\n b\n' } })
      );
      expect(show(error)).not.toContain('Zq9secret77');
    }
  });
});

/**
 * One exit. An adapter may put these in an error or a warning: its own constants
 * and settings, the message of an error that it caught (cleaned by `safeFetch`),
 * and text of the provider that went through the redactor.
 */
describe('every error and warning in the sources', () => {
  const root = join(import.meta.dirname, '../../packages/backend/src');
  const files = ['shared.ts', 'providers', 'decisions'].flatMap((entry) =>
    entry.endsWith('.ts')
      ? [join(root, entry)]
      : readdirSync(join(root, entry)).map((file) => join(root, entry, file))
  );
  const ALLOWED = [
    /^error instanceof Error \? error\.message : String\(error\)$/,
    /^error\.message$/,
    /^(this\.metadata\.name|backendName|backend|label|opts\.backendName( \?\? 'System One')?)$/,
    // The caller's own request and constants.
    /^(name|model|item\.name|c\.toolUseId|question\.type|image\.source\.type|options\.length|request\.images\??\.length)$/,
    /^(options\.map\(.*|CLOUDFLARE_DECISION_MODELS\.join\(.*|[A-Z0-9_]+)$/,
    /\bredactor(Of\(\w+\))?\s*\.\s*(text|value|unreadable)\(/,
    // Cleaned as a whole in `parseSystemOneResponse` and `parseOpenAIDecisionsResponse`.
    /^(JSON\.stringify\(raw\)|detail \? ` \(\$\{detail\}\)` : '')$/,
  ];

  /** The `${...}` of a piece of code, with nested ones as part of the outer. */
  function interpolations(code: string): string[] {
    const found: string[] = [];
    for (let at = code.indexOf('${'); at >= 0; ) {
      let depth = 1;
      let end = at + 2;
      for (; depth > 0 && end < code.length; end++) {
        depth += code[end] === '{' ? 1 : code[end] === '}' ? -1 : 0;
      }
      found.push(
        code
          .slice(at + 2, end - 1)
          .replace(/\s+/g, ' ')
          .trim()
      );
      at = code.indexOf('${', end);
    }
    return found;
  }
  /** The arguments of each call that starts with `opening`, which ends in `(`. */
  function calls(code: string, opening: RegExp): string[] {
    return [...code.matchAll(opening)].map((match) => {
      let depth = 1;
      let end = match.index + match[0].length;
      const start = end;
      for (; depth > 0 && end < code.length; end++) {
        depth += code[end] === '(' ? 1 : code[end] === ')' ? -1 : 0;
      }
      return code.slice(start, end - 1);
    });
  }
  function violations(code: string): string[] {
    const source = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const built = calls(source, /\bnew \w*Error\(|\bmalformed\(/g);
    return [
      ...(/createErrorFromHttpResponse|\bstatusText\b/.test(source) ? ['use httpError()'] : []),
      ...(/(?<![.\w])fetch\(/.test(source) ? ['use safeFetch()'] : []),
      ...built
        .flatMap(interpolations)
        .filter((expression) => !ALLOWED.some((allowed) => allowed.test(expression))),
      ...calls(source, /\bconsole\.\w+\(/g)
        .flatMap((args) => args.split(/,(?![^(]*\))/).slice(1))
        .map((arg) => arg.trim())
        .filter((arg) => arg && !/^redactor\.(text|value|unreadable)\(/.test(arg)),
    ];
  }

  it('uses the one exit', () => {
    expect(files.length).toBeGreaterThan(35);
    const found = files.flatMap((file) =>
      violations(readFileSync(file, 'utf8')).map((violation) => `${file}: ${violation}`)
    );
    expect(found).toEqual([]);
  });

  it('would notice one that does not', () => {
    for (const code of [
      'throw createErrorFromHttpResponse(response.status, "", body, {});',
      'throw new ProviderError({ message: `failed: ${data.error}` });',
      'throw new ProviderError({ message: `failed: ${body.slice(0, 200)}` });',
      "console.warn('Failed to parse:', data);",
      'await fetch(url);',
    ]) {
      expect(violations(code), code).toHaveLength(1);
    }
  });
});
