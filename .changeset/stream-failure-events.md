---
"@johnhenry/aimatey-core": minor
---

A bridge notices when a stream fails with an `error` chunk, which is how backends report it (#537).

- It emits `stream:error`, with the error, and not `stream:complete`. `getStats()` counts the request as failed, with its code in `errorBreakdown`. Before, it was a success, unless the frontend threw the error. **Your count of failed requests can go up.**
- Middleware from `use()` gets the error from `next()`, also when the stream breaks after its first text. Before, it got the part as an answer with `finishReason: 'stop'`, and the caching middleware stored it.
