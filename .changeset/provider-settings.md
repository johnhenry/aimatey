---
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": patch
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
"@johnhenry/aimatey-react-nextjs": minor
"@johnhenry/aimatey-cli": minor
---

**Servers send only fields that are up to the client, for every provider.** `providerTools: false`, the default of the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy`, now covers more than the tools of Anthropic. These are left out with a warning:

- `inference_geo` and `service_tier` of Anthropic, and documents and images by `file_id`
- `service_tier`, `store: true`, `metadata`, `prompt_cache_retention` and every field of OpenAI that the library does not know, such as `web_search_options`
- everything else in `parameters.custom` that the library does not know to be harmless, such as `provider` and `route` of OpenRouter and `n` of AI21

If your clients send fields for a backend or middleware of your own in `parameters.custom`, these are left out too. Read them in `toRequest` or in the server and add them with a middleware, which runs after this, or set `providerTools: true` to send everything. The same goes for these fields if you want to set them for all requests. A `Bridge` that you call yourself is not affected, unless you pass `providerTools: false`.
