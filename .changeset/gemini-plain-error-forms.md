---
'@johnhenry/aimatey-backend': patch
---

Gemini: an error in a stream that comes as plain JSON is also found when `error` is not the first key of the object, and when the object is an element of an array with more elements. Before, its message was lost, and the stream ended in a retryable `STREAM_INTERRUPTED`.
