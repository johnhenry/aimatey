---
"@johnhenry/aimatey-errors": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
"@johnhenry/aimatey-react-nextjs": minor
"@johnhenry/aimatey-cli": minor
---

504 for a provider that takes too long, also in `ai-matey proxy` and for a 504 of the provider itself (#621).

- `ai-matey proxy` answers `PROVIDER_TIMEOUT` with 504 on the chat and decision routes. Before, it was 502. On decision routes with an error type, it is `upstream_timeout`.
- When the provider itself answers with 504, the HTTP handlers, `createChatHandler()` with `stream: false` and the decision routes of the proxy pass that on. Before, it was 503, 500 or 502.
- The same goes for an error of an SDK that is not from this library and has the status in `status` or `statusCode`. For a stream, `errorToStreamChunk()` puts any such status from 400 to 599 into `details.statusCode`, so the proxy also passes on, for example, a 429 there.
- New function `isProviderTimeout(error)` in `@johnhenry/aimatey-errors`.

**To update**, install the new versions by name, for example `npm install @johnhenry/aimatey-http@latest @johnhenry/aimatey-core@latest @johnhenry/aimatey-backend@latest @johnhenry/aimatey-frontend@latest`. `npm update` keeps the old ones, and updating only a server package leaves two versions of `aimatey-core`. See "Updating" in the readme.
