### qwen2.5:3b

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts | fuel |
|---|---|---|---|---|---|---|---|---|---|---|---|
| error recovery | code (arm H) | 10 | 10% (1/10) | 6.3 | 6.3 | 5.9 | 4666 | 26.7 | 0.4 | 0 | 5.9 |
| error recovery | code (arm S) | 10 | 20% (2/10) | 7.2 | 7.2 | 10.8 | 5776 | 24.9 | 0.5 | 0 | 7.0 |
| **all tasks** | code (arm H) | 10 | 10% (1/10) | 6.3 | 6.3 | 5.9 | 4666 | 26.7 | 0.4 | 0 | 5.9 |
| **all tasks** | code (arm S) | 10 | 20% (2/10) | 7.2 | 7.2 | 10.8 | 5776 | 24.9 | 0.5 | 0 | 7.0 |

Means are over all runs in the cell, failures included. "steps" is loop iterations, "model calls" is backend requests, "code exec s" is mean time inside the sandbox executor per run (tool time included).

"fuel" is mean interrupt polls per run, about one per 10,000 VM operations, so a short snippet reads about 1.
