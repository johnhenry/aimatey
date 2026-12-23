---
'@johnhenry/aimatey-native-laya': patch
---

The optional peer range for `@receptron/laya` is now `^0.1.2 || ^0.2.0`. With the old `^0.1.2`, installing this package beside `@receptron/laya@0.2.0` (the current release) stopped with an npm peer conflict. `LayaBackendAdapter` was run against 0.1.2 and 0.2.0 with the published weights and returns the same answers on both; no adapter code changed. 0.2.0 adds `answer_confidence` to each wire answer, which stays in `response.raw.answers` (#284).
