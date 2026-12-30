---
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-middleware": minor
"@johnhenry/aimatey-backend": minor
---

A model can have a second price for typed decisions, and `gpt-6-luna` has both (#194).

- `ModelRegistryEntry` has the optional field `decisionPricing`. `estimateDecisionCost()` and `createDecisionCostTrackingMiddleware()` use it; without it, `pricing` is for both. `getDecisionPricingInfo(id)` reads it.
- `gpt-6-luna` had no price. Chat costs $0.10 for input, $0.50 for output and $0.01 for cached input per 1M tokens; decisions cost the same without a charge for output.
- A decision that a chat model emulated is booked at the chat price.
