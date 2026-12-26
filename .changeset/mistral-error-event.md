---
'@johnhenry/aimatey-backend': patch
---

A stream that fails with an error event in Mistral's format, `data: {"object":"error","message":...}`, now ends with a `PROVIDER_ERROR` that has the message, `type` and `code` of the provider. Before, the event was ignored, and the error only said that the stream was interrupted. It can still be retried, unless the event has the status of a permanent error.
