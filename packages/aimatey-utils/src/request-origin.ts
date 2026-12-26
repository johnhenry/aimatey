/**
 * Which web pages may use a server.
 *
 * A browser sends requests to a server for any page, also to one on localhost. CORS only
 * decides whether the page can read the answer, and simple requests are sent without
 * asking. So a server has to refuse the requests of pages that it does not know.
 *
 * @module
 */

/**
 * `'*'`, one origin, a list of origins, or a function that decides. The function has to
 * return `true`, not a promise.
 */
export type AllowedOrigins = string | readonly string[] | ((origin: string) => boolean);

/** The part of a request that {@link checkRequestOrigin} reads. */
export interface OriginRequest {
  headers: Headers | Readonly<Record<string, string | string[] | undefined>>;
  /** Used for the host when there is no `Host` header. */
  url?: string;
}

/** The result of {@link checkRequestOrigin}. */
export interface OriginCheck {
  allowed: boolean;
  /** The `Origin` header: undefined if there is none, `'null'` for pages without an origin. */
  origin: string | undefined;
}

/** Whether every origin is allowed: `'*'`, also in a list. */
export function allowsEveryOrigin(allowed: AllowedOrigins | undefined): boolean {
  return allowed === '*' || (Array.isArray(allowed) && allowed.includes('*'));
}

/**
 * Check the origins of a setting, and remove a slash at the end, which an `Origin` header
 * never has.
 *
 * @throws TypeError for a value that would never match, such as a regular expression
 */
export function normalizeOrigins<T extends AllowedOrigins | undefined>(allowed: T): T {
  if (allowed === undefined || typeof allowed === 'function') {
    return allowed;
  }
  const clean = (origin: unknown): string => {
    if (typeof origin !== 'string') {
      throw new TypeError(
        `An allowed origin has to be a string such as 'https://app.example.com', or use a function: (origin) => boolean. Got: ${describe(origin)}`
      );
    }
    return origin.replace(/\/$/, '');
  };
  return (Array.isArray(allowed) ? allowed.map(clean) : clean(allowed)) as T;
}

/**
 * Check the names of an `allowedHosts` setting.
 *
 * @throws TypeError for a value that would never match, such as a name with a port
 */
export function normalizeHosts(
  hosts: readonly string[] | null | undefined
): readonly string[] | undefined {
  if (hosts === undefined || hosts === null) {
    return undefined;
  }
  if (!Array.isArray(hosts)) {
    throw new TypeError(
      `The allowed hosts have to be a list such as ['my-mac.local']. Got: ${describe(hosts)}`
    );
  }
  return hosts.map((host: unknown) => {
    // An IPv6 address has more than one colon. All IP addresses are allowed anyway.
    if (
      typeof host !== 'string' ||
      !/^(?:[\w.-]+|\[?[\da-f]*:[\da-f.]*:[\da-f:.]*\]?)$/i.test(host)
    ) {
      throw new TypeError(
        `An allowed host has to be a name without scheme, port or path, such as 'my-mac.local'. Got: ${describe(host)}`
      );
    }
    return host.toLowerCase();
  });
}

/** A value for an error message. `String()` throws for some objects. */
function describe(value: unknown): string {
  return typeof value === 'string' || value instanceof RegExp ? String(value) : typeof value;
}

