---
"@johnhenry/aimatey-models": patch
"@johnhenry/aimatey-utils": patch
---

The prices of Gemini 3.8, 3.7 and 3.6 Flash that Google announced for 2027-01-01 are now the only ones in the data: 1.50 / 7.50 USD per 1M tokens, 0.15 for cached input. Earlier versions already switch to them on that day by themselves (#265). The difference is `catalog.json`: its `pricing` has the new price, without a `priceChange`.
