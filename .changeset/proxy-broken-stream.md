---
"@johnhenry/aimatey-cli": patch
---

`aimatey proxy` answers with a 502 when the connection to the provider breaks before the first chunk of a stream, as it does without a stream.
