### gpt-5.4-mini

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts | fuel | cost $ |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| single call | native | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 362 | 2.0 | - | 0 | - | 0.0035 |
| single call | text | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 431 | 2.0 | - | 0 | - | 0.0044 |
| single call | code | 10 | 100% (10/10) | 2.0 | 2.0 | 1.0 | 903 | 1.9 | 0.1 | 0 | 1.0 | 0.0081 |
| 3-call chain | native | 10 | 100% (10/10) | 4.0 | 4.0 | 3.0 | 1278 | 3.6 | - | 0 | - | 0.0119 |
| 3-call chain | text | 10 | 100% (10/10) | 4.0 | 4.0 | 3.0 | 1597 | 3.4 | - | 0 | - | 0.0152 |
| 3-call chain | code | 10 | 100% (10/10) | 3.3 | 3.3 | 3.0 | 2086 | 3.1 | 0.1 | 0 | 2.4 | 0.0196 |
| fan-out x6 | native | 10 | 100% (10/10) | 2.0 | 2.0 | 6.0 | 676 | 2.2 | - | 0 | - | 0.0099 |
| fan-out x6 | text | 10 | 100% (10/10) | 2.0 | 2.0 | 6.0 | 727 | 2.0 | - | 0 | - | 0.0094 |
| fan-out x6 | code | 10 | 100% (10/10) | 2.0 | 2.0 | 6.0 | 1063 | 1.9 | 0.1 | 0 | 1.0 | 0.0108 |
| large result aggregate | native | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 2773 | 1.8 | - | 0 | - | 0.0217 |
| large result aggregate | text | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 2838 | 1.7 | - | 0 | - | 0.0227 |
| large result aggregate | code | 10 | 0% (0/10) | 2.0 | 2.0 | 1.0 | 2117 | 2.0 | 0.1 | 0 | 1.0 | 0.0174 |
| error recovery | native | 10 | 100% (10/10) | 3.0 | 3.0 | 2.0 | 650 | 2.7 | - | 0 | - | 0.0067 |
| error recovery | text | 10 | 100% (10/10) | 3.0 | 3.0 | 2.0 | 781 | 2.4 | - | 0 | - | 0.0083 |
| error recovery | code | 10 | 100% (10/10) | 3.0 | 3.0 | 2.0 | 1473 | 2.7 | 0.1 | 0 | 2.0 | 0.0137 |
| **all tasks** | native | 50 | 80% (40/50) | 2.6 | 2.6 | 2.6 | 1148 | 2.5 | - | 0 | - | 0.0537 |
| **all tasks** | text | 50 | 80% (40/50) | 2.6 | 2.6 | 2.6 | 1275 | 2.3 | - | 0 | - | 0.0600 |
| **all tasks** | code | 50 | 80% (40/50) | 2.5 | 2.5 | 2.6 | 1528 | 2.3 | 0.1 | 0 | 1.5 | 0.0696 |

Means are over all runs in the cell, failures included. "steps" is loop iterations, "model calls" is backend requests, "code exec s" is mean time inside the sandbox executor per run (tool time included).

"fuel" is mean interrupt polls per run, about one per 10,000 VM operations, so a short snippet reads about 1.

"cost $" is the sum over the runs in the row, at list price with no discount for cached input.
