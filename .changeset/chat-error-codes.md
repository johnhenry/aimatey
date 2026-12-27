---
"@johnhenry/aimatey-backend": minor
---

`chat()` throws the same codes in every backend when there is no answer, and those of streams (#538):

| | Code | Class | `isRetryable` |
|---|---|---|---|
| The provider cannot be reached | `NETWORK_ERROR` | `NetworkError` | `true` |
| The connection breaks in the answer | `NETWORK_ERROR` | `NetworkError` | `true` |
| A deadline passes, `AbortSignal.timeout()` | `PROVIDER_TIMEOUT` | `ProviderError` | `true` |
| The caller cancels the request | `STREAM_CANCELLED` | `StreamError` | `false` |
| `baseURL` is no URL | `NETWORK_ERROR` | `AdapterError` | `false` |

**This can change what your code catches.** Before, all of these were a `ProviderError` with `PROVIDER_ERROR` and `isRetryable: true`; only the OpenAI backend, those that extend it, Anthropic and Hugging Face had a `NetworkError` for a provider that cannot be reached. A check with `instanceof ProviderError` no longer finds a connection that failed, nor a request that was cancelled. Middleware for retries no longer repeats a request that was cancelled.
