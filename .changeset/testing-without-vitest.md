---
"@johnhenry/aimatey-testing": minor
---

The package loads without Vitest: `import` and `require()` of `@johnhenry/aimatey-testing` work in `node:test`, Jest and plain scripts (#539). The `assert…` helpers now throw errors of their own with a message, and no longer count as assertions for `expect.hasAssertions()`.

`assertValidChatResponse()` and `assertResponseHasToolUse()` accept the finish reason `tool_calls`, which is the one that the adapters give. They accepted only `tool_use`.
