---
'@johnhenry/aimatey-utils': patch
---

Two changes to what a model lookup returns (#194):

- `gpt-4o` is priced as OpenAI bills it today, 2.50 / 10.00 per 1M tokens with cached input at 1.25, instead of the 5.00 / 15.00 launch price. Reported costs for `gpt-4o` go down.
- The prefix fallback no longer matches an unknown `-mini`, `-nano` or `-lite` model to its larger sibling. `getModelEntry`, `getModelPricingInfo` and the lookups built on them return `null` for such a model instead of the sibling's data. The cost-tracking middleware then uses its provider-level fallback rate. Dated snapshots still match, and `registerModels` adds a missing model.
