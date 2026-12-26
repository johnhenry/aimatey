---
'@johnhenry/aimatey-http': patch
---

Hono 3 and 4.0: a streamed answer keeps the headers that a middleware set with `c.header()` before the handler, such as cookies. Later versions of Hono already kept them.
