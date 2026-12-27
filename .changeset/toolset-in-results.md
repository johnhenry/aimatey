---
"@johnhenry/aimatey-core": patch
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-wrapper": patch
---

`runTools()`, and `Chat` with `autoExecuteTools`, name the toolset of a call in its result, as Anthropic asks for with its computer and browser tools (#564). For a loop of your own, `createToolResultMessage(results, extractToolCalls(response))` does the same.
