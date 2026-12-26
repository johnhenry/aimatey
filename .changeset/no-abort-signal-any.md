---
'@johnhenry/aimatey-utils': patch
'@johnhenry/aimatey-backend': patch
'@johnhenry/aimatey-core': patch
'@johnhenry/aimatey-http': patch
'@johnhenry/aimatey-patterns': patch
'@johnhenry/aimatey-react-nextjs': patch
---

The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.
