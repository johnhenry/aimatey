---
'@johnhenry/aimatey-http': patch
---

Hono: JSON answers, error answers and CORS preflight answers keep the headers that the application set before the handler, on `c.res` or with `c.header()`. Only streams kept them before.
