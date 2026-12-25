/**
 * What `safeFetch` and `redactFetchError` do to an error, and what they leave alone.
 */

import { inspect } from 'node:util';
import { describe, it, expect, vi } from 'vitest';
import { redactFetchError, safeFetch, safeURL } from '../../packages/backend/src/safe-fetch.js';

const KEY = 'secret/key+value';
const URL_WITH_KEY = `https://user:hunter2!@host.test/v1?alt=sse&key=${KEY}`;
const redact = (error: unknown, url = URL_WITH_KEY, headers?: Record<string, string>) =>
  redactFetchError(error, url, headers) as Error & Record<string, unknown>;
const text = (error: unknown) => inspect(error, { depth: 10, showHidden: true });

describe('redactFetchError', () => {
  it('matches the key or password on its own, and percent-encoded', () => {
    expect(redact(new Error(`bad key ${KEY}.`)).message).toBe('bad key [REDACTED].');
    expect(redact(new Error('hunter2! refused')).message).toBe('[REDACTED] refused');
    expect(redact(new Error(`x ${encodeURIComponent(KEY)}`)).message).toBe('x [REDACTED]');
    expect(redact(new Error(encodeURIComponent(URL_WITH_KEY))).message).not.toMatch(
      /secret|hunter2/
    );
  });

  it('matches a credential sent in a header', () => {
    const headers = { Authorization: 'Bearer abc-123-def', 'Content-Type': 'application/json' };
    const error = new Error('refused abc-123-def for application/json');
    expect(redact(error, 'https://host.test', headers).message).toBe(
      'refused [REDACTED] for application/json'
    );
  });

  it('takes a short value out of the URL only, not out of ordinary text', () => {
    const url = 'https://a:b@host.test/?key=v1';
    const ordinary = new Error('a bad v1 connection');
    expect(redact(ordinary, url)).toBe(ordinary);
    expect(redact(new Error(`a bad v1 connection to ${url}`), url).message).toBe(
      'a bad v1 connection to https://host.test'
    );
  });

  it('keeps what identifies the failure', () => {
    const error = Object.assign(new Error(`connect ${URL_WITH_KEY}`), {
      name: 'ConnectError',
      code: 'ECONNREFUSED',
      errno: -61,
      syscall: 'connect',
      path: URL_WITH_KEY,
    });
    const copy = redact(new TypeError('fetch failed', { cause: error }));
    expect(copy).toBeInstanceOf(TypeError);
    expect(copy.message).toBe('fetch failed');
    expect(copy.cause).toMatchObject({
      name: 'ConnectError',
      code: 'ECONNREFUSED',
      errno: -61,
      syscall: 'connect',
    });
    expect(text(copy)).not.toContain(KEY);
  });

  it('keeps the errors of an AggregateError', () => {
    const error = new AggregateError([new Error(URL_WITH_KEY), new Error('other')], 'all failed');
    const copy = redact(error) as unknown as AggregateError;
    expect(copy).toBeInstanceOf(AggregateError);
    expect(copy.errors.map((e: Error) => e.message)).toEqual(['https://host.test', 'other']);
  });

  it('handles a DOMException, whose message is a getter of its class', () => {
    const copy = redact(new DOMException(`aborted ${URL_WITH_KEY}`, 'AbortError'));
    expect(copy).toBeInstanceOf(DOMException);
    expect(copy.name).toBe('AbortError');
    expect(copy.message).not.toMatch(/secret|hunter2/);
  });

  it('finds a credential at any depth, and in objects of other kinds', () => {
    let deep: Error = new Error(URL_WITH_KEY);
    for (let i = 0; i < 9; i++) deep = new Error('outer', { cause: deep });
    for (const error of [
      deep,
      Object.assign(new Error('x'), { url: new URL(URL_WITH_KEY) }),
      Object.assign(new Error('x'), { data: new Map([['url', URL_WITH_KEY]]) }),
      Object.assign(new Error('x'), { [Symbol('url')]: URL_WITH_KEY }),
      URL_WITH_KEY,
    ]) {
      expect(text(redact(error))).not.toMatch(/secret|hunter2/);
    }
  });

  it('keeps a plain local URL readable', () => {
    const url = 'http://localhost:11434/api/chat';
    const error = Object.assign(new Error(`connect to ${url} failed`), {
      code: 'ECONNREFUSED',
      path: url,
    });
    expect(redact(error, url)).toMatchObject({
      message: 'connect to http://localhost:11434 failed',
      code: 'ECONNREFUSED',
      path: 'http://localhost:11434',
    });
  });

  it('quotes nothing when the host can be a part of the password', () => {
    const error = Object.assign(new Error('getaddrinfo ENOTFOUND tok'), {
      code: 'ENOTFOUND',
      hostname: 'tok',
    });
    const copy = redact(error, 'https://Tok/en@host.test/v1');
    expect(copy.message).toMatch(/details are left out.*`baseURL` option has an "@"/);
    expect(copy.code).toBe('ENOTFOUND');
    expect(text(copy)).not.toMatch(/\btok\b/i);
  });

  it('leaves an unrelated error with many values alone', () => {
    const error = Object.assign(new Error('plain'), {
      status: 503,
      data: Array.from({ length: 20_000 }, (_, i) => `item ${i}`),
    });
    expect(redact(error)).toBe(error);
    const cause = new Error(`failed ${KEY}`);
    const outer = Object.assign(new Error('outer'), { data: error.data, cause });
    expect(text(redact(outer))).not.toContain(KEY);
  });

  it('a getter that throws does not replace the error', () => {
    const throwing = {
      get() {
        throw new Error('getter');
      },
      enumerable: true,
    };
    const plain = Object.defineProperty(new Error('failed'), 'request', throwing);
    expect(redact(plain)).toBe(plain);
    const quoting = Object.defineProperty(new Error(`failed ${KEY}`), 'cause', throwing);
    expect(redact(quoting).message).toBe('failed [REDACTED]');
  });
});

