---
"@johnhenry/aimatey-errors": patch
"@johnhenry/aimatey-core": patch
---

`parseRetryAfter()` ignores a number that is too large, which was `Infinity`. The `PROVIDER_TIMEOUT` that `Bridge` and `Router` make of a plain `TimeoutError` keeps that error as its `cause`.
