---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-types": minor
---

The `timeout` of a `Bridge`, and that of a single call, now work (#613). They were documented, but had no effect.

It limits the whole call of `chat()` and `executeIR()`: all retries, all backends of a router, and the middleware. For `chatStream()` and `executeIRStream()` it is the time until the first chunk. The call then fails with a retryable `PROVIDER_TIMEOUT`, also when the backend ignores the signal, or when the time passes between two retries: the error of the last try is then its `cause`. `CoreHTTPHandler`, and with it the handlers of `@johnhenry/aimatey-http`, answers a request without a stream with 504, and one for a stream with 500. `createChatHandler()` answers with 500, or with the error in the stream. The `timeout` of a call replaces that of the bridge, and `0` is no limit. `embed()` and `decide()` do not use it.

**If you set `timeout` today**, calls that take longer now fail. Raise it or remove it if you have long answers. Without it there is no limit, as before: the documented default of 30 seconds never worked and is gone, so `getConfig().timeout` is `undefined`.
