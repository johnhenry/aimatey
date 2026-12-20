---
'@johnhenry/aimatey-patterns': minor
---

`createEmulatedDecisionBackend`: the chat call's `temperature` is configurable and no longer breaks models that reject it, and the call now has an output-token limit and an optional deadline.

- `temperature?: number | null` (default `0`, as before; `null` sends none). The parameter is left out, with a `parameter-unsupported` warning, when the chat backend declares `supportsTemperature: false`, or when the backend rejects a call with an error that identifies `temperature` as unsupported: that call is retried once without it and the model is remembered for the life of the adapter. Before, every decision on such a model (OpenAI `gpt-6-luna`, for one) failed with the provider's 400. `isUnsupportedTemperatureError(error)` is exported.
- `maxOutputTokens?: number | null`. **Behaviour change:** a limit is now sent by default (`parameters.maxTokens`), sized from the questions: 1024 tokens, plus the longest allowed answer per question, plus 256 per question with `includeReasoning`. Before, none was sent and a small model could generate for minutes. Pass `null` to send none. A reply cut off by the limit before it is complete JSON rejects with a `ProviderError` that names `maxOutputTokens`.
- `timeoutMs?: number | null` (default: no deadline). When it passes, the chat call is aborted and `decide()` rejects with a `ProviderError` whose code is `PROVIDER_TIMEOUT`; the caller's own abort still rejects with the caller's abort reason, so the two can be told apart.
