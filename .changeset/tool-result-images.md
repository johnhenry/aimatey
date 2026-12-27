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

The PII handling of `createValidationMiddleware()` and `createSecurityMiddleware()` now looks at the results of tools too, which reached the provider unchanged before, and at the name, the context and the text of documents.

- This goes for every `piiAction`: with `'block'`, a request with PII in the result of a tool is refused now.
- When a result is JSON, or has lines or a fenced block of it, only its values that are strings are looked at. Keys, numbers and all other characters stay as they are.
- In results, the default patterns are stricter: a phone number needs a separator or a `+`, and the decimals of a number are neither a phone nor a card number. For the text of messages they are the same as before.
- Not looked at, as before: the input of tool calls, thinking, addresses, and what is inside a file such as a PDF. The other checks, for example for prompt injection, look at the text of messages only.

`piiAction: 'redact'` also works with `sanitizeMessages: false`, and in `createSecurityMiddleware()` with `sanitizeContent: false` (#514). It did nothing then, without a sign of it.
