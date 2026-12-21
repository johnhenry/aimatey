/**
 * Structural MCP types for `@johnhenry/aimatey-interactions/mcp`.
 *
 * Nothing here is imported from an MCP SDK: the package has no dependency
 * on one. A server or client built with the official SDK, `mcp-query` or a
 * test fake fits these shapes structurally.
 *
 * @module
 */

/**
 * The part of JSON Schema this module writes and checks. Every schema it
 * generates stays inside this subset, and {@link validateSchema} checks a
 * value against exactly these keywords.
 */
export interface JsonSchema {
  readonly type?: JsonSchemaType | readonly JsonSchemaType[];
  readonly description?: string;
  readonly enum?: ReadonlyArray<string | number | boolean | null>;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | JsonSchema;
  readonly propertyNames?: { readonly pattern: string };
  readonly maxProperties?: number;
  readonly items?: JsonSchema;
  readonly maxItems?: number;
}

export type JsonSchemaType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'null';

/** One content block of a tool result. This module only writes `text` blocks. */
export interface McpContentBlock {
  readonly type: string;
  readonly text?: string;
  readonly [key: string]: unknown;
}

/** An MCP `CallToolResult`, as a server returns it and a client receives it. */
export interface McpCallToolResult {
  readonly content?: readonly McpContentBlock[];
  readonly structuredContent?: unknown;
  readonly isError?: boolean;
  /** `"task"` or `"input_required"` on results that are not final. */
  readonly resultType?: string;
  readonly [key: string]: unknown;
}

/** MCP tool annotations (`ToolAnnotations`). All of them are hints. */
export interface McpToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

/** What a tool built by this module always returns. */
export interface InteractionMcpToolResult extends McpCallToolResult {
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }];
  readonly structuredContent: Readonly<Record<string, unknown>>;
  readonly isError: boolean;
}

/**
 * A tool, independent of any transport: the fields of an MCP `Tool` plus
 * the function that answers a call.
 */
export interface InteractionMcpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchema & { readonly type: 'object' };
  readonly outputSchema: JsonSchema & { readonly type: 'object' };
  readonly annotations: McpToolAnnotations;
  /**
   * Answer one call. `args` is untrusted: it is checked against
   * `inputSchema` before the engine sees any of it. `extra` is whatever the
   * transport passes to a request handler (the SDK's `extra` / `ctx`); it is
   * handed to the `authorize` hook untouched. Never throws for anything a
   * caller sent.
   */
  handler(args: unknown, extra?: unknown): Promise<InteractionMcpToolResult>;
}

/** The body of an MCP `resources/read` answer. */
export interface McpReadResourceResult {
  readonly contents: ReadonlyArray<{
    readonly uri: string;
    readonly mimeType: string;
    readonly text: string;
  }>;
}

/** A resource, independent of any transport. */
export interface InteractionMcpResource {
  readonly uri: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: 'application/json';
  read(extra?: unknown): Promise<McpReadResourceResult>;
}

/** What {@link createInteractionMcpTools} returns. */
export interface InteractionMcpSurface {
  readonly tools: readonly InteractionMcpTool[];
  readonly resources: readonly InteractionMcpResource[];
}

/**
 * A tool as an MCP server lists it. Only the fields the outbox reads.
 */
export interface McpToolSchema {
  readonly name: string;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

/**
 * The subset of an MCP client the outbox needs. The same shape as
 * `McpClientLike` in `@johnhenry/aimatey-mcp` (re-declared here because
 * this package has no dependencies): `mcp-query`'s `MCPClient` satisfies
 * it, and so does a five-line wrapper around the official SDK's `Client`.
 */
export interface McpClientLike {
  /** List a server's tools. May be sync or async. */
  listTools(server?: string): Promise<readonly McpToolSchema[]> | readonly McpToolSchema[];
  /** Call a tool by name and return the raw MCP result. */
  callTool(
    name: string,
    args: Record<string, unknown>,
    opts?: { readonly server?: string; readonly signal?: AbortSignal }
  ): Promise<McpCallToolResult>;
}

/**
 * The one method of an MCP server {@link registerInteractionMcp} uses:
 * the low-level `setRequestHandler`. `Server` in `@modelcontextprotocol/server`
 * (v2, keyed by method name) and `Server` in `@modelcontextprotocol/sdk`
 * (v1, keyed by request schema) both have it; `McpServer` exposes the same
 * object as `.server`.
 */
export interface McpServerLike<Key = string> {
  // A method (not a property) so that an SDK server, whose own signature is
  // generic over the key, is assignable.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK's handler types differ per key and per major version
  setRequestHandler(key: Key, handler: (request: any, extra: any) => any): unknown;
}
