---
"@johnhenry/aimatey-models": minor
"@johnhenry/aimatey-backend": minor
---

**Changed recommendations and a changed default model** (#265).

- `recommendedModel('mistral')` and `recommendedModel('mistral', 'best')` return `mistral-large-4-0`. Before, it was `mistral-medium-3-5`, which Mistral deprecated on 2026-10-31 and retires on 2027-04-30.
- `MistralBackendAdapter` uses `mistral-large-4-0` for a request without a model, at 0.70 / 2.10 USD per 1M tokens. Before, it was `mistral-small-2501`, which Mistral retired on 2025-11-30. Mistral Large 4 always thinks before it answers, and the thinking counts as output tokens: a short answer costs more and takes longer than with a small model, and a low `maxTokens` can end it before the text starts.
  - To choose another model, set `defaultModel`, for example `new MistralBackendAdapter({ apiKey, defaultModel: 'mistral-small-2603' })`.
  - To make it think less, send `parameters.custom.reasoning_effort: 'low'`. `MistralBackendAdapter` now passes this on, as `FireworksAIBackendAdapter` does.
- `recommendedModel('openrouter')` returns `anthropic/claude-sonnet-5.6`, and `best` returns `anthropic/claude-opus-5.6`, at the same prices as 5.5. The default model of `OpenRouterBackendAdapter` does not change. Bedrock stays with 5.5.
- To keep the models that were recommended before, use their ids, for example `getModel('mistral', 'mistral-medium-3-5')` or `getModel('openrouter', 'anthropic/claude-sonnet-5.5')`. They are still served.
- Status: Mistral Medium 3.5 and Large 3 are `deprecated`, with their dates and `mistral-large-4-0` as `successor`. Claude Sonnet 5.5 and Opus 5.5 of OpenRouter are `legacy`, as they are for Anthropic.

Before you take the new Claude models: Anthropic has a data retention requirement for Claude Opus 5.6, and adaptive thinking is always on for Claude Sonnet 5.6.
