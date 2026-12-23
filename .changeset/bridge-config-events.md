---
'@johnhenry/aimatey-core': patch
'@johnhenry/aimatey-types': patch
---

`new Bridge(frontend, backend, config)` throws a `ValidationError` when `config` is an array (middleware passed there was silently ignored; use `bridge.use`). `BridgeEventData` now lets a listener read `request`, `response` and `error` without narrowing by cast.
