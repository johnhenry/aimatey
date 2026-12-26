---
"@johnhenry/aimatey-frontend": patch
"@johnhenry/aimatey-wrapper": patch
---

`OpenAIFrontendAdapter` takes an assistant message with `content: null`, or without `content` (#464). OpenAI answers so when the model only calls tools, and clients send that message back with the results. Before, the second turn of a tool loop failed with `Cannot read properties of null (reading 'map')`.

In TypeScript, the messages of `OpenAIRequest` have the new type `OpenAIRequestMessage`. Code that reads `request.messages[i].content` now has to expect `null` and `undefined`. `OpenAIMessage`, which the answers have, is the same as before.
