---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-models': patch
---

`estimateCost()` of the OpenAI, Anthropic and DeepSeek adapters has the output too, as the other adapters do (#413). Before, it counted only the input, so the `cost-optimized` router took Claude Opus 5.6 for cheaper than Gemini 3.8 Flash.

- The result is higher than before. A limit or a report that is built on it changes.
- The result is `null` for a model without a known price. Before, it was a rate of 1.25 (OpenAI, DeepSeek) or 1.00 (Anthropic) per 1M tokens for any name. This is also the case for a server of your own behind the OpenAI adapter; `overrideModelPricing()` sets its price.
- An adapter of your own that extends `OpenAIBackendAdapter` for another provider: give it an `estimateCost()`, or set the prices of its models with `overrideModelPricing()`.
- Catalog: new field `pricingUnlistedOn` for models whose price the provider no longer lists: `grok-build-0.1` and `mistral-medium-3-5`. Their prices are the last known.
