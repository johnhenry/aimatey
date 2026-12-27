---
"@johnhenry/aimatey-errors": patch
"@johnhenry/aimatey-backend": patch
---

`createErrorFromHttpResponse()` keeps the `Retry-After` of a provider for every status, such as 503 and 529, in `details.retryAfter` (in ms). Before, only a 429 had it. The `error` chunk of a stream has it in the same place.
