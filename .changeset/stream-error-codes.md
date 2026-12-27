---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-backend-browser": minor
"@johnhenry/aimatey-native-apple": minor
"@johnhenry/aimatey-native-model-runner": minor
"@johnhenry/aimatey-utils": minor
---

The `code` of an `error` chunk of a stream is always an `ErrorCode` now. For an answer with an error status it is the one that `chat()` throws (#528). It was the name of a JavaScript error. **If you compare `error.code` with one of the old values, change that:**

| What happened | Before | Now |
|---|---|---|
| Status 400 | `ValidationError` | `INVALID_REQUEST` |
| Status 401 | `AuthenticationError` | `INVALID_API_KEY` |
| Status 403 | `AuthorizationError` | `INSUFFICIENT_PERMISSIONS` |
| Status 404 | `AdapterError`, or `ValidationError` for an unknown model | `PROVIDER_ERROR`, or `UNSUPPORTED_MODEL` |
| Status 429 | `RateLimitError` | `RATE_LIMIT_EXCEEDED` |
| Status 5xx | `ProviderError` | `PROVIDER_ERROR` |
| The connection is refused | `TypeError` | `NETWORK_ERROR` |
| The connection breaks in the answer | `TypeError` | `STREAM_INTERRUPTED` |
| A deadline passed (`AbortSignal.timeout()`) | `TimeoutError` | `PROVIDER_TIMEOUT` |
| The caller cancelled | `AbortError`, or the name of the reason | `STREAM_CANCELLED` |
| Any other error | its name | `PROVIDER_ERROR` |
| An `error` event of Anthropic | its type, such as `overloaded_error` | the code for its status; the type is in `details.type` |
| An error with a status in the stream of another provider | `PROVIDER_ERROR` | the code for that status |
| A failure of a model runner | `EXECUTION_ERROR` | the code of the error |

`details.errorCode` is the same code, so code that reads it goes on working. It and `details.retryable` are there for every failure of these backends now. A refused or broken connection and a passed deadline are `retryable`, so a retry middleware tries them again if no text has been sent yet.

New in `aimatey-utils`: `errorToStreamChunk(error, sequence, options)`, for backends of your own.
