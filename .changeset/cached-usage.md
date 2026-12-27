---
'@johnhenry/aimatey-utils': minor
'@johnhenry/aimatey-frontend': minor
'@johnhenry/aimatey-core': minor
'@johnhenry/aimatey-wrapper': minor
---

The numbers of the prompt cache reach clients in the other formats, in answers and at the end of streams (#524): OpenAI's `usage.prompt_tokens_details` has `cached_tokens` and `cache_write_tokens`, Mistral's has `cached_tokens`, and Gemini's `usageMetadata` has `cachedContentTokenCount`. They are there only when the backend gave such numbers, as the Anthropic one does.

`totalUsage` of `createChat()` and of `runTools()` adds them up in `details`. The new `addUsage()` and `cachedTokens()` in aimatey-utils do this. `chat.totalUsage` is now a new object after each request; one that you kept no longer changes.
