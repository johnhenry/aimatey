---
"@johnhenry/aimatey-frontend": patch
---

`MistralFrontendAdapter` keeps the blocks of an assistant message whose `content` is a list and that also calls tools. They ended up as a list inside a text block.
