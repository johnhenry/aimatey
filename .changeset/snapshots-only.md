---
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-models": minor
---

A new version of a known model no longer takes the price of the old one (#400).

- `getModelEntry()` takes an unknown id for a known model only when it is a snapshot of it: the known id with a date, `-latest` or `-preview` after it. Before, every longer id matched, so a new `claude-opus-5-9` would have had the price of `claude-opus-5`. Now it has no entry, price, context window or capabilities until you add it with `registerModels()`. The same goes for ids such as `gemini-2.0-flash-001`.
- `createCostTrackingMiddleware()` still uses its rate for the provider when a model has no price.
- The catalog has GPT-6.3 Astra, GPT-6.2 Astra and Sol, GPT-6.1 Terra, Gemini Helium, Gemini 4 Neon and Hydrogen, Mistral 5 Flash and Nano, Kimi K3.1 Pro (also high speed) and Kimi K3.2 Flash.
- `recommendedModel()` follows the pages of the providers. OpenAI: `default` is `gpt-6.2-sol`, `best` is `gpt-6.3-astra`. Gemini: `default` is `gemini-helium`. Moonshot: `default` and `best` are `kimi-k3.1-pro`, `fast` is `kimi-k3.2-flash`. The models they replace are `legacy`, and Kimi K2.6 and K2.7 Code are `deprecated`. The default models of the backends do not change.
