/**
 * What a server does with the request of a client before a bridge gets it.
 *
 * @module
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * The body of a client without `metadata.principal`. It says who the caller is, and a cache keeps
 * the answers of callers apart by it, so only the server can set it.
 */
export function withoutPrincipal<T>(body: T): T {
  const metadata = isObject(body) ? body.metadata : undefined;
  if (!isObject(metadata) || metadata.principal === undefined) {
    return body;
  }
  const { principal: _principal, ...others } = metadata;
  return { ...body, metadata: others };
}

/**
 * Throw for a `Bridge` of an older `@johnhenry/aimatey-core`, which does not know everything that
 * `providerTools: false` leaves out. npm can install one beside a newer server package. Other
 * objects, such as a bridge for a test, are not checked.
 */
export function checkServerBridge(bridge: unknown, providerTools: boolean): void {
  if (
    !providerTools &&
    isObject(bridge) &&
    typeof bridge.enrichRequest === 'function' &&
    bridge.checksClientFields !== true
  ) {
    throw new Error(
      'The bridge is from an older version of @johnhenry/aimatey-core, which sends fields of the ' +
        'client that are up to you. Update @johnhenry/aimatey-core, or set `providerTools: true` ' +
        'to send all fields.'
    );
  }
}
