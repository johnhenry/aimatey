---
'@johnhenry/aimatey-backend': patch
---

**Behaviour change:** `executeStream` on the Azure OpenAI, Perplexity and Anyscale adapters no longer hides a failed stream (#197). An in-stream error event (`data: {"error": ...}`) now ends the stream with an `error` chunk (`PROVIDER_ERROR`, with the provider's message), a `data:` line that is not JSON ends it with `STREAM_PARSE_ERROR`, and a body that ends without a `finish_reason` ends it with a retryable `STREAM_INTERRUPTED`. Before, these streams skipped the bad frame or ended with no `done` and no `error`, so a cut answer looked complete; callers with retry or fallback will now see the failure. To keep a partial answer, treat an `error` chunk with code `STREAM_INTERRUPTED` as the end of the stream and use the content received so far. Complete streams are unchanged, except that a stream gets one `done` chunk, for the first `finish_reason`.

`GitHubModelsBackendAdapter` is not changed: the service was retired on 2026-07-30 (#203).
