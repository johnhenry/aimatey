---
'@johnhenry/aimatey-http': minor
'@johnhenry/aimatey-http-core': minor
---

**Behaviour change:** when the client disconnects, the request to the provider is stopped at once, for Node, Express, Fastify, Koa, Hono and Deno, and in `handleStreamingRequest` (#358). Before, a stream went on until the provider sent its next chunk, and a request without streaming always ran to its end.

- An application that counted on the answer being finished after the client had left, for example to store it from a middleware, has to call the bridge itself.
- `onError` is not called for a request whose client is gone.
- New in `aimatey-http-core`: the optional `signal` on `GenericResponse`, which the handler passes to `chat()`, `chatStream()` and `embed()`, and `createDisconnectSignal(res)`, which makes it for a Node.js response. If Node.js closes the connection because it was idle for too long (the `timeout` option), the reason is a `TimeoutError`, and a `Router` counts it as a failure. A custom `GenericResponse` without `signal` works as before.
