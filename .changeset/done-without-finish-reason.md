---
'@johnhenry/aimatey-backend': patch
---

**Behaviour change:** `executeStream` on the OpenAI adapter and the adapters that extend it (Groq, DeepSeek, NVIDIA, LM Studio, Moonshot, SambaNova, Inception, OmniRoute) now ends with a retryable `STREAM_INTERRUPTED` error when the body sends `data: [DONE]` but no `finish_reason`. Before, that counted as a complete answer with `finishReason: 'stop'`, so an answer cut by a gateway looked complete. The other OpenAI-style adapters already did this. If your server never sends a `finish_reason`, treat an `error` chunk with code `STREAM_INTERRUPTED` as the end of the stream and use the content received so far. The message of that error no longer says that `[DONE]` was missing. A last chunk that has a `finish_reason` but no `delta` is now read instead of skipped.
