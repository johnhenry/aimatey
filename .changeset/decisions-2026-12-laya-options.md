---
'@johnhenry/aimatey-native-laya': minor
---

`LayaBackendAdapter` and `LayaJsBackendAdapter` take two new options. `stateFormat: 'prose'` rewrites an object state as sentences before Laya sees it, and `onOverBudget: 'reject'` throws a `ValidationError` (`CONTEXT_LENGTH_EXCEEDED`) instead of running a request that is over the token budget. The defaults (`'json'`, `'warn'`) keep the current behaviour. Prose is read better than nested JSON but makes Laya follow planted instructions much more often, so do not use it with untrusted text; the readme has the numbers. New export: `stateToProse` (#284).