/** Replace control characters, so that text of a client cannot forge or change a log. */
export function escapeControlCharacters(text: string): string {
  return text.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

/** The origin functions that failed, to log each only once. */
const failed = new WeakSet<object>();

/**
 * Ask the function of the application. The client chooses the origin, for example `null`,
 * so an error in the function must not end the process: it is a no.
 */
function askOriginFunction(allowed: (origin: string) => unknown, origin: string): boolean {
  const report = (problem: string): void => {
    if (!failed.has(allowed)) {
      failed.add(allowed);
      console.warn(
        `The function for the allowed origins ${problem}. So the origin is not allowed.`
      );
    }
  };
  try {
    const answer = allowed(origin);
    // Not just truthy: the promise of an async function would allow every origin.
    if (typeof (answer as PromiseLike<unknown> | null | undefined)?.then === 'function') {
      // One that is rejected and that nobody waits for would end the process.
      Promise.resolve(answer).catch(() => {});
      report('returned a promise, and has to return true or false');
    }
    return answer === true;
  } catch (error) {
    const text = error instanceof Error ? error.message : typeof error;
    report(`threw an error: ${escapeControlCharacters(text).slice(0, 200)}`);
    return false;
  }
}

/**
 * Whether `origin` is one of the allowed origins. A function that throws an error does not
 * allow it.
 */
export function isAllowedOrigin(origin: string, allowed: AllowedOrigins | undefined): boolean {
  if (typeof allowed === 'function') {
    return askOriginFunction(allowed, origin);
  }
  return (
    allowsEveryOrigin(allowed) ||
    allowed === origin ||
    (Array.isArray(allowed) && allowed.includes(origin))
  );
}

function headerOf({ headers }: OriginRequest, name: string): string | undefined {
  const value = headers instanceof Headers ? headers.get(name) : headers[name];
  return (Array.isArray(value) ? value[0] : value) || undefined;
}

/** The host and port under which the client reached the server. */
function hostOf(request: OriginRequest): string | undefined {
  const host =
    headerOf(request, 'host') ??
    // HTTP/2 in Node; `Headers` does not accept the name.
    (request.headers instanceof Headers ? undefined : headerOf(request, ':authority'));
  return host ?? (URL.canParse(request.url ?? '') ? new URL(request.url!).host : undefined);
}

/** Whether `origin` is the origin of the server itself, by the `Host` header. */
function isOwnOrigin(origin: string, request: OriginRequest): boolean {
  try {
    const page = new URL(origin);
    if (page.protocol !== 'http:' && page.protocol !== 'https:') {
      return false;
    }
    // The page's scheme, so that a default port in one of the two does not matter.
    return new URL(`${page.protocol}//${hostOf(request)}`).host === page.host;
  } catch {
    return false;
  }
}

/**
 * Whether the server should answer `request`: it does not come from a web page, it comes
 * from a page of the server itself, or the origin of the page is one of `allowed`.
 *
 * `Sec-Fetch-Site` decides if the browser sent it. It is right behind a reverse proxy too.
 * Browsers send it only to https and localhost, so otherwise `Origin` has to match `Host`.
 * Requests with neither header, such as those of curl, SDKs and other servers, are
 * allowed. `X-Forwarded-Host` is not used, because a client can set it.
 *
 * This is no authentication: any program can leave the headers out.
 *
 * @param request The request, with lower-case header names
 * @param allowed Other origins whose pages may use the server
 */
export function checkRequestOrigin(request: OriginRequest, allowed?: AllowedOrigins): OriginCheck {
  const origin = headerOf(request, 'origin');
  const site = headerOf(request, 'sec-fetch-site');
  const ok =
    allowsEveryOrigin(allowed) ||
    // `none`: the user started it, for example in the address bar. `same-site` is not
    // enough: that is every port of localhost and every subdomain.
    (site
      ? site === 'same-origin' || site === 'none'
      : origin === undefined || isOwnOrigin(origin, request)) ||
    (origin !== undefined && isAllowedOrigin(origin, allowed));
  return { allowed: ok, origin };
}

/**
 * The error text for a request that {@link checkRequestOrigin} does not allow.
 *
 * @param setting How to allow an origin, given the origin as a quoted string
 */
export function originNotAllowedMessage(
  origin: string | undefined,
  setting: (origin: string) => string
): string {
  const start = 'This server does not accept requests from pages of other websites.';
  if (origin === 'null') {
    return (
      `${start} The page has the origin "null", like a page from a file or in a sandboxed frame. ` +
      'Open it from a web server, and allow the origin of that. Do not allow "null": every website can have it.'
    );
  }
  // The header is from the client: only the characters of an origin, and not too many.
  const quoted = `'${(origin ?? 'https://app.example.com').replace(/[^\w.:/[\]-]/g, '').slice(0, 200)}'`;
  return `${start} ${origin ? `To allow ${quoted}` : 'To allow a website'}, ${setting(quoted)}`;
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6 = /^\[[\da-f:.]+\]$/;

/**
 * Whether the client reached the server under a name that it has: `localhost`, any IP
 * address, or one of `allowedHosts`.
 *
 * A website can point a name of its own at 127.0.0.1 or at an address in a private network
 * (DNS rebinding). The browser then takes the server for a part of that website, so
 * {@link checkRequestOrigin} does too. It cannot do that with an IP address.
 */
export function isAllowedHost(request: OriginRequest, allowedHosts: readonly string[]): boolean {
  const name = hostOf(request)?.toLowerCase().replace(/:\d*$/, '');
  return (
    // No browser leaves the host out.
    name === undefined ||
    name === 'localhost' ||
    IPV4.test(name) ||
    IPV6.test(name) ||
    allowedHosts.some((allowed) => allowed.toLowerCase() === name)
  );
}

/** What {@link createRequestGuard} checks and says. */
export interface RequestGuardOptions {
  /** Other origins whose pages may use the server. */
  allowedOrigins?: AllowedOrigins;
  /** Names of the server, see {@link isAllowedHost}. Not checked if undefined. */
  allowedHosts?: readonly string[];
  /** How to allow an origin, given the origin as a quoted string. */
  originSetting: (origin: string) => string;
  /** How to allow a host name, given the name as a quoted string. */
  hostSetting: (host: string) => string;
  /** Called once for each origin or name, for at most 10. @default console.warn */
  warn?: (message: string) => void;
}

/** The answer of a request guard. */
export interface RequestGuardResult {
  origin: string | undefined;
  /** Why the request has to be refused, or undefined if it is allowed. */
  refused: string | undefined;
}

/**
 * Create the check that the servers of aimatey do before they answer a request: the host,
 * if `allowedHosts` is set, and the origin. The browser does not show the answer to a page
 * that is refused, so it also logs the reason.
 */
export function createRequestGuard(
  options: RequestGuardOptions
): (request: OriginRequest, allowedOrigins?: AllowedOrigins) => RequestGuardResult {
  const { originSetting, hostSetting } = options;
  const allowedHosts = normalizeHosts(options.allowedHosts);
  const ownOrigins = normalizeOrigins(options.allowedOrigins);
  const warned = new Set<string>();

  return (request, allowedOrigins = ownOrigins) => {
    const { allowed, origin } = checkRequestOrigin(request, allowedOrigins);
    let refused: string | undefined;
    if (allowedHosts && !isAllowedHost(request, allowedHosts)) {
      const name = hostOf(request)!
        .replace(/:\d*$/, '')
        .replace(/[^\w.:[\]-]/g, '')
        .slice(0, 200);
      refused = `This server does not know the host name '${name}'. If it is a name of the server, ${hostSetting(`'${name}'`)}`;
    } else if (!allowed) {
      refused = originNotAllowedMessage(origin, originSetting);
    }
    if (refused && warned.size < 10 && !warned.has(refused)) {
      warned.add(refused);
      (options.warn ?? console.warn)(refused);
    }
    return { origin, refused };
  };
}
