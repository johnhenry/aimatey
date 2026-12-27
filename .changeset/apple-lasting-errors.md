---
"@johnhenry/aimatey-native-apple": patch
---

`execute()` of the Apple backend no longer marks an error as retryable when the Mac does not have the model, for example because Apple Intelligence is off. A retry middleware tried such a request again and again. Streams had it right. The message is now the same as in a stream, without `Apple Foundation Models execution failed:` in front.
