---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-utils': patch
---

**Breaking: the adapters of three services that no longer exist are removed** (#640, #325).

| Removed | Subpath | The service ended | Use instead |
| --- | --- | --- | --- |
| `AnyscaleBackendAdapter` | `./anyscale` | 2024-08-01 | `OpenAIBackendAdapter` with the `baseURL` of your own deployment at Anyscale |
| `GitHubModelsBackendAdapter` | `./github-models` | 2026-07-30 | the adapter of the model's own provider, or `OpenRouterBackendAdapter` |
| `InceptionBackendAdapter` | `./inception` | 2026-12-28 | the adapter of another provider |

All three were deprecated and warned on their first request. Their types (such as `GitHubModelsRequest`) went with them. The model registry of `@johnhenry/aimatey-utils` no longer has `mercury-decide`. The model catalog (`@johnhenry/aimatey-models`) keeps its entries for the three providers as a record: the models of Inception are `retired` there.
