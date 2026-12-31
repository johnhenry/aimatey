---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-types": patch
---

**`embed()` no longer sends OpenAI's `text-embedding-3-small` to other providers** (#643). A request that names its model is sent as before. Without a model:

- `NVIDIABackendAdapter` uses `nvidia/nemotron-3.5-embed-1b`. It also understands `inputType` now: `'query'` is sent as NVIDIA's `input_type: 'query'`, every other one as `'passage'`, and `truncate` as `END` or `NONE`.
- `LMStudioBackendAdapter` and `OmniRouteBackendAdapter` throw a `ValidationError`, because the models are those that you loaded or connected. If an unnamed request worked for you, name the model: for example `openai/text-embedding-3-small` in OmniRoute.
- `DeepSeekBackendAdapter`, `GroqBackendAdapter`, `InceptionBackendAdapter`, `MoonshotBackendAdapter` and `SambaNovaBackendAdapter` throw an `AdapterError` with the code `UNSUPPORTED_FEATURE`. These providers have no embeddings (SambaNova: only SambaStack has them).

`estimateEmbedCost()` returns `null` in these cases. Before, it was OpenAI's price. If you extend `OpenAIBackendAdapter` for another provider, override `defaultEmbedModel`, or set `capabilities.embeddings: false`.
