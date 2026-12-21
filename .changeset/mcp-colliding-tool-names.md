---
'@johnhenry/aimatey-mcp': minor
---

With no `server`, tools that two or more servers offer under the same name are now exposed as `<server>__<tool>` (for example `calc__add` and `jobs__add`) and called on their own server, instead of collapsing into one tool whose calls the client refuses. Names that are unique keep their plain name, and nothing changes when `server` is passed. `McpToolSchema` gains an optional `server` tag, and a qualified tool's `metadata.mcp` records its original `name` and `server`.
