---
'@johnhenry/aimatey-types': minor
'@johnhenry/aimatey-frontend': patch
'@johnhenry/aimatey-http-core': patch
---

A stream of `MistralFrontendAdapter` behind an HTTP handler is now valid SSE. The adapter yields complete events (`data: {...}` and a blank line), and the handlers wrapped each of them again as a JSON string and added a second `data: [DONE]`. The adapter now says so with `yieldsFramedEvents: true`, a new optional property of `FrontendAdapter`, and the handlers send its events as they are (`createStreamFramer('framed')`). Your own frontend can set it too. Without it, a string is still sent as JSON.
