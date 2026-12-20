---
'@johnhenry/aimatey-backend': patch
---

The AWS Bedrock adapter merges adjacent same-role messages into one, because the Converse API rejects a conversation that does not alternate between user and assistant. `generateObject` / `streamObject` with `messages` can produce two `user` messages in a row.
