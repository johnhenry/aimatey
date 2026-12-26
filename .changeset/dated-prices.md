---
'@johnhenry/aimatey-models': minor
'@johnhenry/aimatey-utils': patch
---

Gemini 3.6, 3.7 and 3.8 Flash cost 1.50 / 7.50 per 1M input / output tokens, cached input 0.15, from 2027-01-01 (0.75 / 3.75 / 0.075 before). The registry and the catalog return the price of the current day (UTC), so this needs no further release.

- New field `priceChange` of a catalog model: the announced price and its first day. `getModel()` and the other functions already return the right `pricing`. If you read `catalog.json` yourself, compare the date.
