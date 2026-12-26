---
'@johnhenry/aimatey-core': patch
---

A retryable error of a backend stays retryable behind a `Router`. The retry middleware did not retry it for streams, or with only one backend: the router's error chunk and its "All fallback backends failed" error did not say that a retry can help. The `RouterError` now also has the error of the backend as `cause` and in `backendErrors` (#420).
