---
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
---

Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

`@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.
