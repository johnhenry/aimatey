---
'@johnhenry/aimatey-backend': minor
---

**Behaviour change:** the Gemini adapter sends its API key in the `x-goog-api-key` header instead of the `?key=` query parameter, so that the key is no longer in the URLs that proxies and servers log. Google's API accepts both.

- **If you set `baseURL` to your own proxy, check how it gets the key.** A proxy that reads, checks or replaces `?key=` must do that with the `x-goog-api-key` request header. A proxy that forwards only certain headers must also forward this one. If browsers call the proxy from another origin, its `Access-Control-Allow-Headers` must list it.
- If `headers` in the config has its own `x-goog-api-key`, it replaces `apiKey` for chat requests and for `listModels()`. `embed()` and `healthCheck()` always send `apiKey`, as before.
