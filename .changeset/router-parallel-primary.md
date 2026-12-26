---
'@johnhenry/aimatey-core': patch
---

`Router` with `fallbackStrategy: 'parallel'`: when every backend fails, the error now also has the failure of the first backend, in `backendErrors`, in `attemptedBackends` and as `cause`. Before, a first backend with a retryable error and a fallback with a permanent one gave an error that said a retry cannot help. When a fallback is cut off, by the caller's abort signal or by `unregister(name, { abort: true })`, the request ends with that abort error and is not retried.

If you use the retry middleware in front of a router, expect more calls to the backends than before: since the fix for #420, a retryable error is also retried for a router with a single backend, and `throwBeforeFirstChunk` reports `isRetryable: true` for such an error, with a router and without one.
