---
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-middleware": minor
---

Images and documents in the result of a tool reach the Anthropic API (#496). Before, the Anthropic frontend made a text without `text` of each. Other backends, whose results are text only, write a note in their place, such as `[Image: https://example.test/a.png]`, and add a `content-type-unsupported` warning.

`content` of `ToolResultContent` in the IR, and of `tool_result` in `AnthropicContentBlock`, can now have those parts. Code that reads `text` of every part has to check the `type` first; the new `toolResultText()` in `@johnhenry/aimatey-utils` gives the text of a result.

A `tool_result` without `content`, which the API allows, no longer throws.

Documents of Anthropic clients keep what they came with:

- A document with a `text`, `content` or `file` source became one with a broken base64 source. These, an image by file id and a `search_result` now reach the Anthropic API unchanged. Other providers get the text in them, or a note for a file id.
- `context` and `citations` are kept, in the new `providerMetadata` of `DocumentContent`.
- The name of a document is `title`, as in the API, which has no `filename`. The frontend still reads `filename` from a request, but answers and requests to the API have `title`.

The PII handling of `createValidationMiddleware()` and `createSecurityMiddleware()` now looks at the results of tools too, which reached the provider unchanged before, and at the name, the context and the text of documents. This goes for every `piiAction`: with `'block'`, a request with PII in the result of a tool is refused now. As before, it does not look at the input of tool calls, at thinking, or inside files such as PDFs. The other checks, for example for prompt injection, look at the text of messages only, as before.
