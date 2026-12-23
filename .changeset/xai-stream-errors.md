---
'@johnhenry/aimatey-backend': patch
---

`XAIBackendAdapter.executeStream` no longer hides a failed stream. An in-stream error event (`data: {"error": ...}`) now ends the stream with an `error` chunk (`PROVIDER_ERROR`, with the provider's message), a `data:` line that is not JSON ends it with `STREAM_PARSE_ERROR`, and a body that ends without a `finish_reason` ends it with a retryable `STREAM_INTERRUPTED` instead of ending with no `done` chunk at all. This is the behaviour `OpenAIBackendAdapter` got in #195. Both adapters now read the body with one shared, exported helper, `readOpenAICompatSSE` (with `streamFailureChunk` and `streamInterruptedFailure`), which also accepts `data:` lines without a space after the colon. The other adapters with their own SSE loop are not changed yet (#197).
