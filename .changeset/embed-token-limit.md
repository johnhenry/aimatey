---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-backend": minor
---

**Long inputs for OpenAI are split by tokens too** (#654). OpenAI takes at most 300,000 tokens in one embedding request. Before, only the number of texts was kept, so 2,048 texts with 150 tokens each were refused.

- The tokens are estimated: one for two bytes of UTF-8, 0.7 for each byte of Chinese, and about one for each byte of digits, emoji, Greek and Cyrillic capitals, phonetic letters and scripts such as Armenian, Georgian, Hebrew, Amharic, Burmese and Telugu. That leaves a margin for normal text in most languages and for code, so English texts can go out in more requests than needed.
- Old Chinese texts with rare characters, Base64, chemical formulas, and single characters with spaces between them have more tokens than estimated. Set a lower `maxBatchSize` for them.
- An adapter of your own can set `capabilities.maxEmbeddingTokens`. The adapters for other providers do not have it, and neither has the OpenAI adapter with your own `baseURL`.
