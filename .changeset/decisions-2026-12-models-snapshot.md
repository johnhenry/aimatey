---
'@johnhenry/aimatey-models': patch
---

The generated catalog lists `pricingAsOf` in a consistent place for eleven models. No value changes. In the repository, `npm run generate` now replays the inputs of the last live refresh, so an offline run no longer drops live-derived data (#235).
