---
"@johnhenry/aimatey-frontend": patch
---

`OpenAIFrontendAdapter` takes `max_completion_tokens` and the role `developer`, the newer names of `max_tokens` and `system`. Before, the limit was left out, and a request with that role was refused.
