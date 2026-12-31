---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-backend": minor
---

**Long inputs for OpenAI are split by tokens too** (#654). OpenAI takes at most 300,000 tokens in one embedding request. Before, only the number of texts was kept, so 2,048 texts with 150 tokens each were refused.

- The tokens are estimated: one for two bytes of UTF-8. That leaves a margin for normal text and code, so English texts can go out in more requests than needed. Long lists of numbers, emoji and encoded data such as Base64 have more tokens than that; set a lower `maxBatchSize` for them.
- An adapter of your own can set `capabilities.maxEmbeddingTokens`. The adapters for other providers do not have it, and neither has the OpenAI adapter with your own `baseURL`.
