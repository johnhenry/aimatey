---
"@johnhenry/aimatey-middleware": patch
---

`createValidationMiddleware()` and conversations with tools:

- `allowedRoles` can have `'tool'` (#516). Without it in the list, the results of tools are refused, and the type did not allow it.
- `moderationCallback` is not called for a message without text, such as one that only calls a tool. A moderation API can refuse an empty input.
