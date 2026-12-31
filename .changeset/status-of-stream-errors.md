---
"@johnhenry/aimatey-errors": patch
"@johnhenry/aimatey-utils": patch
"@johnhenry/aimatey-http": patch
"@johnhenry/aimatey-http-core": patch
"@johnhenry/aimatey-react-nextjs": patch
"@johnhenry/aimatey-cli": patch
---

A few cases where a stream that fails at its start got another answer than a request without a stream:

- `errorToStreamChunk()` puts the `retry-after` header of an SDK's error into `details.retryAfter`, so `ai-matey proxy` sends `Retry-After` for a stream too.
- A `status` that is text, such as `"401"`, counts like the number.
- `isProviderTimeout()` also looks at the error's own status when an `INTERNAL_ERROR` has a cause.

The readmes of the server packages say that the other aimatey packages of an application must be updated in the same command.
