---
"@johnhenry/aimatey-errors": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-react-nextjs": minor
"@johnhenry/aimatey-cli": minor
---

504 for a provider that takes too long, also in `ai-matey proxy` and for a 504 of the provider itself (#621).

- `ai-matey proxy` answers `PROVIDER_TIMEOUT` with 504 on the chat and decision routes. Before, it was 502. On decision routes with an error type, it is `upstream_timeout`.
- When the provider itself answers with 504, the HTTP handlers, `createChatHandler()` with `stream: false` and the decision routes of the proxy pass that on. Before, it was 503, 500 or 502.
- New function `isProviderTimeout(error)` in `@johnhenry/aimatey-errors`.
