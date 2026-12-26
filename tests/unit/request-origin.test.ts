/**
 * Which requests of web pages a server answers.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  checkRequestOrigin,
  createRequestGuard,
  isAllowedHost,
  isAllowedOrigin,
  normalizeHosts,
  normalizeOrigins,
  originNotAllowedMessage,
} from '@johnhenry/aimatey-utils';

type Case = [what: string, headers: Record<string, string>, allowed: boolean];

const APP = 'https://app.example.com';

describe('checkRequestOrigin', () => {
  it.each<Case>([
    // Not from a web page
    ['curl, an SDK, another server', { host: 'api.example.com' }, true],
    ['no headers at all', {}, true],
    ['the address bar', { host: 'localhost:3000', 'sec-fetch-site': 'none' }, true],

    // The server's own pages
    ['its own page', { host: 'localhost:3000', origin: 'http://localhost:3000' }, true],
    [
      'a default port in one of them',
      { host: 'example.com:443', origin: 'https://example.com' },
      true,
    ],
    ['another case of the name', { host: 'Example.com', origin: 'https://example.com' }, true],
    ['HTTP/2 in Node', { ':authority': 'example.com', origin: 'https://example.com' }, true],
    [
      'its own page behind a proxy that changes Host',
      { host: '10.0.0.5:8080', origin: 'https://example.com', 'sec-fetch-site': 'same-origin' },
      true,
    ],
    [
      'the same without Sec-Fetch-Site',
      { host: '10.0.0.5:8080', origin: 'https://example.com' },
      false,
    ],
    [
      'the same, with a header that any client can set',
      { host: '10.0.0.5:8080', origin: APP, 'x-forwarded-host': 'app.example.com' },
      false,
    ],

    // Other pages
    [
      'another website',
      { host: 'localhost:3000', origin: APP, 'sec-fetch-site': 'cross-site' },
      false,
    ],
    ['another website in an old browser', { host: 'localhost:3000', origin: APP }, false],
    [
      'an image or a link of another website, without Origin',
      { host: 'localhost:3000', 'sec-fetch-site': 'cross-site' },
      false,
    ],
    [
      'another port of localhost',
      { host: 'localhost:3000', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-site' },
      false,
    ],
    [
      'another subdomain',
      { host: 'api.example.com', origin: APP, 'sec-fetch-site': 'same-site' },
      false,
    ],
    [
      'Sec-Fetch-Site wins over a Host that looks the same',
      { host: 'app.example.com', origin: APP, 'sec-fetch-site': 'cross-site' },
      false,
    ],
    ['a file or a sandboxed frame', { host: 'localhost:3000', origin: 'null' }, false],
    [
      'an extension',
      { host: 'localhost:3000', origin: 'chrome-extension://abc', 'sec-fetch-site': 'none' },
      true,
    ],
    ['an extension page without permission', { host: 'x', origin: 'chrome-extension://x' }, false],
    ['an app in a webview (iOS)', { host: 'localhost', origin: 'capacitor://localhost' }, false],
    [
      'an app in a webview (Android)',
      { host: 'localhost:3000', origin: 'http://localhost' },
      false,
    ],
    ['an Origin that is not a URL', { host: 'localhost', origin: 'localhost' }, false],
  ])('%s', (_what, headers, allowed) => {
    expect(checkRequestOrigin({ headers }).allowed).toBe(allowed);
    // Fetch `Headers` do not have the names of HTTP/2.
    if (!headers[':authority']) {
      expect(checkRequestOrigin({ headers: new Headers(headers) }).allowed).toBe(allowed);
    }
  });

  it.each([
    [APP],
    [[APP]],
    [(origin: string) => origin.endsWith('.example.com')],
    ['*'],
    [['https://other.example', '*']],
  ])('allows an origin with %s', (allowed) => {
    const headers = { host: 'x', origin: APP, 'sec-fetch-site': 'cross-site' };
    expect(checkRequestOrigin({ headers }, allowed)).toEqual({ allowed: true, origin: APP });
  });

  it.each([[APP], [[APP]], [(origin: string) => origin === APP], [[]], ['']])(
    'does not allow other origins with %s',
    (allowed) => {
      const headers = { host: 'x', origin: 'https://app.example.com.other.example' };
      expect(checkRequestOrigin({ headers }, allowed).allowed).toBe(false);
    }
  );

  it('takes the host of the URL when there is no Host header', () => {
    const request = new Request('https://example.com/api', { headers: { origin: APP } });
    expect(checkRequestOrigin(request).allowed).toBe(false);
    const own = new Request(`${APP}/api`, { headers: { origin: APP } });
    expect(checkRequestOrigin(own).allowed).toBe(true);
  });
});

describe('normalizeOrigins', () => {
  it('removes a slash at the end', () => {
    expect(normalizeOrigins(`${APP}/`)).toBe(APP);
    expect(normalizeOrigins([`${APP}/`, '*'])).toEqual([APP, '*']);
    expect(normalizeOrigins(undefined)).toBeUndefined();
  });

  it('refuses what would never match', () => {
    expect(() => normalizeOrigins(/x/ as never)).toThrow(TypeError);
    expect(() => normalizeOrigins([/x/] as never)).toThrow(TypeError);
  });
});

describe('normalizeHosts', () => {
  it('accepts names and IP addresses', () => {
    const names = ['my-mac.local', 'ai_proxy', '192.168.1.5', '::1', '[::1]', '::ffff:7f00:1'];
    expect(normalizeHosts([...names, 'My-Mac.local'])).toEqual([...names, 'my-mac.local']);
    expect(normalizeHosts([])).toEqual([]);
    expect(normalizeHosts(undefined)).toBeUndefined();
    expect(normalizeHosts(null)).toBeUndefined();
  });

  it.each([
    ['a string', 'my-mac.local'],
    ['a port', ['my-mac.local:3000']],
    ['a URL', ['http://my-mac.local']],
    ['a path', ['my-mac.local/']],
    ['a pattern', ['*.local']],
    ['a regular expression', [/local/]],
    ['nothing', ['']],
    ['an object', [Object.create(null)]],
  ])('refuses %s', (_what, hosts) => {
    expect(() => normalizeHosts(hosts as never)).toThrow(/allowed host/);
    const settings = { originSetting: String, hostSetting: String };
    expect(() => createRequestGuard({ ...settings, allowedHosts: hosts as never })).toThrow(
      TypeError
    );
  });
});

describe('an origin function that fails', () => {
  it.each([
    ['throws', (origin: string) => new URL(origin).hostname === 'x', 'threw an error: Invalid URL'],
    ['rejects', async (origin: string) => new URL(origin).hostname === 'x', 'returned a promise'],
  ])('is a no when it %s, and is logged once', (_what, allowed, text) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const origin of ['null', 'garbage', 'null']) {
      expect(checkRequestOrigin({ headers: { origin } }, allowed as never).allowed).toBe(false);
    }
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain(text);
    warn.mockRestore();
  });

  it('has no control characters of the client in the log', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    isAllowedOrigin('a\u001b[2J\nb', (origin) => {
      throw new Error(origin);
    });
    expect(warn.mock.calls[0]![0]).toContain('a\\u001b[2J\\u000ab');
    warn.mockRestore();
  });
});

it('isAllowedHost takes the host of the URL when there is no Host header', () => {
  expect(isAllowedHost({ headers: {}, url: 'http://rebound.example/' }, [])).toBe(false);
  expect(isAllowedHost({ headers: {}, url: 'http://localhost:3000/' }, [])).toBe(true);
  expect(isAllowedHost({ headers: {}, url: '/path' }, [])).toBe(true);
});

describe('originNotAllowedMessage', () => {
  const setting = (origin: string) => `use --origin ${origin}`;

  it('says what to set', () => {
    expect(originNotAllowedMessage(APP, setting)).toMatch(/use --origin '\S+'$/);
    expect(originNotAllowedMessage(undefined, setting)).toContain('use --origin');
  });

  it('does not suggest to allow null', () => {
    expect(originNotAllowedMessage('null', setting)).not.toContain('--origin');
  });

  it('has no quotes, control characters or long texts of the client', () => {
    const text = originNotAllowedMessage(`https://a'\u001b[31m\n\`\\${'b'.repeat(5000)}`, setting);
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u001f`\\]/);
    expect(text.match(/'/g)).toHaveLength(4);
    expect(text.length).toBeLessThan(700);
  });
});
