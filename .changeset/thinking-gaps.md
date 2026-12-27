---
"@johnhenry/aimatey-backend": patch
---

`AnthropicBackendAdapter` goes on when the caller did not keep the `metadata` of one answer in the middle of a conversation. The API refuses thinking with a gap in it, so every later request had a 400. Now the thinking before the gap is left out.
