---
"@johnhenry/aimatey-core": patch
---

With `fallbackStrategy: 'custom'`, `Router.execute()` translates the model for the backend that `customFallback` returns, as `executeStream()` and the other strategies do (#474). Before, that backend got the model name of the first one. With `modelTranslation: { strategy: 'none' }` the name is still passed on as it is. With `strictMode: true`, a model without a translation is an error now ("No translation found"), as with the other strategies.
