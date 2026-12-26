---
"@johnhenry/aimatey-frontend": minor
"@johnhenry/aimatey-wrapper": minor
---

The answers of `OpenAIFrontendAdapter`, and so those of the OpenAI wrapper and of an HTTP server that speaks OpenAI's format, have their text as a string in `message.content`, as OpenAI's API does (#483). A `thinking` or `reasoning` block of a custom backend is left out; it was JSON in the text. An answer without a text, for example one that only calls tools, has `null`. Before, a message with blocks had a list: `[{ "type": "text", "text": "Hm." }]`, or `[]` for a tool call.

Code that read the list has to read the string now. In TypeScript, `OpenAIMessage.content` can be `null`. Only an answer with images or audio still has a list, since OpenAI's format has no other place for them.
