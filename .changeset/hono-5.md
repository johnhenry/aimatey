---
'@johnhenry/aimatey-http': minor
---

`HonoMiddleware` works with Hono 5, and the peer range includes `^5.0.0` (#372). Before, every request with a JSON body was answered with status 500 there.

- The middleware no longer replaces `body` on the Hono context with the parsed body, so `c.body()` keeps working after it. A handler that read the parsed body from `c.body` can use `await c.req.json()` on Hono 3.6 and later, which keeps the body. On 3.0.0 to 3.4.0 the body can be read only once, and the middleware has read it.
- New: `HonoRequestAdapter.setBody(body)`. A body that the application assigned to the context itself is still read, on Hono 3 and 4.
