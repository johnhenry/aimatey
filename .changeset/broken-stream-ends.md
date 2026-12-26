---
"@johnhenry/aimatey-http": patch
"@johnhenry/aimatey-http-core": patch
"@johnhenry/aimatey-frontend": patch
---

A stream that fails after its first chunk no longer looks complete to the client.

- The Node.js, Express, Fastify and Koa adapters ended the response in the normal way when the stream threw an error, so a client got a part of the answer without a sign of it. Now the connection breaks off, as with Hono and Deno, and reading the body fails. On HTTP/2 only that stream is reset. The Express adapter now logs the error too, as the others do. This is for streams that throw, such as those of a frontend of your own; most frontends send an event for the error, and that stays.
- `ChromeAIFrontendAdapter` dropped the error of a stream, and the handlers sent `data: [DONE]` after it. Its format has no event for an error, so `fromIRStream()` now throws an `AdapterError`.
- Text that a slow client has not taken yet can get lost at the break. With the `compression` middleware, so can text that is still in its buffer.
