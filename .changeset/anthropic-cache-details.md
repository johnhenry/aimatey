---
"@johnhenry/aimatey-backend": patch
"@johnhenry/aimatey-middleware": patch
---

Three details of prompt caching with the Anthropic API:

- A `cache_control` mark inside the result of a tool that has to move to the front of its message gets the warning about moved marks too.
- When a field of the input of a tool call that is named `cache_control` changes, the thinking after it is left out, as for every other change. It is data of the caller, not a mark.
- `createConversationHistoryMiddleware()` sends a system prompt once that is in `initialHistory` and in the request, also when it is a list of texts.
