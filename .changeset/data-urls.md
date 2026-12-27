---
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-frontend": patch
---

A `data:` URL of a client, as OpenAI clients use for images, becomes a `base64` source in the IR. As a URL, it reached Gemini and Bedrock only as a note, and Anthropic as an address, which its API does not take. The function for it is `urlToSource()` in `@johnhenry/aimatey-utils`.
