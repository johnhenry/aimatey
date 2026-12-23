---
'@johnhenry/aimatey-utils': patch
---

The model registry has entries for `gpt-4.1-nano`, `gpt-5.4-mini` and `gpt-5.4-nano`. Without one, each fell through the prefix match to its larger sibling: `gpt-4.1-nano` was priced as `gpt-4.1` (2.00 / 8.00 per 1M instead of 0.10 / 0.40) and `gpt-5.4-mini` as `gpt-5.4` (2.50 / 15.00 instead of 0.75 / 4.50), so cost tracking and `getModelPricing` over-reported them. Prices and limits are those of the `aimatey-models` catalog (#194).
