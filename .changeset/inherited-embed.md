---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-types": patch
---

**`embed()` no longer sends OpenAI's `text-embedding-3-small` to other providers** (#643). A request that names its model is sent as before. Without a model:

- `NVIDIABackendAdapter` uses `nvidia/nemotron-3.5-embed-1b`. NVIDIA lists it on its hosted API, but not as a free endpoint. The adapter also understands `inputType` now: `'query'` is sent as NVIDIA's `input_type: 'query'`, every other one as `'passage'`, and `truncate` as `END` or `NONE`.
- `LMStudioBackendAdapter` throws a `ValidationError`, because the models are those that you loaded. If a request without a model worked for you, name it now.
- `OmniRouteBackendAdapter` does not change: OmniRoute knows `text-embedding-3-small`, and sends it to OpenAI if you connected it.
- `DeepSeekBackendAdapter`, `GroqBackendAdapter`, `InceptionBackendAdapter`, `MoonshotBackendAdapter` and `SambaNovaBackendAdapter` throw an `AdapterError` with the code `UNSUPPORTED_FEATURE`. These providers have no embeddings (SambaNova: only SambaStack has them).

Except for OmniRoute, `estimateEmbedCost()` returns `null` in these cases. Before, it was OpenAI's price. If you extend `OpenAIBackendAdapter` for another provider, override `defaultEmbedModel`, or set `capabilities.embeddings: false`.
