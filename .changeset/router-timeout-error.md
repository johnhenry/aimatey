---
"@johnhenry/aimatey-core": minor
---

`Router`: a plain `TimeoutError` of a backend, as `AbortSignal.timeout()` makes it, is now a retryable `PROVIDER_TIMEOUT`, as in `Bridge` (#626).

This is for backends of your own that throw such an error; those of this library already made a `PROVIDER_TIMEOUT`. A retry middleware now tries again, and the HTTP handlers answer with 504. If you call a `Router` directly and look for `error.name === 'TimeoutError'`, look for `error.code === 'PROVIDER_TIMEOUT'` instead. The end of a signal that you pass yourself, and what `countAsFailure` gets, do not change.
