---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-frontend': minor
'@johnhenry/aimatey-middleware': minor
'@johnhenry/aimatey-wrapper': patch
---

**Behaviour change:** Gemini, Bedrock, Anthropic, Replicate and Ollama no longer report a failed or cut answer as `stop` (#369), and overload and rate limits inside a stream can be retried (#377).

Finish reasons, in `execute()` and in streams:

| Adapter | `content_filter` | `length` | `error` |
|---|---|---|---|
| Gemini | `RECITATION`, `LANGUAGE`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `ESCALATION`, `IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT`, `IMAGE_RECITATION` | `CONTINUATION` | `MALFORMED_FUNCTION_CALL`, `MALFORMED_RESPONSE`, `UNEXPECTED_TOOL_CALL`, `TOO_MANY_TOOL_CALLS`, `MISSING_THOUGHT_SIGNATURE`, `PUP_LIMITED_DISABLED`, `IMAGE_OTHER`, `NO_IMAGE` |
| Bedrock | `content_filtered`, `guardrail_intervened` | `model_context_window_exceeded` | `malformed_model_output`, `malformed_tool_use` |
| Anthropic | `refusal` | `model_context_window_exceeded` | `schema_enforcement_failed` |
| Ollama | | `length`, also with tool calls | |

- A stream with a reason of the last column ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`, as for the OpenAI-style adapters. `MISSING_THOUGHT_SIGNATURE`, `PUP_LIMITED_DISABLED` and `UNEXPECTED_TOOL_CALL` are `PROVIDER_ERROR` and not retryable.
- Replicate: a prediction that was canceled, or aborted before it started, is `cancelled`. An aborted one is no longer polled until the time limit.
- `pause_turn` (Anthropic), `OTHER` (Gemini) and reasons that are not known are still `stop`.
- Gemini: `execute()` with a blocked prompt throws an error that names the reason and is not retryable.

Errors that a provider sends inside a stream:

- The `error` chunk has `statusCode` and `retryable` in its `details`, as for a response with the same HTTP status, and for 429 the `errorCode` `RATE_LIMIT_EXCEEDED`: for a numeric `code` of Gemini and the OpenAI-style adapters, and for the error types of Anthropic. So the retry middleware tries again after 408, 429 and 5xx, but never after a part of the answer has reached the caller.
- Gemini errors without `data:` and Ollama errors sent as an object keep the provider's message.

Other packages:

- `createCachingMiddleware` does not store an answer with the finish reason `error` or `cancelled`.
- The Anthropic frontend reports `content_filter` as `refusal`. Before, it was `null` in a response and `end_turn` in a stream.
