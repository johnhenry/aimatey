---
'@johnhenry/aimatey-models': patch
'@johnhenry/aimatey-utils': patch
---

Models that their providers shut down are now `retired` in the catalog, each with the replacement its provider names (#265):

- OpenAI: `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5-pro`, `o3`, `o3-pro` and `o3-mini`.
- Google: `gemini-4-argon`, `gemini-2.5-pro` and `gemini-2.5-flash`. Google sends their requests to the replacement, so they now have its price.
- xAI: `grok-build-0.1`, without a replacement.

The prices of OpenAI, Gemini, xAI, DeepSeek and Mistral were read again on 2027-01-01. None of the current models changed. OpenAI's models with a higher price above 272K input tokens now say so in `pricingNote`.
