---
'@johnhenry/aimatey-backend': minor
---

**Behaviour change:** the OpenAI-style adapters no longer report an answer as `stop` when its finish reason says that it failed or was cut off (#362).

- A stream that ends with `insufficient_system_resource` or `aborted` (DeepSeek), `network_error` (Z.ai), `abort` (vLLM) or an upper-case `ERROR` ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`. Its message has the reason.
- `execute()` returns such an answer with its text and with `finishReason: 'error'`, or `'cancelled'` for `abort`. The finish reason `error` itself, which Mistral documents, is now `'error'` too.
- `model_context_window_exceeded` (Z.ai) is `length`, and so is `model_length` for every adapter, not only Mistral. `sensitive` (Z.ai) is `content_filter`.
- `content_filter` stays `content_filter` in every OpenAI-style adapter. Before, only OpenAI, the adapters built on it, and Hugging Face reported it; the others, Azure OpenAI and OpenRouter among them, gave `stop`. **Clients of the Anthropic and Mistral frontends** therefore now get `null` for such an answer, where they got `end_turn` or `stop`, because these frontends have no value for it.
- Exception: a stream of the GitHub Models adapter, whose service was retired, ends in `done` with `error` or `cancelled` instead of an `error` chunk.
- A reason that is not known is still `stop`.
- New: `mapOpenAICompatFinishReason`.
