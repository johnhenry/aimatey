---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
---

**Changed default models**: some adapters sent a request without a model to one that the provider no longer has (#629). Now they use:

| Adapter | Before | Now |
|---|---|---|
| `GroqBackendAdapter` | `llama-3.1-8b-instant` (shut down 2026-08-16) | `openai/gpt-oss-20b`, the replacement that Groq names |
| `SambaNovaBackendAdapter` | `Meta-Llama-3.1-8B-Instruct` (removed 2026-04-14) | `gpt-oss-120b` |
| `CerebrasBackendAdapter` | `llama3.1-8b` (deprecated 2026-05-27, no longer listed) | `gpt-oss-120b`, the replacement that Cerebras names |
| `AI21BackendAdapter` | `jamba-1.5-mini` (deprecated 2025-05-06, no longer listed) | `jamba-mini` |
| `DeepInfraBackendAdapter` | `meta-llama/Meta-Llama-3.1-8B-Instruct` (no longer listed) | `meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo` |
| `DeepSeekBackendAdapter` | `deepseek-v4-flash` (a retired name of the same model) | `deepseek-flash` |

The new models can have other prices and answer differently. To choose the model yourself, set `defaultModel` in the config of the adapter or `parameters.model` in the request.

**The fallback lists of `listModels()`** for Mistral, Gemini, Cohere and AI21, and `DEFAULT_OPENAI_MODELS`, now come from the catalog of `@johnhenry/aimatey-models`, without the retired models. Before, all models in the list of Mistral were retired. The entries no longer have a `description`.

The catalog has the retirement of Mistral Small 3, Medium 3 and Large 2.1, of GPT-4.1 nano and of the old defaults above, and new entries for Jamba Large, Command A, Command R and Command R+.
