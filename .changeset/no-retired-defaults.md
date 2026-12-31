---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
"@johnhenry/aimatey-cli": minor
---

**Changed default models**: some adapters sent a request without a model to one that the provider has retired or no longer lists (#629). Now they use:

| Adapter | Before | Now |
|---|---|---|
| `GroqBackendAdapter` | `llama-3.1-8b-instant` (shut down 2026-08-16) | `openai/gpt-oss-20b`, the replacement that Groq names |
| `SambaNovaBackendAdapter` | `Meta-Llama-3.1-8B-Instruct` (removed 2026-04-14) | `gpt-oss-120b` |
| `CerebrasBackendAdapter` | `llama3.1-8b` (deprecated 2026-05-27, no longer listed) | `gpt-oss-120b`, the replacement that Cerebras names |
| `AI21BackendAdapter` | `jamba-1.5-mini` (deprecated 2025-05-06, no longer listed) | `jamba-mini` |
| `DeepInfraBackendAdapter` | `meta-llama/Meta-Llama-3.1-8B-Instruct` (deprecated 2026-07-16; the old name is still forwarded) | `meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo`, the replacement that DeepInfra names |
| `DeepSeekBackendAdapter` | `deepseek-v4-flash` (retired; the old name is still accepted and forwarded) | `deepseek-flash` |
| `FireworksAIBackendAdapter` | `accounts/fireworks/models/deepseek-v4-flash` (not serverless: needs a deployment of your own) | `accounts/fireworks/models/deepseek-v4p1-flash`, serverless, 0.30 / 1.20 USD per 1M tokens |
| `InceptionBackendAdapter` | `mercury-coder-small` (no longer listed) | `mercury-3` |

The new models can have other prices and answer differently. `gpt-oss` thinks before it answers, and DeepSeek Flash does so by default. The thinking counts as output tokens, so a low `maxTokens` can end the answer before its text starts. To choose the model yourself, set `defaultModel` in the config of the adapter or `parameters.model` in the request.

**`ai-matey create-backend`** offers the recommended model of the catalog and writes it into the file. Before, it was a retired model for Anthropic, Gemini and Groq, for example. The files that it wrote earlier do not change: look at their `defaultModel`.

**`embed()` of `TogetherAIBackendAdapter`** needs `parameters.model` now. Together removed the old default, `togethercomputer/m2-bert-80M-32k-retrieval`, on 2026-02-06 and lists no other serverless embedding model. Without a model you now get a `ValidationError` that says so.

**Inception**: its [wind-down page](https://docs.inceptionlabs.ai/support/wind-down) says that the API stops serving requests after 2026-12-28. If you use it, move to another provider.

**Fireworks**: if you have a deployment of the old default, keep it with `new FireworksAIBackendAdapter({ apiKey, defaultModel: 'accounts/fireworks/models/deepseek-v4-flash' })`. `recommendedModel('fireworks')` also returns `accounts/fireworks/models/deepseek-v4p1-flash` now. Before, it was `kimi-k2-instruct-0905`, which is not serverless either and is `legacy` now.

**The fallback lists of `listModels()`** for Mistral, Gemini, Cohere and AI21, and `DEFAULT_OPENAI_MODELS`, now come from the catalog of `@johnhenry/aimatey-models`, without the retired models. Before, all models in the list of Mistral were retired. The entries no longer have a `description`.

The catalog has the retirement of Mistral Small 3, Medium 3 and Large 2.1, of GPT-4.1 nano and of the old defaults above, and new entries for Jamba Large, Command A, Command R and Command R+.
