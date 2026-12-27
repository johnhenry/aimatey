---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-middleware": patch
"@johnhenry/aimatey-types": patch
---

The Gemini backend and those with OpenAI's format read how much of the prompt came from the provider's cache (#541). As with the Anthropic backend, the numbers are in `usage.details`: `cache_read_input_tokens`, and `cache_creation_input_tokens` where the provider names it. So the clients of the frontends get them too, for example from OpenAI to OpenAI.

**The cost of such requests changes.** The cost tracking middleware counted cached input as normal input. It now takes `cachedInputCostPer1M` for it, and `cacheWriteCostPer1M` for input written to the cache; without that price it is 1.25 times the normal one for Anthropic (as before, 2 times for an hour) and for OpenAI from GPT-5.6 on, as they document it, and the normal one for all others.
