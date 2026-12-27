---
"@johnhenry/aimatey-middleware": patch
---

`createValidationMiddleware()` and `createProductionValidationMiddleware()` no longer refuse conversations with tools as "Empty message" (#513). A message with a tool call, a tool result, an image or another file is not empty, also without a text beside it.
