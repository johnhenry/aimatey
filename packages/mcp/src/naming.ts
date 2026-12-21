/**
 * Model-facing names for MCP tools.
 *
 * With no `server` option a multi-server client lists every server's tools,
 * each tagged with its `server`. Two servers may offer the same tool name;
 * those tools are exposed as `<server>__<tool>` so the model can tell them
 * apart, and are called with their listed `server` tag. A name that is unique
 * across servers keeps its plain name.
 *
 * The separator is `__`, not `.`: OpenAI and Anthropic accept only
 * `[A-Za-z0-9_-]{1,64}` as a tool name, and `IRTool.name` must be a valid
 * identifier. `mcp-query`'s own error text asks for `<server>.<tool>`, which
 * is what the client accepts as a *call* name; the model-facing name is never
 * sent to the client, because the call carries the `server` tag instead.
 *
 * @module
 */

import type { McpToolSchema } from './types.js';

/** Separator between server and tool in a qualified model-facing name. */
export const MCP_NAME_SEPARATOR = '__';

/** Longest tool name OpenAI and Anthropic accept. */
const MAX_NAME_LENGTH = 64;

/** One listed tool plus the name the model sees it under. */
export interface NamedMcpTool {
  readonly tool: McpToolSchema;
  /** Name in the definitions record (and the tool call the model makes). */
  readonly exposedName: string;
  /** True when `exposedName` was qualified because the plain name collides. */
  readonly qualified: boolean;
}

function sanitize(part: string): string {
  return part.replace(/[^A-Za-z0-9_-]/g, '_');
}

function fit(name: string, suffix = ''): string {
  return name.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix;
}

/**
 * Decide the exposed name of every tool in `tools`.
 *
 * Collisions are detected over the whole listing, so a name does not change
 * depending on what `toolFilter` later drops. A tool is qualified only when
 * it carries a `server` tag and a tool with the same name carries a
 * different one. Qualified names never take a name that another tool keeps
 * as its plain name; if two qualified names (or a qualified name and a plain
 * one) still clash (server names containing the separator, characters
 * replaced by `_`, truncation), a numeric suffix `_2`, `_3`, ... is added.
 */
export function nameMcpTools(tools: readonly McpToolSchema[]): NamedMcpTool[] {
  const serversByName = new Map<string, Set<string>>();
  for (const tool of tools) {
    if (tool.server !== undefined) {
      let servers = serversByName.get(tool.name);
      if (!servers) {
        servers = new Set();
        serversByName.set(tool.name, servers);
      }
      servers.add(tool.server);
    }
  }
  const collides = (tool: McpToolSchema): boolean =>
    tool.server !== undefined && (serversByName.get(tool.name)?.size ?? 0) > 1;

  // Plain names are reserved first, so a qualified name can never displace one.
  const taken = new Set<string>();
  for (const tool of tools) {
    if (!collides(tool)) {
      taken.add(tool.name);
    }
  }

  return tools.map((tool) => {
    if (!collides(tool)) {
      return { tool, exposedName: tool.name, qualified: false };
    }
    const base = fit(
      `${sanitize(tool.server as string)}${MCP_NAME_SEPARATOR}${sanitize(tool.name)}`
    );
    let candidate = base;
    for (let n = 2; taken.has(candidate); n++) {
      candidate = fit(base, `_${n}`);
    }
    taken.add(candidate);
    return { tool, exposedName: candidate, qualified: true };
  });
}
