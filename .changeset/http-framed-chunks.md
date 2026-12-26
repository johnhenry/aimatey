---
'@johnhenry/aimatey-http-core': patch
---

A stream of `MistralFrontendAdapter` behind an HTTP handler is now valid SSE. The adapter yields complete events (`data: {...}` and a blank line), and the handlers wrapped each of them again as a JSON string and added a second `data: [DONE]`. They now send such an event as it is, and add no `[DONE]` of their own. Any other string is still sent as JSON.
