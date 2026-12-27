---
"@johnhenry/aimatey-utils": patch
"@johnhenry/aimatey-wrapper": patch
"@johnhenry/aimatey-middleware": patch
---

`historyLimit` of `createChat()`, and `trimHistory()`, which the history middleware uses, only cut before a message of the user that is not the result of a tool (#510). They counted messages only, so a history could start with an answer, or with a result whose call was gone, which providers refuse.

A history can now have a few messages less than the limit. The last turn stays whole, with all its tool calls, even when it is longer than the limit.

The history middleware also keeps results with the role `tool`; their calls stayed in the history without them.
