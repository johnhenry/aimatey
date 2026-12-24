---
'@johnhenry/aimatey-tool-protocols': patch
---

`codeProtocol`: when a snippet's output is longer than `maxLogChars`, the notice now says that the output is incomplete and tells the model to filter, search or compute in code, or to print a long text in parts. With the old `[truncated N chars]` marker, `gpt-5.4-mini` answered from the visible part as if it were everything: 0 of 10 right on a 200-row table, now 10 of 10 (#335). Code that looks for the old marker in the feedback message needs a change.
