# @johnhenry/aimatey-mcp

## 0.4.8

### Patch Changes

- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
  - @johnhenry/aimatey-types@0.19.0

## 0.4.7

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
  - @johnhenry/aimatey-types@0.18.0

## 0.4.6

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0

## 0.4.5

### Patch Changes

- Updated dependencies [00f4964]
  - @johnhenry/aimatey-types@0.16.0

## 0.4.4

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0

## 0.4.3

### Patch Changes

- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0

## 0.4.2

### Patch Changes

- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-types@0.13.0

## 0.4.1

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
  - @johnhenry/aimatey-types@0.12.0

## 0.4.0

### Minor Changes

- 6cb7972: With no `server`, tools that two or more servers offer under the same name are now exposed as `<server>__<tool>` (for example `calc__add` and `jobs__add`) and called on their own server, instead of collapsing into one tool whose calls the client refuses. Names that are unique keep their plain name, and nothing changes when `server` is passed. `McpToolSchema` gains an optional `server` tag, and a qualified tool's `metadata.mcp` records its original `name` and `server`.

## 0.3.2

### Patch Changes

- c6bee9b: A task handle that arrives with `content: []` is now recognised as a task handle. The official MCP SDK's result schema fills in a missing `content` with an empty array, so a handle passed through by a real client (`@johnhenry/mcp-query`'s `callTool` on a 2026-07-28 connection) was read as a finished, empty result and the model was given `"[]"` as the tool's answer. It now fails with `McpTaskUnresolvedError`, as a handle without `content` already did. `isMcpTaskResult` returns `true` for that shape. The readme's Quick start is a complete `@johnhenry/mcp-query` example.

## 0.3.1

### Patch Changes

- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-types@0.11.0

## 0.3.0

### Minor Changes

- 2b3b7d6: Handle newer MCP result shapes. A task-shaped `tools/call` result (`taskId`, `status`, no `content`) and an `input_required` result no longer throw a `TypeError`: they fail with the typed `McpTaskUnresolvedError` / `McpInputRequiredError`, and an optional `callToolTask` on `McpClientLike` (opt in with `preferTasks`) awaits the final result, cancelling on abort. `McpCallToolResult.structuredContent` is now `unknown` and `content` is optional. An MCP tool's `title`, `annotations` and `outputSchema` are kept on the IR tool under `metadata.mcp`, and `toolFilter` sees them.

## 0.2.0

### Minor Changes

- 2c0700d: `ToolDefinition.outputSchema` (optional). `aimatey-mcp` carries an MCP tool's `outputSchema` onto its definition and, for such tools, returns `structuredContent` as the result value instead of flattened text. The `code` protocol types tool results from `outputSchema` (`Promise<unknown>` when absent).

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0

## 0.1.9

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0

## 0.1.8

### Patch Changes

- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-types@0.8.0

## 0.1.7

### Patch Changes

- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-types@0.7.0

## 0.1.6

### Patch Changes

- 499e3e3: Fix two stale-reference/dependency-declaration issues found in a cross-library audit:
  - `aimatey-mcp`'s readme and `src/types.ts` referenced the deprecated package name
    `@johnhenry/mcpq` for the reference MCP client. That name is deprecated on npm
    ("Renamed to @johnhenry/mcp-query. This name is reserved for a future CLI.") — updated
    every reference to point at the current package, `@johnhenry/mcp-query`. The API
    (`MCPClient`, `ConnectionConfig`, `webMcpToolServer()`) is unchanged between the two
    names, so no code examples needed to change, only the package name.
  - `aimatey-native-apple` imports `@johnhenry/apple-foundation-models` at runtime
    (dynamic `import()` in `src/index.ts`) but never declared it in `package.json`,
    so a fresh install of this package alone wouldn't satisfy that import. Added it as
    an `optionalDependency` (`^0.0.0`, matching its current published version) rather
    than a hard dependency, since it's a macOS/Apple-Silicon-only native binding and
    this package already gracefully no-ops on unsupported platforms — matching how
    other consumers in this family (e.g. `orrery`) declare the same package.

## 0.1.5

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0

## 0.1.4

### Patch Changes

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0

## 0.1.2

### Patch Changes

- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [30629d4]
- Updated dependencies [eb8580b]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [71e5631]
  - @johnhenry/aimatey-types@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-types@0.2.0

## 0.1.0

### Minor Changes

- Republish from current main with a real fresh build.

  The 0.0.0 scope-import publishes (2026-08-26) shipped stale dist output --
  local npm publish without a rebuild, so the tarballs were missing everything
  after mid-July: the OmniRoute/GitHub Models/DashScope/Moonshot/SambaNova/
  Inception providers, litert-lm, the embeddings types module, and the
  provider-default-model fixes. This release republishes every package from
  current main (which also includes the 2026-08-26 audit fixes) via the CI
  release workflow, which always builds fresh before publishing.

### Patch Changes

- Updated dependencies
  - @johnhenry/aimatey-types@0.1.0

> Previously published as `ai.matey.mcp`, last unscoped version `0.1.0`.

## 0.1.0

### Minor Changes

- d21fe3d: New package: `aimatey-mcp` - MCP (Model Context Protocol) tool-calling for Aimatey.

  Translates MCP tools into the `ToolDefinition` shape consumed by `aimatey-core`'s
  `Bridge.runTools()` agentic loop, via an injectable `McpClientLike` client - no hard (or peer)
  dependency on any MCP SDK. Any client satisfying the small structural interface (`listTools`,
  `callTool`) works: the official `@modelcontextprotocol/sdk` wrapped by hand,
  [`mcp-query`](https://github.com/johnhenry/mcp-query) (`@johnhenry/mcpq`), or a test fake.
  Also compatible with WebMCP-exposed tools via `mcp-query`'s `webMcpToolServer()` shim, with no
  changes needed on either side.

  Exports: `McpClientLike`/`McpToolSchema`/`McpCallToolResult` (structural types),
  `mcpToolToIRTool`/`extractMcpResultText` (pure MCP↔IR conversion), `mcpToolsToDefinitions`
  (MCP tools → `Record<string, ToolDefinition>`), and `runMcpTools` (a convenience wrapper composing
  `mcpToolsToDefinitions` with an already-bound `runTools` function, e.g. `bridge.runTools`).

  Depends only on `aimatey-types` - `aimatey-core` itself is untouched by this change.
