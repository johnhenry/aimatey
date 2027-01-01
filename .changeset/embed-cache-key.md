---
"@johnhenry/aimatey-middleware": patch
---

**The embedding cache keeps requests with different `custom` or `truncate` apart** (#647). Before, `custom: { input_type: 'query' }` could get the vector that was cached for the same text without it.
