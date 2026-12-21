/**
 * Errors thrown by `@johnhenry/aimatey-interactions/mcp` for developer or
 * integration mistakes. What an MCP caller gets wrong is never thrown: it
 * is a tool result with `isError: true`, and a proposal the engine turns
 * down is an ordinary `rejected` result.
 *
 * @module
 */

export type McpSurfaceErrorCode =
  /** Bad options to `createInteractionMcpTools` or `createMcpOutbox`. */
  | 'invalid_options'
  /** Bad intent declarations, or a result interaction that does not fit them. */
  | 'invalid_intents'
  /** The engine would not record an outbox result, so the outbox stopped. */
  | 'unrecordable';

export class McpSurfaceError extends Error {
  readonly code: McpSurfaceErrorCode;

  constructor(code: McpSurfaceErrorCode, message: string) {
    super(message);
    this.name = 'McpSurfaceError';
    this.code = code;
  }
}

/** JSON-RPC `Invalid params`: what MCP uses for an unknown tool. */
export const MCP_INVALID_PARAMS = -32602;

/** MCP `Resource not found`. */
export const MCP_RESOURCE_NOT_FOUND = -32002;

/**
 * A request this surface cannot answer (an unknown tool or resource).
 * `code` is the JSON-RPC error code, where MCP SDKs look for it when they
 * turn a thrown error into an error response.
 */
export class McpRequestError extends Error {
  readonly code: number;
  /** JSON-RPC `error.data`, which the SDKs copy to the wire. */
  readonly data?: Readonly<Record<string, unknown>>;

  constructor(code: number, message: string, data?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = 'McpRequestError';
    this.code = code;
    if (data !== undefined) {
      this.data = data;
    }
  }
}
