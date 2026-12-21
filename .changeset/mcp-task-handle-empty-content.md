---
'@johnhenry/aimatey-mcp': patch
---

A task handle that arrives with `content: []` is now recognised as a task handle. The official MCP SDK's result schema fills in a missing `content` with an empty array, so a handle passed through by a real client (`@johnhenry/mcp-query`'s `callTool` on a 2026-07-28 connection) was read as a finished, empty result and the model was given `"[]"` as the tool's answer. It now fails with `McpTaskUnresolvedError`, as a handle without `content` already did. `isMcpTaskResult` returns `true` for that shape. The readme's Quick start is a complete `@johnhenry/mcp-query` example.
