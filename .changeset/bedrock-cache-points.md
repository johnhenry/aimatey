---
"@johnhenry/aimatey-backend": minor
---

Prompt caching on Bedrock (#523): the `cache_control` marks of an Anthropic client become `cachePoint` blocks for Claude 4 and later and for Amazon Nova, with a lifetime of an hour where the model has it. A mark for the whole request goes to the newer Claude models, which cache by themselves then. A mark that cannot be sent gives a warning. Writing to the cache costs more than plain input, and reading from it less.

`usage.promptTokens` of the Bedrock backend now has the input that was read from the cache or written to it, as with the Anthropic backend, and `usage.details` has the parts.

In the types, an entry of `BedrockRequest.system`, of `toolConfig.tools` and of a message can now be a `cachePoint`.
