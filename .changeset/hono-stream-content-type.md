---
'@johnhenry/aimatey-http': patch
---

`HonoMiddleware` streams with the content type `text/event-stream` on every supported version of Hono (#389). On 3.0.0, 3.12.12 and 4.0.0 it was `text/plain`, which a browser's `EventSource` refuses, and the other headers of the answer, such as those for CORS, were missing.
