---
'@johnhenry/aimatey-tool-protocols': minor
---

`codeProtocol` takes a new option `retryHint` (off by default). When a tool call made by a snippet failed, the feedback message ends with one line that asks the model for a corrected call in a new code block, so a small model is less likely to answer in plain text and end the loop. `true` uses the exported `DEFAULT_RETRY_HINT`; a string replaces it. Experimental: its effect is not measured yet (#252).
