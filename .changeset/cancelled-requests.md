---
"@johnhenry/aimatey-core": patch
---

A `bridge.chat()` that the caller cancels no longer counts as a failure in `getStats()` of the bridge and of the router (#565). It counts as successful, as a cancelled stream does. The circuit breaker already left cancelled requests out. The promise still rejects, and the bridge still sends `REQUEST_ERROR`. A deadline, `AbortSignal.timeout()`, counts as a failure as before, now also in the totals of the router for a stream.
