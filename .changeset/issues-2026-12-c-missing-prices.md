---
'@johnhenry/aimatey-utils': patch
---

The model registry has entries for `o3-mini` (1.10 / 4.40 per 1M, cached input 0.55) and `claude-opus-4-6` (5.00 / 25.00, cached input 0.50; alias `claude-opus-4.6`). Neither had an entry or a shorter id to fall back to, so `getModelPricingInfo`, `getModelPricing` and cost tracking returned nothing for them. Prices are those of the `aimatey-models` catalog (#194).
