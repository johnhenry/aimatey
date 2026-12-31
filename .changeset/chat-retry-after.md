---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-middleware": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": patch
---

**Retries wait as long as the provider asks for** (#660). The `retries` of the bridge, `createRetryMiddleware()` and `createDecisionRetryMiddleware()` did not look at `retry-after`. So after a 429 with `retry-after: 20`, all tries could be over before the provider took requests again.

- A retry now waits for `retry-after` if that is longer than the usual delay. The number of tries is the same as before, but a call can take longer. To limit `chat()`, set `timeout` of the bridge.
- A `retry-after` above 60 seconds is ignored by the bridge, and one above `maxDelay` (30 seconds by default) by the middleware. The delay is then as before.
- When all backends of a router failed, the shortest wait counts, because the retry asks all of them again.
- An abort now ends the wait of the middleware at once.
