### llama3.2:3b

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts | fuel |
|---|---|---|---|---|---|---|---|---|---|---|---|
| single call | native | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 314 | 47.9 | - | 0 | - |
| single call | text | 10 | 60% (6/10) | 7.5 | 7.5 | 6.9 | 2804 | 115.4 | - | 0 | - |
| single call | code | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 932 | 53.7 | 0.4 | 0 | 1.0 |
| 3-call chain | native | 10 | 0% (0/10) | 2.0 | 2.0 | 2.2 | 543 | 63.1 | - | 0 | - |
| 3-call chain | text | 10 | 80% (8/10) | 3.6 | 3.6 | 3.0 | 1616 | 72.6 | - | 0 | - |
| 3-call chain | code | 10 | 100% (10/10) | 1.2 | 1.2 | 3.0 | 747 | 61.0 | 0.1 | 0 | 1.0 |
| fan-out x6 | native | 10 | 0% (0/10) | 2.0 | 2.0 | 2.0 | 566 | 60.3 | - | 0 | - |
| fan-out x6 | text | 10 | 0% (0/10) | 7.0 | 7.0 | 6.0 | 4339 | 225.4 | - | 0 | - |
| fan-out x6 | code | 10 | 90% (9/10) | 2.0 | 2.0 | 6.0 | 1185 | 71.0 | 0.2 | 0 | 1.0 |
| large result aggregate | native | 10 | 0% (0/10) | 1.7 | 1.7 | 0.8 | 2174* | 489.6 | - | 4 | - |
| large result aggregate | text | 10 | 0% (0/10) | 1.7 | 1.7 | 0.7 | 2081* | 480.7 | - | 3 | - |
| large result aggregate | code | 10 | 100% (10/10) | 1.3 | 1.3 | 1.0 | 662 | 48.5 | 0.2 | 0 | 1.0 |
| error recovery | native | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 369 | 60.7 | - | 0 | - |
| error recovery | text | 10 | 100% (10/10) | 3.0 | 3.0 | 2.0 | 796 | 51.4 | - | 0 | - |
| error recovery | code | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 946 | 51.3 | 0.1 | 0 | 1.0 |
| **all tasks** | native | 50 | 20% (10/50) | 1.9 | 1.9 | 1.4 | 793* | 144.3 | - | 4 | - |
| **all tasks** | text | 50 | 48% (24/50) | 4.6 | 4.6 | 3.7 | 2327* | 189.1 | - | 3 | - |
| **all tasks** | code | 50 | 78% (39/50) | 1.7 | 1.7 | 2.4 | 894 | 57.1 | 0.2 | 0 | 1.0 |

`*` token counts include an estimate (characters / 4) because the backend did not report usage for every call.

Means are over all runs in the cell, failures included. "steps" is loop iterations, "model calls" is backend requests, "code exec s" is mean time inside the sandbox executor per run (tool time included).

"fuel" is mean interrupt polls per run, about one per 10,000 VM operations, so a short snippet reads about 1.
