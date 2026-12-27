---
"@johnhenry/aimatey-native-apple": patch
---

The Apple backend reports a deadline that passed, as with `AbortSignal.timeout()`, as `PROVIDER_TIMEOUT`, which is retryable, plain and in a stream. The other backends do so too. It was `STREAM_CANCELLED`, as if the caller had cancelled the request, so a retry or a fallback did not happen.
