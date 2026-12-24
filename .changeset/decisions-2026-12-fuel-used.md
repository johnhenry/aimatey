---
'@johnhenry/aimatey-tool-protocols': minor
---

`CodeRunResult` has an optional `fuelUsed`: how much of `limits.fuel` a snippet used. `andboxExecutor` reports it for snippets that finished and for snippets that failed, and leaves it out when the sandbox was stopped before it could report. Existing executors need no change (#253).
