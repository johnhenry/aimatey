---
'@johnhenry/aimatey-tool-protocols': minor
---

`codeProtocol` takes a new option `onDemandThreshold`. When `runTools` gets more tools than that number, the system prompt no longer lists them: the snippet finds tools with `tools.search(query)` and `tools.describe(name)` and then calls them as before, through the same validation and gate. New exports: `buildOnDemandCodePrompt`, `searchTools`, `describeTool`, `toolSignature`, `ToolSearchHit`, `TOOL_SEARCH_DEFAULT_LIMIT`, `TOOL_SEARCH_MAX_LIMIT`. Without the option nothing changes. Experimental: its effect on accuracy is not measured yet (#246).
