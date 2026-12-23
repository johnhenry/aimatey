---
'@johnhenry/aimatey-native-laya': patch
---

`LayaBackendAdapter` (the `@receptron/laya` ONNX backend) reports two things the library does silently, as the laya-js backend already does: a nested-JSON state gets a `request-advisory` warning (Laya reads it poorly and answers collapse to mid-scale), and a question whose state, instructions and options clearly exceed the token budget they share (512, or 1024 for the `multilingual` checkpoint) gets a `token-limit-exceeded` warning that names the question. The length check is an estimate from character count, since the session does not expose its tokenizer. Nothing in the request is rewritten (#284).
