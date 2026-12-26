---
'@johnhenry/aimatey-core': minor
---

A client that leaves is not counted as a failure of the backend (#358). When the caller cancels a request with its own `AbortSignal`, the `Router` no longer counts a failure toward the circuit breaker and no longer tries another backend, for `execute()`, `executeStream()`, `embed()` and `decide()`. In the backend statistics it is a request without fault, as an abandoned stream already was. The `Bridge` does not repeat a cancelled request with `retries` either, and stops waiting for the next try.

- Timeouts and connections closed by the provider still count as failures. So does a cancel whose reason is named `TimeoutError`, such as a deadline that the caller set with `AbortSignal.timeout()`; use `AbortSignal.any([client, AbortSignal.timeout(ms)])` to combine the two. Every other cancel does not count. No other backend is tried after a deadline, because the signal stays aborted.
- `dispatchParallel()`: a backend that is cancelled because another one answered first is not counted as a failure either. One that exceeds `timeout` still is, and its signal now has a `TimeoutError` as the reason.
