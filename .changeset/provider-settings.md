---
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": patch
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
"@johnhenry/aimatey-react-nextjs": minor
"@johnhenry/aimatey-cli": minor
---

**Breaking for servers:** the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy` no longer send your own fields in `parameters.custom`, or files by `file_id`, when they come from a client. If your clients need them, set `providerTools: true` or start the proxy with `--provider-tools`. This lets clients use everything below but `metadata.principal`, so for a few fields it is better to add them in a middleware.

Servers send only fields that are up to the client, for every provider. `providerTools: false`, the default of the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy`, now covers more than the tools of Anthropic. These are left out with a warning:

- `inference_geo` and `service_tier` of Anthropic, and documents and images by `file_id`
- `service_tier`, `store: true`, `metadata`, `prompt_cache_retention` and every field of OpenAI that the library does not know, such as `web_search_options`
- everything else in `parameters.custom` that the library does not know to be harmless, such as `provider` and `route` of OpenRouter and `n` of AI21
- `backend` and `capabilityRequirements` in `metadata.custom`, by which a client could pick the backend of a router
- on the decision routes of `ai-matey proxy`: `provider`, `trace`, `session_id` and `keep_alive`

**Breaking for a cache behind a handler:** the HTTP and WebSocket handlers also leave out `metadata.principal`, which says who the caller is, with every setting. If your code writes it into the body in front of the handler, these requests are no longer cached. Give the caching middleware a `scopeKey`, for example from an `AsyncLocalStorage`, or call `bridge.chat(request, { principal })` yourself. In `toRequest` of `createChatHandler()` you can still set it. Never return the client's `metadata` there as it is, as with `toRequest: (body) => body`: a client could then name itself as another caller.

**Update `@johnhenry/aimatey-core` too.** With a `Bridge` of an older version, the handlers throw an error that says so.

If you pick the backend in `toRequest`, use a middleware, or `bridge.chat(request, { backend })`.

If your clients send fields for a backend or middleware of your own in `parameters.custom`, these are left out too. Read them in `toRequest` or in the server and add them with a middleware, which runs after this, or set `providerTools: true` to send everything. The same goes for these fields if you want to set them for all requests. A `Bridge` that you call yourself is not affected, unless you pass `providerTools: false`.
