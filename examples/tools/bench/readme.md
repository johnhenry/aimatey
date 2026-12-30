# Tool-protocol benchmark

Compares the `native`, `text` and `code` tool protocols (`bridge.runTools({ protocol })`)
on five fixed tasks with deterministic fake tools and an automatic checker per task
(issue #241, epic #237). The write-up and results are in the docs guide
`guides/tool-protocol-benchmark`.

| Task | Needs |
|---|---|
| `t1-single` | one call |
| `t2-chain` | 3 sequential calls, each using the previous result |
| `t3-fanout` | 6 independent lookups, then a sum |
| `t4-aggregate` | a 200-row tool result; count and sum of one category |
| `t5-recovery` | the first call fails with a hint; the model must retry correctly |

## Run it

```bash
npm install && npx turbo run build --filter=@johnhenry/aimatey-core... \
  --filter=@johnhenry/aimatey-tool-protocols --filter=@johnhenry/aimatey-backend --filter=@johnhenry/aimatey-frontend

# Ollama on localhost:11434 with the model pulled. One run takes tens of seconds on CPU.
npx tsx examples/tools/bench/run.ts --model qwen2.5:3b --repeats 2 --heavy-repeats 1 \
  --out examples/tools/bench/results/qwen2.5-3b.json

# markdown table from a results file
npx tsx examples/tools/bench/run.ts --report examples/tools/bench/results/qwen2.5-3b.json
```

Flags: `--model` (repeatable), `--repeats N` (tasks 1-3), `--heavy-repeats N` (tasks 4-5),
`--timeout-s` per run (default 300), `--max-iterations` (default 8), `--temperature` (default 0.3),
`--tasks t1,t2`, `--protocols native,text,code`, `--arms D,A,B,C` (`code` ablation: A = no outputSchema + legacy prompt, B = outputSchema + legacy, C = no outputSchema + prompt v2, D = both; implies `--protocols code`), `--resume` (skip runs already in `--out`),
`--markdown <file>` with `--report`, `--base-url`, `--hardware`, `--ollama-options <json>` (model options such as `num_ctx`), `--seed N` (repeat *n* sends
seed N + n - 1, the same for every protocol; backends that ignore seeds ignore it).
Arm H is arm D plus `codeProtocol({ retryHint: true })`, and arm S is arm H plus `silentHint: true`
(#252). S is not measured yet. To compare it with the recorded runs of `qwen2.5:3b`, use their settings:

```bash
npx tsx examples/tools/bench/run.ts --model qwen2.5:3b --arms H,S --tasks t5-recovery \
  --heavy-repeats 10 --seed 1 --timeout-s 900 --out examples/tools/bench/results/qwen2.5-3b-t5-silent-hint.json
```

`--resume` refuses a results file recorded with another provider, temperature, seed, timeout,
iteration limit, Ollama options, tool count or (hosted) output limit.

Node's `fetch` gives up when a reply takes more than 300 s to start, whatever `--timeout-s` says;
such a run is recorded as `fetch failed`. On a slow CPU the large-result task (t4) can hit that. To
lift it, preload a module that calls undici's
`setGlobalDispatcher(new Agent({ headersTimeout: 0, bodyTimeout: 0 }))` with `node --import`.

## Large tool sets (#246)

Arms `L` and `O` hide a task's tools among fillers, 200 tools in total (`--tool-count N` for fewer).
`L` lists all of them in the prompt; `O` is `codeProtocol({ onDemandThreshold })`, where the model finds
them with `tools.search`. Both get the same tools in the same order: a shuffle that depends only on
the repeat number.

```bash
# dry run with a scripted model: checks the wiring and shows the prompt sizes, needs no model
npx tsx examples/tools/bench/run.ts --provider fake --arms L,O --repeats 1 --heavy-repeats 1 --out /tmp/dry.json

npx tsx examples/tools/bench/run.ts --model qwen3:0.6b --arms L,O --repeats 5 --heavy-repeats 5 --seed 1 \
  --max-iterations 12 --ollama-options '{"num_ctx":16384}' \
  --out examples/tools/bench/results/qwen3-0.6b-on-demand.json
```

- 200 tools take about 9,000 tokens per model call. Ollama cuts a prompt that is longer than its
  context window without an error, and its default window can be 4096 tokens, so set `num_ctx`.
- On-demand needs at least one more turn, so give both arms more than the default 8 iterations.
- The report adds the tools offered, prompt tokens, search hits (searches that returned a tool the
  task needs, of all searches) and calls to fillers.
- For a hosted model use the flags below; `--max-usd` covers these arms too. Arm `L` sends its long
  prompt with every call, so it costs several times what `O` does.

## Hosted models

`--provider openai` uses the OpenAI backend. It spends money, so it needs a cap:

```bash
# OPENAI_API_KEY must be in the environment; it is never written to the results
npx tsx examples/tools/bench/run.ts --provider openai --model gpt-5.4-mini --max-usd 5 \
  --repeats 10 --heavy-repeats 10 --seed 1 --out examples/tools/bench/results/gpt-5.4-mini.json
```

- Before each model call the guard books the most it can cost: one token per UTF-8 byte of the
  request, plus the full `--max-output-tokens` (default 2000, sent with every call), at the price in
  the model registry. If that could pass `--max-usd`, the call is not made and the benchmark stops.
- Afterwards the booking is replaced by the reported usage at list price. Cached input is not
  discounted, so the figure can be above the invoice. A call that fails, times out or reports no
  usage keeps its full booking.
- The ledger (`<out>.spend.json`, or `--spend-ledger <file>`) is written before and after every call
  and continued by the next run. Point several runs at one ledger to share one cap, one after the
  other. If the file is deleted, edited or written by a second process while a run uses it, the run
  stops at its next call.
- `--resume` compares the ledger with the spend recorded in the results file, and refuses to go on
  when the ledger is missing or shows less.
- A model without its own price in the registry is refused. An API error stops the benchmark
  instead of being recorded as a failed run; fix it and use `--resume`.

The results file is rewritten after every run, so an interrupted run loses at most one run
and `--resume` continues it. A failed, wrong or timed-out run is recorded, never fatal.

## What is recorded per run

success (checker), steps (loop iterations), model calls (backend requests), tool calls (what
the fake tools received), prompt and completion tokens (from the backend's usage, or a
chars/4 estimate flagged `tokensEstimated`), wall time, and for `code` the snippet count, time
inside the sandbox executor, snippet errors and fuel (`CodeRunResult.fuelUsed`: andbox counts about
one per 10,000 VM operations, so a short snippet reads about 1). Also the seed, the machine's load
average when the run started, and for hosted models the cost.

Unit tests for the pure parts (checkers, runner with a scripted backend, aggregation) are in
`tests/unit/tool-bench.test.ts`; the spend guard's are in `tests/unit/tool-bench-spend.test.ts`.
