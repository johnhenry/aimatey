---
"@johnhenry/aimatey-tool-protocols": patch
---

Docs: `silentHint` is measured now. With `qwen2.5:3b` it gave no clear gain (2 instead of 1 right answers in 10 runs) and cost about 24% more tokens, so `silentHint` and `retryHint` stay off by default (#252).
