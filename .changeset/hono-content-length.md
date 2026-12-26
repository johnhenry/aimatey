---
'@johnhenry/aimatey-http': patch
---

The Hono adapter no longer keeps a `Content-Length` that the application set before the handler. It was the length of another body, so clients cut off or refused the answer.
