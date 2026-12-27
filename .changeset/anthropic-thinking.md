---
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-core": patch
"@johnhenry/aimatey-middleware": patch
---

Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

`@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

`Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.
