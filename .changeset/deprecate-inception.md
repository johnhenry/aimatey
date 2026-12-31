---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
---

`InceptionBackendAdapter` is deprecated (#637). Inception says that its API [stops serving requests after 2026-12-28](https://docs.inceptionlabs.ai/support/wind-down).

- The adapter prints a warning on the first request, also for `decide()`, and will be removed in the next major version. Use the adapter of another provider. Inception names no replacement.
- The catalog marks `mercury-3` as `retired`, and so the new entries `mercury-2.5` and `mercury-2`. `recommendedModel('inception')` returns `undefined`. Before, it was `mercury-3`. The adapter still sends `mercury-3` for a request without a model.
- `OpenRouterBackendAdapter` no longer names `inception/mercury-decide` in `capabilities.decisionModels`: OpenRouter lists no Mercury model any more.
