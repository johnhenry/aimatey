### qwen2.5:3b

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts | fuel |
|---|---|---|---|---|---|---|---|---|---|---|---|
| error recovery | native | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 477 | 60.7 | - | 0 | - |
| error recovery | text | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 519 | 68.9 | - | 0 | - |
| error recovery | code | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 941 | 61.5 | 0.4 | 0 | 1.0 |
| error recovery | code (arm H) | 10 | 0% (0/10) | 6.1 | 6.1 | 5.7 | 4535 | 175.4 | 0.9 | 0 | 5.7 |
| **all tasks** | native | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 477 | 60.7 | - | 0 | - |
| **all tasks** | text | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 519 | 68.9 | - | 0 | - |
| **all tasks** | code | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 941 | 61.5 | 0.4 | 0 | 1.0 |
| **all tasks** | code (arm H) | 10 | 0% (0/10) | 6.1 | 6.1 | 5.7 | 4535 | 175.4 | 0.9 | 0 | 5.7 |

Means are over all runs in the cell, failures included. "steps" is loop iterations, "model calls" is backend requests, "code exec s" is mean time inside the sandbox executor per run (tool time included).

"fuel" is mean interrupt polls per run, about one per 10,000 VM operations, so a short snippet reads about 1.
