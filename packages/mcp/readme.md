# @johnhenry/aimatey-mcp

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-mcp.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-mcp)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-mcp.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.mcp@0.1.0`.

MCP (Model Context Protocol) tool-calling for the [aimatey](https://github.com/johnhenry/aimatey)
Universal AI Adapter System — translate an MCP server's tools into the agentic tool-execution
loop `@johnhenry/aimatey-core`'s `Bridge` already ships (`bridge.runTools()`), via an injectable client.

```bash
npm install @johnhenry/aimatey-mcp
```

No hard (or peer) dependency on any MCP SDK — `@johnhenry/aimatey-mcp` depends only on `@johnhenry/aimatey-types` and
a small structural interface (`McpClientLike`: `listTools`, `callTool`) that any MCP client can
satisfy: the official `@modelcontextprotocol/sdk`, [`mcp-query`](https://github.com/johnhenry/mcp-query)
(`@johnhenry/mcp-query`; previously published as `@johnhenry/mcpq`, now deprecated in favor of this
name), or a test fake.

## Why this is small

`@johnhenry/aimatey-core` already has a complete agentic loop (`Bridge.runTools()` / `createRunTools()`):
execute → if the model requests tools, run them → append results → re-execute, until the model
answers. This package doesn't reimplement any of that — it just converts MCP tools into the
`ToolDefinition` shape that loop already consumes, so MCP tool-calling gets the same validation,
iteration limits, and parallel execution for free.

## Quick start

With [`mcp-query`](https://github.com/johnhenry/mcp-query) as the client
(`npm install @johnhenry/mcp-query @modelcontextprotocol/client @modelcontextprotocol/server`). An
`MCPClient` is a `McpClientLike` as it is: no adapter and no cast.

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
import { runMcpTools } from '@johnhenry/aimatey-mcp';
import { MCPClient } from '@johnhenry/mcp-query';
import {
  StdioClientTransport,
  StreamableHTTPClientTransport,
} from '@johnhenry/mcp-query/transports';

// One client, any number of named servers. `transport` is a factory, so the
// client can rebuild the connection when it reconnects.
const mcpClient = new MCPClient({
  servers: {
    git: {
      transport: () => new StdioClientTransport({ command: 'uvx', args: ['mcp-server-git'] }),
    },
    docs: {
      transport: () => new StreamableHTTPClientTransport(new URL('https://example.com/mcp')),
    },
  },
});
await mcpClient.connect();

const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY ?? '' })
);

const result = await runMcpTools(bridge.runTools, {
  client: mcpClient,
  server: 'git', // which server's tools the model gets
  prompt: 'What files changed in the last commit?',
});

console.log(result.text);
await mcpClient.close();
```

This example is compiled by `tests/unit/mcp-query-types.test.ts`, and the same wiring runs against
real MCP servers in `tests/integration/mcp-query-e2e.test.ts`.

Leave `server` out and the model gets the tools of every server. A tool name that only one server
offers stays as it is. A name that two or more servers offer is exposed once per server as
`<server>__<tool>` (`calc__add`, `jobs__add`), and each is called on its own server, under the
original tool name. The model-facing name uses `__` rather than `.` because OpenAI and Anthropic
accept only `[A-Za-z0-9_-]` (up to 64 characters) in a tool name; the client never sees it, since the
call carries the tool's `server` tag instead. Characters outside that set in a server name become
`_`, and if a qualified name still clashes with another tool's name (a server called `a__b`, a real
tool called `calc__add`), a suffix `_2`, `_3`, ... is added; a real tool's own name always wins. Names
are decided over the whole listing, so `toolFilter` does not change them. Pass `server` and nothing is
renamed.

## API

| Export | Purpose |
|---|---|
| `McpClientLike` | The structural interface an injected MCP client must satisfy (`listTools`, `callTool`) |
| `mcpToolToIRTool(tool)` | Convert one MCP tool schema to an `IRTool` |
| `extractMcpResultText(result)` | Best-effort text extraction from an MCP `CallToolResult` |
| `mcpToolsToDefinitions(client, options?)` | List an MCP client's tools and build a `Record<string, ToolDefinition>` |
| `runMcpTools(runTools, options)` | Run `bridge.runTools()` (or any compatible `runTools` function) against an MCP client's tools |

`mcpToolsToDefinitions` and `runMcpTools` both accept:
- `server?: string` — which server to list/call tools against, for multi-server clients. Without it, colliding names are qualified (see above)
- `toolFilter?: (tool: McpToolSchema) => boolean` — only include matching tools
- `signal?: AbortSignal` — forwarded to `callTool` (and, with `preferTasks`, used to cancel the task)
- `preferTasks?: boolean` — route calls through the client's optional `callToolTask(...).result()`

