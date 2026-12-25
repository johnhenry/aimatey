### qwen3:0.6b

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts | fuel | tools offered | prompt tokens | search hits | filler calls |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| single call | code (arm L) | 10 | 90% (9/10) | 2.0 | 2.0 | 1.0 | 17931 | 13.4 | 0.1 | 0 | 1.0 | 200 | 17659 | - | 0 |
| single call | code (arm O) | 10 | 0% (0/10) | 3.3 | 3.3 | 0.0 | 4272 | 22.5 | 0.1 | 0 | 2.3 | 200 | 2232 | 5/8 | 0 |
| 3-call chain | code (arm L) | 2 | 0% (0/2) | 5.0 | 5.0 | 2.0 | 50697 | 145.3 | 0.3 | 0 | 8.0 | 200 | 45360 | - | 0 |
| 3-call chain | code (arm O) | 2 | 0% (0/2) | 3.0 | 3.0 | 0.0 | 4521 | 29.2 | 0.2 | 0 | 4.0 | 200 | 2091 | 4/4 | 0 |
| fan-out x6 | code (arm L) | 2 | 0% (0/2) | 9.0 | 9.0 | 0.0 | 90045* | 265.4 | 0.8 | 1 | 8.0 | 200 | 85705* | - | 0 |
| fan-out x6 | code (arm O) | 2 | 0% (0/2) | 2.5 | 2.5 | 0.0 | 2851 | 13.0 | 0.1 | 0 | 1.5 | 200 | 1706 | 0/2 | 0 |
| large result aggregate | code (arm L) | 2 | 0% (0/2) | 8.0 | 8.0 | 2.0 | 79439 | 130.5 | 0.4 | 0 | 7.5 | 200 | 73967 | - | 0 |
| large result aggregate | code (arm O) | 2 | 0% (0/2) | 3.5 | 3.5 | 2.5 | 9402 | 33.2 | 0.1 | 0 | 5.0 | 200 | 6515 | 5/5 | 0 |
| error recovery | code (arm L) | 2 | 0% (0/2) | 3.5 | 3.5 | 2.5 | 31644 | 25.0 | 0.2 | 0 | 2.5 | 200 | 31089 | - | 0 |
| error recovery | code (arm O) | 2 | 0% (0/2) | 1.0 | 1.0 | 0.0 | 704 | 1.6 | 0.0 | 0 | - | 200 | 587 | 0/0 | 0 |
| **all tasks** | code (arm L) | 18 | 50% (9/18) | 3.9 | 3.9 | 1.3 | 37942* | 70.3 | 0.2 | 1 | 3.2 | 200 | 36046* | - | 0 |
| **all tasks** | code (arm O) | 18 | 0% (0/18) | 2.9 | 2.9 | 0.3 | 4315 | 21.1 | 0.1 | 0 | 2.5 | 200 | 2451 | 14/19 | 0 |

`*` token counts include an estimate (characters / 4) because the backend did not report usage for every call.

Means are over all runs in the cell, failures included. "steps" is loop iterations, "model calls" is backend requests, "code exec s" is mean time inside the sandbox executor per run (tool time included).

"fuel" is mean interrupt polls per run, about one per 10,000 VM operations, so a short snippet reads about 1.

"prompt tokens" is a mean per run, summed over its model calls. "search hits" is how many `tools.search` calls returned a tool the task needs, of all that returned; "filler calls" counts calls to tools that have nothing to do with the task. Both are totals over the row.

The "all tasks" rows mix 10 repeats of the single call task with 2 of each other task, so they are not an average over the tasks. Compare the arms per task.
