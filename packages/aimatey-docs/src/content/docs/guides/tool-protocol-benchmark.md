---
title: "Tool Protocol Benchmark"
description: "Measured comparison of the native, text and code tool protocols for bridge.runTools on two small local models and one hosted model, 10 repeats per cell: results, and which differences are and are not beyond noise."
---

`bridge.runTools()` can drive tools three ways: **native** (the backend's tool-calling API), **text** (tools described in the prompt, the model replies with a JSON block) and **code** (the model writes one JavaScript snippet that calls `tools.name(...)` inside an andbox wasm sandbox). See the [`@johnhenry/aimatey-tool-protocols`](https://github.com/johnhenry/aimatey/tree/main/packages/tool-protocols) readme for how each works. This page measures when each is worth using (issues #241 and #253, epic #237).

**In short** (two 3B local models and `gpt-5.4-mini`, five tasks, 10 repeats per cell):

- With `gpt-5.4-mini` the three protocols had the same success on every task, and `native` used the fewest tokens on four of the five. Use `native` there.
- With the two 3B models, `code` was clearly better than `native` on three tasks: a chain of dependent calls, a fan-out with a sum, and an aggregate over a large result. It was no better on the other two.
- No protocol was best everywhere. On the error recovery task `text` got 10/10 with `llama3.2:3b` where `native` and `code` got 0/10.
- When the 200 rows went into the model's context, no model counted and summed them correctly, `gpt-5.4-mini` included.

The numbers and their limits are in [Ten repeats, three models](#ten-repeats-three-models-issue-253). The sections after it are older and much smaller runs, kept for the record.

## Methodology

Harness: `examples/tools/bench/` (run with `npx tsx examples/tools/bench/run.ts`). Every run builds fresh deterministic fake tools and checks the model's final answer automatically; there is no LLM judge.

| Task | What it needs | Correct when |
|---|---|---|
| single call | one `get_temperature` call | answer contains 58 |
| 3-call chain | `find_user` then `list_orders` then `get_order_total`, each using the previous result | answer contains 284 **and** `get_order_total` was really called with the latest order id |
| fan-out x6 | `get_population` for six cities, then a sum | answer contains 25286 and all six cities were looked up |
| large result aggregate | `list_transactions` returns 200 rows; count and sum of category `travel` | answer contains 34 and 1746 |
| error recovery | `get_balance('1042')` fails with a hint; the retry must use `ACC-1042` | answer contains 731 **and** a valid call succeeded |

The points below describe the [first run](#first-run-one-or-two-repeats); the ten-repeat run says where it differs.

- Backend: local Ollama (`localhost:11434`) through the Ollama backend adapter, CPU only, no GPU, on a shared workstation. Temperature 0.3, up to 8 loop iterations, a per-run timeout (360 s for `qwen2.5:3b`, 240 s for `qwen3.5:0.8b`). Ollama's default context window applied; the adapter does not set `num_ctx`.
- Repeats: `qwen2.5:3b` ran tasks 1 to 3 twice and tasks 4 and 5 once (24 runs). `qwen3.5:0.8b` ran tasks 1 to 3 once (9 runs); it was not run on tasks 4 and 5.
- Every task x protocol run is recorded, including wrong answers, errors and timeouts; a failure never stops the benchmark. Results are in `examples/tools/bench/results/*.json`.
- **Steps** are loop iterations; **model calls** are backend requests; **tool calls** are what the fake tools received. **Tokens** are prompt plus completion from the backend's reported usage. When any call in a run lacked usage (typical after a timeout cut a call off) the whole run's count is a characters/4 estimate and the cell is marked `*`.
- `code` extras: the table's "code exec s" is the mean time spent inside the sandbox executor per run, tool time included. Fuel was not recorded in the first run; later runs record it.
- **Cost** is `$0` for local models and was not computed. Hosted cost is in the ten-repeat run.
- Means include failed runs. Averages over a 100%-failing cell (for example 0% success) describe how the failing runs behaved, not how a working run would.

## Ten repeats, three models (issue #253)

### Setup

- 5 tasks x 3 protocols x 10 repeats for each model: 450 runs. Repeat *n* used seed *n* (1 to 10) for every protocol and model. Temperature 0.3, up to 8 loop iterations.
- `qwen2.5:3b` and `llama3.2:3b`: local Ollama, CPU only (Intel N150, 4 cores), 900 s limit per run, on a machine that was busy with other work.
- `gpt-5.4-mini` (served as `gpt-5.4-mini-2026-03-17`): OpenAI API, at most 2,000 output tokens per call, 300 s limit. The 150 runs cost $0.18 at list price.
- `code` is the current default: prompt v2 and typed results (arm D in the [retest](#retest-code-prompt-v2-and-typed-results-issue-251)).
- **All `code` runs here, local and hosted, used the old notice for cut output**, `[truncated N chars]`. It was replaced afterwards in [#336](https://github.com/johnhenry/aimatey/pull/336); see [the large result task](#the-large-result-task) for what that changes.

Checks made before trusting the table: every cell has exactly 10 runs with seeds 1 to 10, no run is missing or duplicated, and the recorded success matches the expected numbers in the saved answers. 18 runs hit the time limit, all local: 17 on the large result task and one `text` fan-out run. They count as failures. Local runs that had stopped because Node's `fetch` gives up after 300 s without a reply were discarded and redone with the same seed and without that limit. The `qwen2.5:3b` error recovery rows are the same runs as in the [`retryHint` section](#error-recovery-with-retryhint-issue-252).

### Success out of 10

| task | qwen2.5:3b native | text | code | llama3.2:3b native | text | code | gpt-5.4-mini native | text | code |
|---|---|---|---|---|---|---|---|---|---|
| single call | 10 | 10 | 9 | 10 | 6 | 10 | 10 | 10 | 10 |
| 3-call chain | 1 | 4 | **10** | 0 | 8 | **10** | 10 | 10 | 10 |
| fan-out x6 | 0 | 0 | **8** | 0 | 0 | **9** | 10 | 10 | 10 |
| large result aggregate | 0 | 0 | **9** | 0 | 0 | **10** | 0 | 0 | 0 |
| error recovery | 0 | 0 | 0 | 0 | **10** | 0 | 10 | 10 | 10 |

### Mean tokens per run

| task | qwen2.5:3b native | text | code | llama3.2:3b native | text | code | gpt-5.4-mini native | text | code |
|---|---|---|---|---|---|---|---|---|---|
| single call | 422 | 453 | 774 | 314 | 2804 | 932 | 362 | 431 | 903 |
| 3-call chain | 1158 | 1060 | 1311 | 543 | 1616 | 747 | 1278 | 1597 | 2086 |
| fan-out x6 | 909 | 3156* | 1086 | 566 | 4339 | 1185 | 676 | 727 | 1063 |
| large result aggregate | 3316 | 51935* | 922 | 2174* | 2081* | 662 | 2773 | 2838 | 2117 |
| error recovery | 477 | 519 | 941 | 369 | 796 | 946 | 650 | 781 | 1473 |

`*` includes an estimate (characters / 4) for at least one run. Means include failed runs, so a low number next to a low success count is not a saving. Steps, model calls, wall time, fuel and timeouts per cell are in `examples/tools/bench/results/` (`qwen2.5-3b-seeded.md`, `llama3.2-3b-seeded.md`, `gpt-5.4-mini.md`, each with its raw `.json`).

### Which differences are beyond noise

Two protocols were compared within one task and one model with Fisher's exact test (two-sided). That is 45 comparisons, so the bar used is p < 0.0011 (0.05 / 45). With 10 runs per cell, only large gaps can pass it: 0 against 7 does not, 0 against 8 does.

**Beyond noise:**

| task | qwen2.5:3b | llama3.2:3b |
|---|---|---|
| 3-call chain | `code` 10 over `native` 1 | `code` 10 over `native` 0; `text` 8 over `native` 0 |
| fan-out x6 | `code` 8 over `native` 0 and `text` 0 | `code` 9 over `native` 0 and `text` 0 |
| large result aggregate | `code` 9 over `native` 0 and `text` 0 | `code` 10 over `native` 0 and `text` 0 |
| error recovery | none | `text` 10 over `native` 0 and `code` 0 |

**Not beyond noise:**

- Every success comparison on `gpt-5.4-mini`: the counts are equal. Four tasks were too easy to separate the protocols and one was failed by all three.
- `code` 10 against `text` 4 on the `qwen2.5:3b` chain (p = 0.011): suggestive, but it does not pass the bar for 45 comparisons.
- `text` 4 against `native` 1 on the same chain (p = 0.30), and `code` 10 against `text` 8 on the `llama3.2:3b` chain (p = 0.47).
- `text` 6 against 10 on the `llama3.2:3b` single call (p = 0.09). All four failures repeated calls until the 8 iterations ran out, and the successful runs repeated them too (2,800 tokens against 314), so the extra cost is real even though the success gap is not established.
- `code` 9 against 10 on the `qwen2.5:3b` single call.

These tests say how repeatable a result is for this exact prompt, model and temperature. They say nothing about other tasks: there is one prompt per task, and five hand-picked tasks are not a sample of anything. For the same reason the totals over all tasks (for example `code` 36/50 against `native` 11/50 on `qwen2.5:3b`) depend on which tasks were picked and are not used as evidence here.

### What happened in each task

- **Single call.** `code` works but costs more: 2.5 times the tokens of `native` on `gpt-5.4-mini`, because the prompt carries a typed interface and an example.
- **3-call chain.** The 3B models mostly made the dependent calls together with guessed ids under `native`, then answered that alice had no orders. In `code` one snippet passes each result to the next call. The earlier retest had this cell at 1/3; two of those three runs had hit a 360 s limit, and none did here.
- **Fan-out x6.** `qwen2.5:3b` fetched all six numbers under `native` and added them wrongly; `llama3.2:3b` did that in three runs and made at most one lookup in the other seven. In `code` the sum is computed, not guessed.
- **Error recovery.** Under `native` and `code` both small models told the user the right id format instead of retrying. `llama3.2:3b` retried in all 10 `text` runs, `qwen2.5:3b` in none, so this depends on the model as much as on the protocol. `gpt-5.4-mini` retried every time.
- **Tokens on `gpt-5.4-mini`.** Runs were almost identical to each other, so these differences are not noise: `code` used 1.6 to 2.5 times the tokens of `native` on the four tasks that all protocols solved. Its one saving in model calls was on the chain (3.3 against 4.0).
- **Wall time** on the local models is not compared: the machine's load average ranged widely during the runs.

### The large result task

This is the task the `code` protocol is meant for: 200 rows that never need to enter the prompt.

- `native` and `text` got 0/30 each over the three models. `gpt-5.4-mini` read all the rows and gave answers such as `count=28 sum=1490`; the right answer is 34 and 1746. `qwen2.5:3b` with `text` timed out in all 10 runs: seven asked for the 200 rows 7 to 41 times in one reply, and three never finished the first reply.
- `code` got 19/20 on the two 3B models, which filtered and summed in the snippet.
- `code` got 0/10 on `gpt-5.4-mini`. It logged the raw result first, as the prompt's log-first rule suggests, saw only the first 4,000 characters followed by the old `[truncated N chars]` notice, and answered from those rows. With the notice from #336 and the same seeds it got 10/10, at about 4,100 tokens per run instead of 2,100. That run was made for #336 and is reported there.
- The new notice should not matter for the local `code` numbers above: none of those runs on this task used more than 1,040 tokens in total, which leaves no room for 4,000 characters of output. The local runs were not repeated with it.

## First run: one or two repeats

### qwen2.5:3b (supports native tools)

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts |
|---|---|---|---|---|---|---|---|---|---|---|
| single call | native | 2 | 100% (2/2) | 2.0 | 2.0 | 1.0 | 422 | 26.4 | - | 0 |
| single call | text | 2 | 100% (2/2) | 2.0 | 2.0 | 1.0 | 447 | 16.3 | - | 0 |
| single call | code | 2 | 100% (2/2) | 2.0 | 2.0 | 1.0 | 646 | 25.8 | 0.3 | 0 |
| 3-call chain | native | 2 | 0% (0/2) | 2.0 | 2.0 | 3.0 | 844 | 106.2 | - | 0 |
| 3-call chain | text | 2 | 100% (2/2) | 4.0 | 4.0 | 3.0 | 1630 | 92.3 | - | 0 |
| 3-call chain | code | 2 | 0% (0/2) | 3.5 | 3.5 | 6.0 | 2677* | 324.0 | 0.5 | 1 |
| fan-out x6 | native | 2 | 0% (0/2) | 2.0 | 2.0 | 6.0 | 928 | 113.0 | - | 0 |
| fan-out x6 | text | 2 | 0% (0/2) | 2.0 | 2.0 | 6.0 | 855 | 112.8 | - | 0 |
| fan-out x6 | code | 2 | 0% (0/2) | 1.0 | 1.0 | 6.0 | 383 | 69.7 | 0.2 | 0 |
| large result aggregate | native | 1 | 0% (0/1) | 2.0 | 2.0 | 1.0 | 2678* | 328.7 | - | 0 |
| large result aggregate | text | 1 | 0% (0/1) | 2.0 | 2.0 | 47.0 | 117595* | 360.0 | - | 1 |
| large result aggregate | code | 1 | 0% (0/1) | 1.0 | 1.0 | 1.0 | 384 | 78.8 | 0.2 | 0 |
| error recovery | native | 1 | 0% (0/1) | 2.0 | 2.0 | 1.0 | 476 | 39.0 | - | 0 |
| error recovery | text | 1 | 0% (0/1) | 2.0 | 2.0 | 1.0 | 514 | 37.9 | - | 0 |
| error recovery | code | 1 | 0% (0/1) | 1.0 | 1.0 | 1.0 | 322 | 27.7 | 0.2 | 0 |
| **all tasks** | native | 8 | 25% (2/8) | 2.0 | 2.0 | 2.8 | 943* | 107.4 | - | 0 |
| **all tasks** | text | 8 | 50% (4/8) | 2.5 | 2.5 | 8.5 | 15497* | 105.1 | - | 1 |
| **all tasks** | code | 8 | 25% (2/8) | 1.9 | 1.9 | 3.5 | 1015* | 118.2 | 0.3 | 1 |

`*` tokens include an estimate (characters / 4) for at least one run in the cell. Means are over all runs in the cell, failures included.

### qwen3.5:0.8b (partial: tasks 1 to 3, one repeat)

| task | protocol | runs | success | steps | model calls | tool calls | tokens | wall s | code exec s | timeouts |
|---|---|---|---|---|---|---|---|---|---|---|
| single call | native | 1 | 100% (1/1) | 2.0 | 2.0 | 1.0 | 787 | 30.5 | - | 0 |
| single call | text | 1 | 0% (0/1) | 1.0 | 1.0 | 0.0 | 207* | 240.0 | - | 1 |
| single call | code | 1 | 100% (1/1) | 2.0 | 2.0 | 1.0 | 1444 | 173.5 | 0.7 | 0 |
| 3-call chain | native | 1 | 100% (1/1) | 4.0 | 4.0 | 3.0 | 2391 | 56.0 | - | 0 |
| 3-call chain | text | 1 | 0% (0/1) | 2.0 | 2.0 | 1.0 | 758* | 240.0 | - | 1 |
| 3-call chain | code | 1 | 0% (0/1) | 1.0 | 1.0 | 0.0 | 399* | 240.0 | 0.0 | 1 |
| fan-out x6 | native | 1 | 0% (0/1) | 1.0 | 1.0 | 0.0 | 100* | 240.0 | - | 1 |
| fan-out x6 | text | 1 | 0% (0/1) | 2.0 | 2.0 | 6.0 | 787* | 240.0 | - | 1 |
| fan-out x6 | code | 1 | 0% (0/1) | 1.0 | 1.0 | 0.0 | 314* | 240.0 | 0.0 | 1 |
| **all tasks** | native | 3 | 67% (2/3) | 2.3 | 2.3 | 1.3 | 1093* | 108.8 | - | 1 |
| **all tasks** | text | 3 | 0% (0/3) | 1.7 | 1.7 | 2.3 | 584* | 240.0 | - | 3 |
| **all tasks** | code | 3 | 33% (1/3) | 1.3 | 1.3 | 0.3 | 719* | 217.8 | 0.2 | 2 |

The 0.8B model is a "thinking" model and the Ollama adapter does not turn thinking off, so most of its failures are runs that hit the 240 s timeout while generating. Its numbers mostly measure that, not tool-protocol quality. One run per cell cannot separate protocols.

### What the first run showed

These readings are from November 2026, on 1 to 2 runs per cell, with the older `code` prompt and untyped results. The ten-repeat run replaces them where they differ.

- **Nothing here shows `code` beating `native` or `text`.** On `qwen2.5:3b` the pooled success was native 2/8, text 4/8, code 2/8. With cells of one or two runs, those differences are inside noise. The smolagents-style claim that code needs about 30% fewer steps is not supported by this data: `code` used 1.9 model calls per run against native's 2.0 and text's 2.5, but `code` runs also mostly failed, and a failed run can end early.
- **Single call (2 runs each, 3B):** all three protocols succeeded. All three took 2 model calls; `code` used about 50% more tokens (646 vs 422) because its prompt carries a generated TypeScript API, and its wall time was similar to native's here (about 26 s).
- **3-call chain (3B):** `text` was the only protocol that succeeded (2/2). `native` made all three tool calls within 2 model calls, so the later calls cannot have used the earlier results; it answered wrongly both times (once with a wrong total, once claiming alice had no orders). `code` failed both times (one wrong snippet that concluded no orders existed, one timeout). Do not read this as "text is better at chains": it is two runs.
- **Fan-out x6 (3B):** all three failed all runs, and the failures are arithmetic or snippet bugs, not tool use: the `native` and `text` answers listed the six right numbers but added them wrongly (24486, 24686, 24786 instead of 25286), and both `code` runs wrote a sum that concatenated objects (`0[object Object]...`). All six lookups happened in every run (6 tool calls). `code` used one model call where the others used two, which is the structural saving code actions are meant to give (the snippet makes all calls itself), but it did not turn into a correct answer. The failures show a 3B model is the limiting factor.
- **Large result (3B, 1 run each):** all failed. `native` failed with an Ollama `fetch failed` after about 329 s, which is the large prompt being processed too slowly on CPU (so slow-prompt-processing, not a protocol property). `text` made 47 tool calls across just 2 model calls (apparently a runaway array of repeated calls), which put roughly 117k estimated tokens of 200-row results into the next prompt, and timed out. `code` finished quickest (79 s, one model call, about 0.4k tokens) but returned the template placeholder `count=<count> sum=<totalAmount>`, so it was wrong. The cost-side observation is real but narrow: with `code`, the 200 rows never reached the model, so the prompt stayed small. That only matters if the model then gets the aggregate right, which it did not here.
- **Error recovery (3B, 1 run each):** all failed, and none retried. Each protocol surfaced the tool's error hint to the model; the model reported the error (`native`, `code`) or echoed a placeholder (`text`) instead of retrying with `ACC-1042`. This task did not discriminate between protocols.
- **Sandbox overhead:** the executor itself was cheap (mean 0.2 to 0.5 s per run, including tool time). The wall-time cost of `code` came from model generation, not the sandbox.
- **0.8B (partial):** `native` succeeded on 2 of 3 runs; `text` 0 of 3 and `code` 1 of 3, mostly timeouts. See the caveat above.

## Retest: `code` prompt v2 and typed results (issue #251)

The first run left an obvious suspect: the `code` rows measured a minimal prompt, and the bench tools declared no `outputSchema`, so every result was typed `Promise<unknown>`. Several failures looked caused by that (summing objects with `+`, calling `final()` in the same snippet that fetched the data, a literal `count=<count> sum=<totalAmount>` answer). This section fixes those two things in a principled way and re-measures. The tasks and checkers were not changed.

### What changed

- **`outputSchema` on every bench tool** (`examples/tools/bench/tasks.ts`), accurate to what the tool returns (a unit test checks the real results against the schemas). The generated interface now reads, for example, `get_population(input: { city: string }): Promise<{ city: string; thousands: number | null }>`. Tool results are the same values as before; `native` and `text` do not use `outputSchema`, so their first-run numbers remain valid (one native re-run on t1 and t5 behaved the same: t1 correct, t5 failed, two model calls each).
- **Prompt v2** (the new default of `buildCodePrompt`): a worked two-step example (first reply fetches and `console.log`s; the model finishes in a later plain-text reply after reading the output), a rule never to call `final()` in the same snippet as a tool call whose result has not been seen, a rule to read result types from the interface and not guess shapes, and a note that `final(answer)` is optional sugar whose argument is the answer text. `codeProtocol({ systemPrompt })` accepts a custom builder; the old prompt is kept as the `@internal` `buildLegacyCodePrompt` so this ablation is reproducible.

### Experiment

`qwen2.5:3b`, local Ollama, CPU only, temperature 0.3 (unseeded), 360 s timeout, 3 repeats of each of the five tasks per arm (60 runs, `code` protocol only). Arm A is the original configuration re-run with the same harness for comparability. The run took about 1 h 50 min on a shared machine; another heavy job was using the CPU for part of it, so wall times are noisy and some timeouts may be contention.

| arm | outputSchema | prompt | t1 single | t2 chain | t3 fan-out | t4 aggregate | t5 recovery | total | model calls | tokens | wall s | timeouts |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A (original) | no | legacy | 2/3 | 0/3 | 0/3 | 3/3 | 0/3 | 5/15 | 1.6 | 836 | 93 | 2 |
| B | yes | legacy | 3/3 | 0/3 | 2/3 | 2/3 | 0/3 | 7/15 | 1.5 | 681 | 79 | 1 |
| C | no | v2 | 3/3 | 0/3 | 0/3 | 1/3 | 0/3 | 4/15 | 2.5 | 1588 | 145 | 4 |
| D | yes | v2 | 2/3 | 1/3 | 3/3 | 3/3 | 0/3 | 9/15 | 1.9 | 1005 | 123 | 2 |

Model calls, tokens (some estimated, characters / 4) and wall seconds are means per run over all 15 runs, failures included. The full per-cell table (steps, tool calls, code executor time) is in `examples/tools/bench/results/qwen2.5-3b-code-arms.md`; raw runs in `qwen2.5-3b-code-arms.json`. For reference, the first run's pooled `qwen2.5:3b` success was native 2/8, text 4/8, code 2/8 (1 to 2 repeats per cell).

### What the data shows

- **Both changes together helped; neither alone clearly did.** D (typed results plus v2) got 9/15 against A's 5/15, the best arm. Typed results alone (B) got 7/15. The prompt alone (C) got 4/15, no better than the original. That fits the mechanism: the prompt's "read result types from the interface" rule has nothing to read when results are `unknown`, and its log-first rule adds a model call (C averaged 2.5 calls and more timeouts) without the types that make the second look useful.
- **Fan-out is the clearest effect: A 0/3, C 0/3, B 2/3, D 3/3.** Without types (A, C) the answers were again `[object Object][object Object]...` or `0[object Object]...` even under v2, so the prompt alone does not fix it; with typed results the model summed `thousands` fields instead of concatenating objects. In D it did so in one model call (the sum is computed in the snippet), which is the structural saving code actions are meant to give, now with correct answers.
- **t4 aggregate is not evidence of anything.** A scored 3/3 here although the first run's single A run returned the `count=<count> sum=<totalAmount>` placeholder, so that failure is intermittent, not deterministic. B's one miss was the same placeholder answer (`count=<count> sum=<sum>`), i.e. `final()` or a template answered before the data was read. D had 3/3 (each using two model calls: fetch and compute, then answer).
- **Error recovery stays 0/3 in every arm, and prompt v2 did not change that.** Tracing one run of the current default configuration: the model's first snippet calls `get_balance({ accountId: '1042' })`; it receives `Error (Error): Invalid account id '1042': expected the form ACC-NNNN, e.g. ACC-1042`, and then replies in plain text asking the user for the correct id. Replying with plain text is the "I am done" signal in this protocol, and v2's own instruction that plain text is the way to answer likely made that exit more attractive. The retry was never attempted. This is a model-behaviour limit at 3B (all three protocols failed this task in the first run too), not a typing problem.
- **3-call chain is still mostly out of reach: D 1/3, others 0/3.** The failures are two kinds. Arms A and B answered nonsense text (`Processing complete.`, `Operation completed`, `Order total is displayed here`) after one snippet made all three calls without logging the final value (3 tool calls, 1 model call): the same "finish before looking" pattern. With v2 (C and D) the model usually did read output, but runs hit the 360 s timeout (C 3/3, D 2/3 timed out), so some of this is slowness on a loaded CPU. A traced run of D succeeded: one snippet chained the three calls, logged the total, and the next reply answered `284`.
- **Cost.** v2 makes the prompt longer (D averaged about 1000 tokens per run against 836 for A) and adds a model call on tasks where the first snippet used to finish alone. Typed results alone (B) were the cheapest arm: 1.5 model calls and 681 tokens per run.
- **Timeouts and wall time are confounded** by other load on the machine during the run; compare them only roughly.

### Honest reading

With 3 repeats per cell, one 3B model and an unseeded temperature, a difference of one or two runs is noise. What is reasonably supported: the original `code` result was depressed by untyped results (B and D beat A and C on fan-out, the task most about types), and that the prompt rules did not help on their own. What is not supported: that `code` now beats `native` or `text` (the baselines have 1 to 2 repeats, 8 runs each, and were not re-run in full), or that v2 specifically is better than the legacy prompt once results are typed (D 9/15 vs B 7/15 is two runs). The remaining failures (error recovery, the 3-call chain) are about the model not retrying after an error and not reliably chaining and reading values, which this prompt does not fix. A larger or code-tuned model, and 10 or more repeats, remain the real test.

## Error recovery with `retryHint` (issue #252)

`codeProtocol({ retryHint: true })` ends the feedback after a failed tool call with a line that asks for a corrected call in a new code block. This run measures it on the error recovery task alone.

`qwen2.5:3b`, local Ollama, CPU only (Intel N150, 4 cores), temperature 0.3, 8 loop iterations, 10 repeats per arm (40 runs). Repeat *n* used seed *n* in every arm. The first pass had a 360 s limit; the 7 runs that hit it (4 with the hint, 1 in each other arm) were redone with the same seed and a 900 s limit, because the machine was busy with other work (load average 4 to 27 on 4 cores). No run in the table timed out.

| arm | success | runs that made a valid call | model calls | tool calls | tokens | wall s |
|---|---|---|---|---|---|---|
| `native` | 0/10 | 0/10 | 2.0 | 1.0 | 477 | 61 |
| `text` | 0/10 | 0/10 | 2.0 | 1.0 | 519 | 69 |
| `code` | 0/10 | 0/10 | 2.0 | 1.0 | 941 | 62 |
| `code` with `retryHint` | 0/10 | 10/10 | 6.1 | 5.7 | 4535 | 175 |

- **The hint does what it says.** Without it, all 30 runs made one bad call and then asked the user for the right id. With it, all 10 runs went on to make a call the tool accepted.
- **It does not finish the task.** In two traced runs the corrected snippet was `await tools.get_balance({ accountId: 'ACC-1042' });` with no `console.log` and no `return`. The model was told "The code ran and produced no output and no return value", took that for another failure, and tried made-up ids such as `ACC-1234`. Six of the 10 runs used up all 8 iterations; the other four gave up and asked the user.
- **It costs more**: about 5 times the tokens and 3 times the model calls, for no extra success.

So `retryHint` stays off by default. The two traced runs pointed at the message for a snippet that ran but showed nothing. `codeProtocol({ silentHint: true })` changes that message. Raw runs are in `examples/tools/bench/results/qwen2.5-3b-t5-retry-hint.json`.

### With `silentHint` as well

The same task, model, seeds, temperature and limits, on another machine: AMD Ryzen Z1 Extreme, CPU only, limited to 5 cores and 3 GB. Both arms ran there, 10 repeats each. No run timed out.

| arm | success | used up all 8 iterations | model calls | tool calls | tokens | wall s |
|---|---|---|---|---|---|---|
| `code` with `retryHint` | 1/10 | 6/10 | 6.3 | 5.9 | 4666 | 27 |
| `code` with `retryHint` and `silentHint` | 2/10 | 8/10 | 7.2 | 10.8 | 5776 | 25 |

- **No clear gain.** One more right answer in 10 runs is within chance.
- **It costs more**: about 24% more tokens and nearly twice the tool calls. The hint asks for the call again, so a tool with side effects can run twice.
- Compare the arms within this table only. The times are not comparable with the table above, because the machine is a different one.

Both hints stay off by default. This is one small model on one task; a larger model may behave differently. Raw runs are in `examples/tools/bench/results/qwen2.5-3b-t5-silent-hint.json`.

## 200 tools: full prompt or on-demand (issue #246)

`codeProtocol({ onDemandThreshold })` keeps a large tool set out of the prompt and lets the model find tools with `tools.search`. Two arms hide each task's tools among fillers, 200 tools in total: L lists all of them, O is on-demand. Both get the same tools in the same order and the same seed.

**Prompt size.** With a scripted model that solves every task, on-demand needs one more model call and far fewer prompt tokens: about 2,900 per run against 20,400 (estimated, characters / 4).

**One small model.** `qwen3:0.6b`, local Ollama, temperature 0.3, seeds from 1, context window 16,384, at most 2,000 output tokens per call and 12 iterations:

| task | full prompt (L) | on-demand (O) |
|---|---|---|
| single call, 10 repeats | 9/10 | 0/10 |
| the other four tasks, 2 repeats each | 0/8 | 0/8 |
| prompt tokens per run, single call | 17,659 | 2,232 |
| searches that returned a needed tool, all 18 runs | - | 14/19 |

In the single call task the model completed a search in 6 of the 10 on-demand runs, and the needed tool was among the results in 3. It never called the tool; it made up a temperature instead.

**What this does not show.** This model is too small for the other four tasks with either prompt, so they say nothing about the two arms. Five repeats of all tasks were planned; after two the other tasks were dropped, because they always failed and the machine was short of memory, and the single call task was taken to ten. No larger or hosted model was run. On-demand stays opt-in and has no default threshold. The "all tasks" rows of the report next to the raw runs mix 10 repeats of one task with 2 of the others, so compare the arms per task. Raw runs are in `examples/tools/bench/results/qwen3-0.6b-on-demand.json`.

## Recommendations, and how far they go

- **Capable model with native tool calling: use `native`.** On `gpt-5.4-mini` nothing beat it and it was the cheapest on every task it solved.
- **Small local model (about 3B): try `code` when the work is chained calls, many lookups that are combined, or anything computed over a large result.** On those three tasks it was right in 56 of 60 runs, against 1 of 60 for `native`. It needs the sandbox dependency, costs more for a single call, and did not help with a call that fails and has to be corrected.
- **No native tool calling: `text` is the fallback** if `code` is not an option. It beat `native` on two tasks with `llama3.2:3b` and on none with `qwen2.5:3b`, so test it on your model. `autoProtocol()` chooses between `native` and `text`; it never picks `code`.
- **Large tool results: do not leave the counting to the model**, whichever protocol is used. Aggregate in the tool, or use `code`.

What this does not show: anything about other hosted models, models between 3B and `gpt-5.4-mini`, other prompts for the same tasks, or real tools.

## Limitations

- The ten-repeat run covers two small local models and one hosted model, one prompt per task, five tasks. Repeats vary only the seed. OpenAI treats the seed as best effort.
- The notes below are about the first run and the retest.

- Sample size: 1 to 3 runs per cell, one 3B model and a partial 0.8B model.
- Timeouts (360 s and 240 s) cut off slow runs; some failures are slowness, not wrong behavior.
- Default Ollama context window; the large-result task may have been truncated for `native` and `text` in ways that depend on that setting.
- Prompts, tool descriptions and the code protocol's generated API are fixed wordings; results can move with prompt changes (the retest shows they do). The retest compared only two prompts and did not tune the tasks or checkers.
- The retest arms were run sequentially on a shared machine, so arm order and background load are confounded with the arm.
- Temperature 0.3 with no seed: repeats are not reproducible run for run.
- Ollama's default context window also applied to the ten-repeat local runs.

## Reproduce

```bash
npm install && npx turbo run build --filter=@johnhenry/aimatey-core... \
  --filter=@johnhenry/aimatey-tool-protocols --filter=@johnhenry/aimatey-backend --filter=@johnhenry/aimatey-frontend
npx tsx examples/tools/bench/run.ts --model qwen2.5:3b --repeats 10 --heavy-repeats 10 --seed 1 \
  --timeout-s 900 --out my-results.json
npx tsx examples/tools/bench/run.ts --report my-results.json
```

For `gpt-5.4-mini` see "Hosted models" in `examples/tools/bench/readme.md`; it needs an API key and a spend cap. The committed `gpt-5.4-mini.json` joins five results files, one per task. A run on current `main` uses the new notice for cut output, so expect a different `code` result on the large result task.

The `code` ablation arms (A to D above, `--arms` runs only the `code` protocol and records the arm per run):

```bash
npx tsx examples/tools/bench/run.ts --model qwen2.5:3b --arms D,A,B,C --repeats 3 --heavy-repeats 3 \
  --timeout-s 360 --resume --out examples/tools/bench/results/qwen2.5-3b-code-arms.json
```

See `examples/tools/bench/readme.md` for all flags, including `--resume`.
