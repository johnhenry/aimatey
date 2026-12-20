---
'@johnhenry/aimatey-backend': patch
---

OpenAI backend: send `max_completion_tokens` instead of `max_tokens` to every current OpenAI chat family, not just gpt-5 and the o-series. `gpt-6-luna` (and gpt-6.1-sol, gpt-6-astra) rejected `max_tokens` with a 400, so any call with `maxTokens` set failed. `requiresMaxCompletionTokens(model)` now treats the legacy families (gpt-3.x, gpt-4.x) as the exception and any `gpt-N` with N >= 5 or `o<N>` model as modern, so the next family needs no change. Names that are not OpenAI families (Llama, Mistral, `gpt-oss`, ...) keep `max_tokens`, so OpenAI-compatible servers are unaffected. Closes #292.
