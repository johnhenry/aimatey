---
'@johnhenry/aimatey-backend': patch
---

`estimateCost()` of the Gemini adapter returns an estimate at the listed price of the model, not `null` (#411). So the `cost-optimized` router can compare Gemini with other backends.
