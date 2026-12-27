---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-utils": patch
---

Two more failures of a stream give `stream:error` and count as failed requests (#542). Both counted as a success, with `stream:complete`:

- A backend, or a middleware for streams, that throws after the first text, with the OpenAI, Anthropic, Mistral and Ollama frontends.
- A deadline that passes, `signal: AbortSignal.timeout(ms)`. The client now gets the error of the stream too, where the stream just ended before. A request that the caller cancels is still no failure.

An address that is no URL and a refused redirect are `retryable: false` in the error of a stream.
