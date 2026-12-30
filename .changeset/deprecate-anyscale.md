---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
---

`AnyscaleBackendAdapter` is deprecated, and the catalog has no tool limit for OpenRouter any more (#203).

- Anyscale removed its shared API on 2024-08-01, so requests to the default URL fail. The adapter prints a warning on the first request and will be removed in the next major version. For a model that you deployed at Anyscale, use `OpenAIBackendAdapter` with its `baseURL`.
- `limitsFor('openrouter')` had a `maxTools` of 128 without a source. The tool calling guide of OpenRouter names no maximum. If you relied on it, set your own limit.
