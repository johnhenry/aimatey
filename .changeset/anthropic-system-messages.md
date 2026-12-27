---
"@johnhenry/aimatey-backend": patch
---

`AnthropicBackendAdapter` sends all system messages of a conversation (#521). Before, it sent only the first one, and left out the others without a warning. **The prompt gets longer for conversations with several system messages**, and Claude now follows them all.
