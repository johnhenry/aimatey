/**
 * CORS Handler
 *
 * Handles Cross-Origin Resource Sharing (CORS) for HTTP requests.
 *
 * @module
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { allowsEveryOrigin, isAllowedOrigin, normalizeOrigins } from '@johnhenry/aimatey-utils';
import type { CORSOptions } from './types.js';

/**
 * Default CORS options
 */
const DEFAULT_CORS_OPTIONS: Required<CORSOptions> = {
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: [],
  credentials: true,
  maxAge: 86400, // 24 hours
};

const join = (value: string | string[]): string =>
  Array.isArray(value) ? value.join(', ') : value;

/**
 * Normalize CORS options. Null, without CORS, for `false` and undefined; `true` allows
 * every origin.
 */
export function normalizeCORSOptions(
  options: boolean | CORSOptions | undefined
): Required<CORSOptions> | null {
  if (!options) {
    return null;
  }

  if (options === true) {
    return DEFAULT_CORS_OPTIONS;
  }

  const origin = normalizeOrigins(options.origin ?? DEFAULT_CORS_OPTIONS.origin);
  return {
    origin: allowsEveryOrigin(origin) ? '*' : origin,
    methods: options.methods ?? DEFAULT_CORS_OPTIONS.methods,
    allowedHeaders: options.allowedHeaders ?? DEFAULT_CORS_OPTIONS.allowedHeaders,
    exposedHeaders: options.exposedHeaders ?? DEFAULT_CORS_OPTIONS.exposedHeaders,
    credentials: options.credentials ?? DEFAULT_CORS_OPTIONS.credentials,
    maxAge: options.maxAge ?? DEFAULT_CORS_OPTIONS.maxAge,
  };
}

/**
 * The CORS headers of an answer to a page of `origin`.
 *
 * @param vary The `Vary` header that the answer already has
 */
export function corsHeaders(
  options: Required<CORSOptions>,
  origin: string | undefined,
  vary?: string
): Array<[string, string]> {
  const headers: Array<[string, string]> = [];
  const every = allowsEveryOrigin(options.origin);

  if (!every) {
    // Also without a match, so that a cache does not give this answer to another origin.
    const names = vary?.toLowerCase().split(/\s*,\s*/) ?? [];
    if (!names.includes('origin') && !names.includes('*')) {
      headers.push(['Vary', vary ? `${vary}, Origin` : 'Origin']);
    }
    if (!origin || !isAllowedOrigin(origin, options.origin)) {
      return headers;
    }
  }

  headers.push(['Access-Control-Allow-Origin', every ? '*' : origin!]);
  // Never for origins that every website can have.
  if (options.credentials && !every && origin !== 'null') {
    headers.push(['Access-Control-Allow-Credentials', 'true']);
  }
  if (options.exposedHeaders.length > 0) {
    headers.push(['Access-Control-Expose-Headers', join(options.exposedHeaders)]);
  }
  return headers;
}

/** The further headers of an answer to a preflight request. */
export function preflightHeaders(
  options: Required<CORSOptions>,
  requestedHeaders: string | undefined
): Array<[string, string]> {
  return [
    ['Access-Control-Allow-Methods', join(options.methods)],
    ['Access-Control-Allow-Headers', requestedHeaders || join(options.allowedHeaders)],
    ['Access-Control-Max-Age', String(options.maxAge)],
  ];
}

const varyOf = (res: ServerResponse): string | undefined => {
  const vary = res.getHeader?.('Vary');
  return vary === undefined ? undefined : join(vary as string | string[]);
};

/**
 * Handle CORS headers
 */
export function handleCORS(
  req: IncomingMessage,
  res: ServerResponse,
  options: Required<CORSOptions>
): boolean {
  const { origin } = req.headers;

  // Requests without an origin are not from another website, or cannot read the answer
  if (origin && !isAllowedOrigin(origin, options.origin)) {
    return false;
  }

  for (const [name, value] of corsHeaders(options, origin, varyOf(res))) {
    res.setHeader(name, value);
  }

  return true;
}

/**
 * Handle CORS preflight (OPTIONS) request
 */
export function handlePreflight(
  req: IncomingMessage,
  res: ServerResponse,
  options: Required<CORSOptions>
): void {
  if (!handleCORS(req, res, options)) {
    res.statusCode = 403;
    res.end('Origin not allowed');
    return;
  }

  for (const [name, value] of preflightHeaders(
    options,
    req.headers['access-control-request-headers']
  )) {
    res.setHeader(name, value);
  }

  // Send successful preflight response
  res.statusCode = 204;
  res.end();
}

/**
 * Check if request is a CORS preflight request
 */
export function isPreflight(req: IncomingMessage): boolean {
  return (
    req.method === 'OPTIONS' &&
    !!req.headers.origin &&
    !!req.headers['access-control-request-method']
  );
}
