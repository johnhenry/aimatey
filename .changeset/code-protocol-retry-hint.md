---
'@johnhenry/aimatey-tool-protocols': minor
---

`codeProtocol` takes a new option `retryHint` (off by default). When a tool call made by a snippet failed, the feedback message ends with one line that asks the model for a corrected call in a new code block, so a small model is less likely to answer in plain text and end the loop. `true` uses the exported `DEFAULT_RETRY_HINT`; a string replaces it. Experimental: on `qwen2.5:3b` it led to a corrected call in 10 of 10 runs, but to no more right answers and about 5 times the tokens (#252).