An MCP tool's `title`, `annotations` (e.g. `destructiveHint`) and `outputSchema` are kept on the
IR tool under `metadata.mcp`, and `toolFilter` receives the full MCP schema (original name, plus
`server` for a multi-server client), so you can gate destructive tools:
`toolFilter: (t) => t.annotations?.destructiveHint !== true`. A qualified tool's `metadata.mcp` also
records the original `name` and its `server`.

## Using your own tools object

If you want more control than `runMcpTools` gives you (e.g. mixing MCP tools with hand-written
ones), use `mcpToolsToDefinitions` directly and call `bridge.runTools()` yourself:

```typescript
import { mcpToolsToDefinitions } from '@johnhenry/aimatey-mcp';

const mcpTools = await mcpToolsToDefinitions(mcpClient);

const result = await bridge.runTools({
  prompt: 'Summarize the open issues.',
  tools: { ...mcpTools, myOwnTool: { description: '...', parameters: {...}, execute: async () => {...} } },
});
```

## WebMCP compatibility

Works with WebMCP-exposed tools (tools registered in-page via `document.modelContext`, consumed by
a browser-side agent) without any changes here - `mcp-query` ships `webMcpToolServer()`, an
in-memory MCP-server shim you can plug into `new MCPClient({ servers: { page: webMcpToolServer() } })`.
Any `MCPClient` built that way already satisfies `McpClientLike`.

## Protocol versions

`@johnhenry/aimatey-mcp` is protocol-version-agnostic by design: it never speaks MCP's wire protocol
(JSON-RPC, transports, capability negotiation) itself — it only calls `client.listTools()` and
`client.callTool()` through the `McpClientLike` structural interface. Whichever MCP protocol
revision(s) the *injected client* negotiates are supported transparently, with zero code in this
package caring about the difference.

Concretely, for the reference client [`mcp-query`](https://github.com/johnhenry/mcp-query)
(`@johnhenry/mcp-query`), `ConnectionConfig` supports:

| Revision | Era | Notes |
|---|---|---|
| `2025-11-25` | legacy (v1) | Classic `initialize` handshake, unsolicited notifications, `resources/subscribe`, optional session resumption. **Default** when neither `versions` nor `versionNegotiation` is set. |
| `2026-07-28` | modern | `server/discover`-based negotiation, change notifications over a client-opened `subscriptions/listen` stream, no sessions/ping/`logging/setLevel`. |

```typescript
new MCPClient({
  servers: {
    // Default: legacy-only, no probe.
    a: { transport },
    // Additive: probe for modern, fall back losslessly to legacy.
    b: { transport, versions: ['2026-07-28', '2025-11-25'] },
    // Exclusive: pin to modern only - connect fails against a legacy-only server.
    c: { transport, versions: ['2026-07-28'] },
  },
});
```

Unknown revision strings are passed through to the SDK verbatim, so a future MCP revision needs
no change in `mcp-query` (or `@johnhenry/aimatey-mcp`) to support — only a new `versions` entry at the call
site. If you inject a different `McpClientLike` implementation (the official SDK wrapped by hand,
or your own), consult its docs for which revisions it negotiates; `@johnhenry/aimatey-mcp`'s behavior is
identical either way.

### Tasks and in-band elicitation

Two newer result shapes are the **injected client's** job, not this package's:

- **Tasks** (`io.modelcontextprotocol/tasks`): a server may answer `tools/call` with a task handle
  (`taskId`, `status`, no `content`) instead of a result. Polling `tasks/get`, honoring the poll
  interval and cancelling belong to the client. If your client exposes `callToolTask(name, args, opts)`
  returning a handle with `result()` (and optionally `cancel()`), as `mcp-query` does, pass
  `preferTasks: true` and this package awaits `result()`, cancelling the task when `signal` aborts.
  Otherwise a task-shaped result fails with `McpTaskUnresolvedError`. A task-shaped `callTool` result is
  never re-driven through `callToolTask`, since that would run the tool twice.
- **In-band elicitation** (`resultType: "input_required"`, `inputRequests`, `requestState`): answering the
  server's questions and re-sending the call with `requestState` is done by the client's elicitation
  handler. If the client hands an `input_required` result back, this package throws
  `McpInputRequiredError` (naming the missing handler); it never prompts anyone itself.

Both errors are thrown from the tool's `execute`, so the tool loop reports them to the model as
`isError: true` tool results, as it does for an MCP `isError: true` result.

## License

MIT
