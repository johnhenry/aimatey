---
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-middleware": minor
"@johnhenry/aimatey-wrapper": minor
---

Prompt caching of the Anthropic API works through this package (#497). `cache_control` on messages, `system`, tools and the whole request reaches the API, and `system` can be a list of texts. Before, the marks were dropped without a warning.

**`usage.promptTokens` goes up for requests that use the cache.** It is all input now, also what Claude read from the cache or wrote to it. Before, it was only the `input_tokens` of the API, which leave out both. `usage.details` has `cache_read_input_tokens` and `cache_creation_input_tokens`. `AnthropicFrontendAdapter` gives a client the numbers as the API counts them.

`createCostTrackingMiddleware()` reads these details: input from the cache has its own price (`cachedInputCostPer1M`, or that of the model registry), and so has input written to it (`cacheWriteCostPer1M`, by default 1.25 times the price of input, or 2 times for a lifetime of an hour).

The backend adds a `parameter-unsupported` warning when it has to leave out a mark, or to move it.
