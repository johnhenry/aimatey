---
"@johnhenry/aimatey-middleware": minor
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-testing": patch
---

**The embedding cache no longer returns vectors of another length or another backend** (#649).

- **Length:** for a backend that cannot shorten vectors itself, such as Mistral, the cache ignored `dimensions`: `embed('text', { dimensions: 2 })` could return the 4 cached numbers. `bridge.embed()` now shortens or pads after its middleware, so the cache holds the vectors of the backend. Your own `useEmbed()` middleware sees them in this form too.
- **Backend:** bridges that share the middleware got each other's vectors if the text and the name of the model were equal. Entries now belong to the name and `baseURL` of the adapter. If a request names no model, or an adapter has no `metadata.config.baseURL`, they belong to the instance of the adapter. So name the model if you create an adapter for each request, else nothing is found in the cache.
- **Router:** an answer of a fallback was cached and returned after the first backend was back. Now only the vectors of the backend that the router prefers are cached. While that one is down, its cached vectors are still used, and everything else is asked for each time.

**The limit:** two adapters with the same `baseURL` and model, but another key or routing header, share entries, and a fallback between them gives no warning. If the key or header chooses the model, use one cache for each bridge, or an adapter with its own `embedSource()`.

New: the router adds a `model-substituted` warning to an embedding response if another backend than the preferred one answered, and calls `onWarning` with it. The HTTP server then sends the header `X-Aimatey-Warning: model-substituted`. If `bridge.embed()` splits the input, it keeps the warnings of all parts, not only of the last one. A `keyGenerator` gets the name of the backend as its second argument: use it if several backends share the cache. An adapter that passes requests on can implement `embedSource()`; the replay backend of aimatey-testing passes it on.

The cache is only in memory, so there are no entries of an older version.
