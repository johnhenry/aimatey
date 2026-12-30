---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-types": minor
---

`timeout` of a backend now limits chat requests (#437). It was documented for them, but only the list of models used it.

It limits the whole answer of `execute()`, and a stream until its first event. The request ends with a retryable `PROVIDER_TIMEOUT`, so a `Router` goes to the next backend. Without `timeout`, or with `0`, there is no limit, as before. `embed()` and `decide()` do not use it.

**If you set `timeout` today**, requests that take longer now fail. Raise it or remove it if you have long answers.

- `maxRetries` is deprecated. No backend ever used it. Use `createRetryMiddleware()` of `aimatey-middleware`.
- Cohere and AWS Bedrock send the `start` chunk of a stream when the first data has come, as the other backends do. So a router also goes to the next backend when the connection breaks before that.
