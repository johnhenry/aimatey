---
'@johnhenry/aimatey-http': patch
---

Hono: JSON answers, error answers and CORS preflight answers keep the headers that the application set with `c.header()` before the handler. Only streams kept them before.
