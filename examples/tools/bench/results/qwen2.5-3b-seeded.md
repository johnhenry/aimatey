### qwen2.5:3b

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts | fuel |
|---|---|---|---|---|---|---|---|---|---|---|---|
| single call | native | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 422 | 41.0 | - | 0 | - |
| single call | text | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 453 | 48.0 | - | 0 | - |
| single call | code | 10 | 90% (9/10) | 1.6 | 1.6 | 1.3 | 774 | 63.7 | 0.3 | 0 | 1.3 |
| 3-call chain | native | 10 | 10% (1/10) | 2.3 | 2.3 | 4.4 | 1158 | 92.0 | - | 0 | - |
| 3-call chain | text | 10 | 40% (4/10) | 2.7 | 2.7 | 2.2 | 1060 | 38.6 | - | 0 | - |
| 3-call chain | code | 10 | 100% (10/10) | 2.0 | 2.0 | 3.1 | 1311 | 44.7 | 0.1 | 0 | 1.0 |
| fan-out x6 | native | 10 | 0% (0/10) | 2.0 | 2.0 | 6.0 | 909 | 108.5 | - | 0 | - |
| fan-out x6 | text | 10 | 0% (0/10) | 4.1 | 4.1 | 3.6 | 3156* | 256.2 | - | 1 | - |
| fan-out x6 | code | 10 | 80% (8/10) | 1.7 | 1.7 | 7.2 | 1086 | 71.4 | 0.2 | 0 | 1.5 |
| large result aggregate | native | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 3316 | 240.3 | - | 0 | - |
| large result aggregate | text | 10 | 0% (0/10) | 1.7 | 1.7 | 20.7 | 51935* | 900.1 | - | 10 | - |
| large result aggregate | code | 10 | 90% (9/10) | 1.8 | 1.8 | 0.9 | 922 | 72.1 | 0.1 | 0 | 1.0 |
| error recovery | native | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 477 | 60.7 | - | 0 | - |
| error recovery | text | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 519 | 68.9 | - | 0 | - |
| error recovery | code | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 941 | 61.5 | 0.4 | 0 | 1.0 |
| **all tasks** | native | 50 | 22% (11/50) | 2.1 | 2.1 | 2.7 | 1256 | 108.5 | - | 0 | - |
| **all tasks** | text | 50 | 28% (14/50) | 2.5 | 2.5 | 5.7 | 11425* | 262.4 | - | 11 | - |
| **all tasks** | code | 50 | 72% (36/50) | 1.8 | 1.8 | 2.7 | 1007 | 62.7 | 0.2 | 0 | 1.2 |

`*` token counts include an estimate (characters / 4) because the backend did not report usage for every call.

Means are over all runs in the cell, failures included. "steps" is loop iterations, "model calls" is backend requests, "code exec s" is mean time inside the sandbox executor per run (tool time included).

"fuel" is mean interrupt polls per run, about one per 10,000 VM operations, so a short snippet reads about 1.
