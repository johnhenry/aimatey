---
'@johnhenry/aimatey-utils': minor
'@johnhenry/aimatey-models': patch
---

Model prices, read from the pricing pages of OpenAI, Anthropic, Google, Mistral, DeepSeek, xAI and Moonshot on 2026-12-25:

- New in the registry: the current Claude, GPT-6, Gemini 4, Grok, Mistral, DeepSeek and Kimi models. Some of them took the price of an older model with a similar id, such as `claude-opus-5-6` (5 / 25 instead of 4 / 20) and `grok-4.7` (3 / 15 instead of 2 / 6).
- `gpt-5.6-sol` costs 5 / 30 again. The promotion of 4 / 20 has ended.
- Cache rates for `gemini-3.5-flash-lite`, `gemini-3.1-pro-preview` and `gemini-2.5-flash-lite`.
- `mistral-large-latest` is Mistral Large 4.
- A `-pro` model without an entry has no price. Before, it took the lower price of the model without `-pro`.
- The catalog has prices for the Kimi models and `gpt-5.3-codex`.
