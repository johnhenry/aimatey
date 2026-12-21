/**
 * Putting the surface on a server: the four MCP request handlers
 * (`tools/list`, `tools/call`, `resources/list`, `resources/read`) as plain
 * functions, and a helper that registers them on anything with the SDK's
 * low-level `setRequestHandler`.
 *
 * @module
 */

import { MCP_INVALID_PARAMS, MCP_RESOURCE_NOT_FOUND, McpRequestError } from './errors.js';
import type {
  InteractionMcpSurface,
  InteractionMcpToolResult,
  JsonSchema,
  McpReadResourceResult,
  McpServerLike,
  McpToolAnnotations,
} from './types.js';

/** The surface as request handlers, one per MCP method. */
export interface InteractionMcpHandlers {
  listTools(): {
    tools: Array<{
      name: string;
      title: string;
      description: string;
      inputSchema: JsonSchema & { readonly type: 'object' };
      outputSchema: JsonSchema & { readonly type: 'object' };
      annotations: McpToolAnnotations;
    }>;
  };
  /** Throws `McpRequestError` (-32602) for a tool this surface does not have. */
  callTool(
    request: { readonly params: { readonly name: string; readonly arguments?: unknown } },
    extra?: unknown
  ): Promise<InteractionMcpToolResult>;
  listResources(): {
    resources: Array<{
      uri: string;
      name: string;
      title: string;
      description: string;
      mimeType: string;
    }>;
  };
  /**
   * Throws `McpRequestError` (-32002, with `data: { uri }`) for a resource
   * this surface does not have. The v2 SDK sends -32602 on the wire and
   * keeps the `uri`, which is how its client knows it for what it is.
   */
  readResource(
    request: { readonly params: { readonly uri: string } },
    extra?: unknown
  ): Promise<McpReadResourceResult>;
}

/** Turn a surface into the four request handlers. */
export function createInteractionMcpHandlers(
  surface: InteractionMcpSurface
): InteractionMcpHandlers {
  return {
    listTools: () => ({
      tools: surface.tools.map(
        ({ name, title, description, inputSchema, outputSchema, annotations }) => ({
          name,
          title,
          description,
          inputSchema,
          outputSchema,
          annotations,
        })
      ),
    }),
    callTool(request, extra) {
      const name: unknown = request?.params?.name;
      const tool = surface.tools.find((candidate) => candidate.name === name);
      if (!tool) {
        return Promise.reject(new McpRequestError(MCP_INVALID_PARAMS, 'Unknown tool'));
      }
      return tool.handler(request.params.arguments, extra);
    },
    listResources: () => ({
      resources: surface.resources.map(({ uri, name, title, description, mimeType }) => ({
        uri,
        name,
        title,
        description,
        mimeType,
      })),
    }),
    readResource(request, extra) {
      const uri: unknown = request?.params?.uri;
      const resource = surface.resources.find((candidate) => candidate.uri === uri);
      if (!resource) {
        // The v2 SDK encodes -32002 as -32602 on the wire. What survives the
        // trip is `data: { uri }`, which its client reads as "resource not
        // found" whatever the code. The uri is echoed back to its sender
        // only, never stored, and cut off at a sane length.
        return Promise.reject(
          new McpRequestError(
            MCP_RESOURCE_NOT_FOUND,
            'Resource not found',
            typeof uri === 'string' ? { uri: uri.slice(0, 2048) } : undefined
          )
        );
      }
      return resource.read(extra);
    },
  };
}

/** What identifies each request to `setRequestHandler`. */
export interface McpRequestKeys<Key> {
  readonly listTools: Key;
  readonly callTool: Key;
  readonly listResources: Key;
  readonly readResource: Key;
}

/**
 * The MCP method names. `@modelcontextprotocol/server` (v2) keys
 * `setRequestHandler` by these, so they are the default; for
 * `@modelcontextprotocol/sdk` (v1) pass its request schemas instead.
 */
export const MCP_METHODS: McpRequestKeys<
  'tools/list' | 'tools/call' | 'resources/list' | 'resources/read'
> = Object.freeze({
  listTools: 'tools/list',
  callTool: 'tools/call',
  listResources: 'resources/list',
  readResource: 'resources/read',
});

/**
 * Register the surface on an MCP server through its low-level
 * `setRequestHandler`. The server must have been created with the `tools`
 * capability (and `resources`, when the surface has any). The resource
 * handlers are registered only when the surface has resources.
 *
 * ```typescript
 * // @modelcontextprotocol/server (v2)
 * registerInteractionMcp(server, surface);
 * // @modelcontextprotocol/sdk (v1)
 * registerInteractionMcp(server, surface, {
 *   listTools: ListToolsRequestSchema,
 *   callTool: CallToolRequestSchema,
 *   listResources: ListResourcesRequestSchema,
 *   readResource: ReadResourceRequestSchema,
 * });
 * ```
 *
 * Returns the handlers it registered.
 */
export function registerInteractionMcp(
  server: McpServerLike<'tools/list' | 'tools/call' | 'resources/list' | 'resources/read'>,
  surface: InteractionMcpSurface
): InteractionMcpHandlers;
export function registerInteractionMcp<Key>(
  server: McpServerLike<Key>,
  surface: InteractionMcpSurface,
  keys: McpRequestKeys<Key>
): InteractionMcpHandlers;
export function registerInteractionMcp(
  server: McpServerLike<unknown>,
  surface: InteractionMcpSurface,
  keys: McpRequestKeys<unknown> = MCP_METHODS
): InteractionMcpHandlers {
  const handlers = createInteractionMcpHandlers(surface);
  type Request = Parameters<InteractionMcpHandlers['callTool']>[0];
  type Read = Parameters<InteractionMcpHandlers['readResource']>[0];
  server.setRequestHandler(keys.listTools, () => handlers.listTools());
  server.setRequestHandler(keys.callTool, (request: Request, extra: unknown) =>
    handlers.callTool(request, extra)
  );
  if (surface.resources.length > 0) {
    server.setRequestHandler(keys.listResources, () => handlers.listResources());
    server.setRequestHandler(keys.readResource, (request: Read, extra: unknown) =>
      handlers.readResource(request, extra)
    );
  }
  return handlers;
}
