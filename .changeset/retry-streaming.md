---
'@johnhenry/aimatey-core': patch
'@johnhenry/aimatey-middleware': patch
---

Retry middleware now retries a streaming request that fails before delivering content (the stream throws, or sends an `error` chunk); calling `next()` again no longer throws in that case. Once content has been delivered it does not attempt a retry. A stream that fails this early now rejects `next()` for every middleware, including when the failure is an `error` chunk.
