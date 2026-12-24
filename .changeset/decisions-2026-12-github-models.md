---
'@johnhenry/aimatey-backend': patch
---

`GitHubModelsBackendAdapter` and the `@johnhenry/aimatey-backend/github-models` subpath are deprecated: GitHub retired GitHub Models on 2026-07-30, so requests to the default URL fail. The first request prints one `console.warn` per process. Nothing else changes; the adapter will be removed in the next major version (#203).