describe('safeFetch', () => {
  it.each([
    ['user:hunter2!@host.test/v1'],
    ['//user:hunter2!@host.test/v1'],
    ['https://user:hunter2!/x@host.test/v1'],
    ['ftp://user:hunter2!@host.test/v1'],
  ])('names the option and quotes nothing when %j cannot be used', async (url) => {
    const send = async () => {
      throw new TypeError(`Failed to parse URL from ${url}`, { cause: { input: url } });
    };
    const error = await safeFetch(url, {}, send).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toMatch(/`baseURL` option: it is not a valid HTTP URL/);
    expect(text(error)).not.toMatch(/hunter2/);
  });

  it('leaves it to fetch which URLs work', async () => {
    // Custom schemes and relative URLs work in app shells, workers and mocks.
    for (const url of ['/api/chat', 'tauri://localhost/api', 'capacitor://localhost/api']) {
      const send = vi.fn(async (_url: unknown) => new Response('{"a":1}'));
      expect(await (await safeFetch(url, {}, send as typeof fetch)).json()).toEqual({ a: 1 });
      expect(send.mock.calls[0]![0]).toBe(url);
    }
  });

  it('safeURL does not quote what it cannot parse', () => {
    expect(() => safeURL('https://user:hunter2!/x@host.test/v1')).toThrow(/`baseURL` option/);
    expect(() => safeURL('')).toThrow(expect.objectContaining({ code: 'ERR_INVALID_URL' }));
    expect(safeURL('https://host.test/v1').host).toBe('host.test');
  });

  it.each([
    ['json', (r: Response) => r.json()],
    ['text', (r: Response) => r.text()],
    ['arrayBuffer', (r: Response) => r.arrayBuffer()],
    ['blob', (r: Response) => r.blob()],
    ['clone', (r: Response) => r.clone().text()],
    ['getReader', (r: Response) => r.body!.getReader().read()],
    ['tee', (r: Response) => r.body!.tee()[1].getReader().read()],
    ['pipeTo', (r: Response) => r.body!.pipeTo(new WritableStream())],
    ['iteration', async (r: Response) => Array.fromAsync(r.body as never)],
  ])('%s: an error while the body is read does not quote the URL', async (_way, consume) => {
    const pull = (c: ReadableStreamDefaultController) => c.error(new Error(URL_WITH_KEY));
    const send = async () => new Response(new ReadableStream({ pull }));
    const error = await consume(await safeFetch(URL_WITH_KEY, {}, send)).catch((e: unknown) => e);
    expect((error as Error).message).toBe('https://host.test');
  });

  it('iterates over the body, and cancels it on an early exit', async () => {
    const send = async () => new Response('part');
    const response = await safeFetch(URL_WITH_KEY, {}, send);
    let read = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      read += new TextDecoder().decode(chunk);
    }
    expect(read).toBe('part');

    const cancel = vi.fn();
    const endless = new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1)), cancel });
    const other = await safeFetch(URL_WITH_KEY, {}, async () => new Response(endless));
    for await (const _ of other.body as unknown as AsyncIterable<Uint8Array>) break;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('returns a response that reads as usual', async () => {
    const get = (body: string) =>
      safeFetch(URL_WITH_KEY, {}, async () => new Response(body, { headers: { 'x-a': '1' } }));
    const response = await get('{"a":1}');
    expect(response.ok).toBe(true);
    expect(response.headers.get('x-a')).toBe('1');
    expect(await response.json()).toEqual({ a: 1 });
    expect(await (await get('text')).text()).toBe('text');

    const reader = (await get('part')).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('part');
    expect((await reader.read()).done).toBe(true);
    reader.releaseLock();
  });

  it('cancels the source through the reader', async () => {
    let cancelled = false;
    const source = new ReadableStream({ cancel: () => void (cancelled = true) });
    const response = await safeFetch(URL_WITH_KEY, {}, async () => new Response(source));
    await response.body!.getReader().cancel();
    expect(cancelled).toBe(true);
  });

  it("passes on the caller's own abort reason", async () => {
    const reason = new Error(`stopped ${KEY}`);
    const controller = new AbortController();
    controller.abort(reason);
    const { signal } = controller;
    const sent = safeFetch(URL_WITH_KEY, { signal }, () => Promise.reject(reason));
    await expect(sent).rejects.toBe(reason);
  });
});
