---
"@johnhenry/aimatey-backend": minor
---

The Bedrock backend keeps the thinking of Claude (#498). It was dropped before, so in a tool loop Claude lost the reasoning behind its call. It is in the same place as with the Anthropic backend, `metadata.anthropic` of the message, so keep the whole message in a history. An Anthropic client gets and sends it as blocks of its own API, in streams too, and a conversation can go on with the other of the two backends.

Thinking is left out, with a warning, when the system prompt, the tools or the messages before it changed, as newer models refuse it then. The reasoning of other models on Bedrock is not kept, as it has no signature.
