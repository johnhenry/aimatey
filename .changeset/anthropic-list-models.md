---
'@johnhenry/aimatey-backend': patch
---

`AnthropicBackendAdapter.listModels()` reads `GET /v1/models` (all pages, cached) and returns `source: 'remote'`. It falls back to the built-in list if the API cannot be read, except with `forceRefresh`, which throws. Adds `invalidateModelCache()` (#205).
