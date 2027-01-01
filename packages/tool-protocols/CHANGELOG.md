# @johnhenry/aimatey-tool-protocols

## 0.3.10

### Patch Changes

- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [9616f7c]
- Updated dependencies [694c2d3]
  - @johnhenry/aimatey-utils@0.18.0
  - @johnhenry/aimatey-types@0.19.0

## 0.3.9

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1

## 0.3.8

### Patch Changes

- 8c149d9: Docs: `silentHint` is measured now. With `qwen2.5:3b` it gave no clear gain (2 instead of 1 right answers in 10 runs) and cost about 24% more tokens, so `silentHint` and `retryHint` stay off by default (#252).
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-utils@0.16.0

## 0.3.7

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0

## 0.3.6

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.3.5

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0

## 0.3.4

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0

## 0.3.3

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0

## 0.3.2

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0

## 0.3.1

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0

## 0.3.0

### Minor Changes

- d874709: `codeProtocol({ silentHint: true })`: when a snippet called tools but showed nothing, the feedback names the calls that gave a result and asks for `console.log` or `return`. Off by default, not measured yet (#252).

### Patch Changes

- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-utils@0.9.1

## 0.2.2

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-types@0.13.1

## 0.2.1

### Patch Changes

- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0

## 0.2.0

### Minor Changes

- 31b2184: `codeProtocol` takes a new option `onDemandThreshold`. When `runTools` gets more tools than that number, the system prompt no longer lists them: the snippet finds tools with `tools.search(query)` and `tools.describe(name)` and then calls them as before, through the same validation and gate. New exports: `buildOnDemandCodePrompt`, `searchTools`, `describeTool`, `toolSignature`, `ToolSearchHit`, `TOOL_SEARCH_DEFAULT_LIMIT`, `TOOL_SEARCH_MAX_LIMIT`. Without the option nothing changes. Experimental: its effect on accuracy is not measured yet (#246).
- 857a5fb: `codeProtocol` takes a new option `retryHint` (off by default). When a tool call made by a snippet failed, the feedback message ends with one line that asks the model for a corrected call in a new code block, so a small model is less likely to answer in plain text and end the loop. `true` uses the exported `DEFAULT_RETRY_HINT`; a string replaces it. Experimental: on `qwen2.5:3b` it led to a corrected call in 10 of 10 runs, but to no more right answers and about 5 times the tokens (#252).
- 6667bff: `CodeRunResult` has an optional `fuelUsed`: how much of `limits.fuel` a snippet used. `andboxExecutor` reports it for snippets that finished and for snippets that failed, and leaves it out when the sandbox was stopped before it could report. Existing executors need no change (#253).
- 83bbe43: `IRMessage` takes an optional `trust` label (`'user' | 'tool' | 'third-party'`, exported as `MessageTrust`) that says where the text came from. The `text` and `code` tool protocols set `trust: 'tool'` on the messages they send back with `role: 'user'`, so middleware can tell tool output from the user's own words. The label is carried only: no adapter sends it to a provider, and prompts do not change. The replay backend ignores it, so existing cassettes still match. The caching middleware's default key covers whole messages, so cached entries for the later steps of a `text` or `code` tool loop miss once after the upgrade (#275).

### Patch Changes

- c5b0576: `codeProtocol`: when a snippet's output is longer than `maxLogChars`, the notice now says that the output is incomplete and tells the model to filter, search or compute in code, or to print a long text in parts. With the old `[truncated N chars]` marker, `gpt-5.4-mini` answered from the visible part as if it were everything: 0 of 10 right on a 200-row table, now 10 of 10 (#335). Code that looks for the old marker in the feedback message needs a change.
- a612857: In on-demand mode (`codeProtocol({ onDemandThreshold })`), the prompt says how to call a tool whose name is not a JavaScript identifier (`tools["mail.send-now"]({...})`) when there is such a tool. Otherwise the prompt is unchanged (#246).
- 5cd46e6: Documentation: `onDemandThreshold` now says what was measured (#246). It stays opt-in.
- 459f31b: - cli: `ai-matey --version` and `--help` report the package version instead of 0.0.0.
  - aimatey: `VERSION` matches the package version; the published `repository` field points at `johnhenry/aimatey`.
  - native-apple: builds and type-checks when `@johnhenry/apple-foundation-models` is installed (#280).
  - tool-protocols: the optional `@johnhenry/andbox` peer is now `>=0.1.0`.
- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2

## 0.1.1

### Patch Changes

- 274bc8c: `runTools` loop hygiene (#272, #248). Nothing changes for existing callers: every new behavior is opt-in.
  - `stopWhen`: one condition or an array of them, `(state) => boolean | Promise<boolean>`, evaluated after each iteration that ran tools (after `onStepFinish`). `state` is `{ iteration, step, steps, messages, toolCalls, totalUsage, denials }`. When one returns true the run resolves with `status: 'stop-when'` and everything accumulated.
  - `onMaxIterations: 'throw' | 'return'`. `'return'` resolves with `status: 'max-iterations'` and the messages, steps, usage and denials so far instead of rejecting with `MAX_TOOL_ITERATIONS_EXCEEDED`. The default stays `'throw'`: a caller that only reads `result.text` would otherwise get an empty string where it used to get an error, with nothing at compile time to point it out.
  - `onAbort: 'throw' | 'return'`. `'return'` resolves with `status: 'aborted'` and the completed iterations when the abort signal fires; the default still rejects with the abort error. An abort before the first iteration completes rejects either way (there is no response to return).
  - `RunToolsStatus` is now `'completed' | 'stop-when' | 'max-iterations' | 'max-denials' | 'aborted'`, the one field that says how a run ended. Code that switches exhaustively over the old two-member union needs the new cases; the new values only occur when the matching option is set.
  - `clock` and `generateId` replace `Date.now()` and `crypto.randomUUID()` for the request metadata the loop stamps, so runs are reproducible in tests. Defaults unchanged.
  - `ToolCallGateCall` (and `ToolReviewEvent`) carry the run's abort `signal`, and `createDecisionGate` forwards it to the decision call, so aborting a run cancels a decision in flight.
  - #248: a `ToolProtocolOutcome` of kind `'final'` may carry optional `calls` and `results`, which the loop puts in the last step. The `code` protocol now reports the tool calls a snippet made before `final(answer)`; they were missing from `RunToolsStep.toolCalls` / `toolResults`.

  New exported types: `RunToolsState`, `RunToolsStopCondition`, `RunToolsCallRecord`.

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-types@0.11.0

## 0.1.0

### Minor Changes

- b10e69e: `code` protocol prompt v2: a worked two-step example (fetch and log, then answer in a later reply), a rule never to call `final()` in the same snippet as a tool call whose result has not been seen, and a rule to read result types from the interface instead of guessing. New `codeProtocol({ systemPrompt })` option to supply your own prompt builder; the old prompt is available as the internal `buildLegacyCodePrompt` for ablations.
- 671abac: Add the `code` tool protocol: the model writes JavaScript against a generated `tools.*` API and a `CodeExecutor` runs it. Includes `codeProtocol()`, `registerCodeProtocol()`, `generateToolsInterface()` and `andboxExecutor()` (sandboxed via the optional peer `@johnhenry/andbox` in wasm mode). Every tool call from a snippet goes through the same validation, gate and execute path as native calls.
- 2c0700d: `ToolDefinition.outputSchema` (optional). `aimatey-mcp` carries an MCP tool's `outputSchema` onto its definition and, for such tools, returns `structuredContent` as the result value instead of flattened text. The `code` protocol types tool results from `outputSchema` (`Promise<unknown>` when absent).
- 1b89457: Add the `text` tool protocol (tool calling through a fenced JSON block, for models with no native tool support), `autoProtocol()` (native when the backend supports tools, else text) and `registerTextProtocols()`.

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-utils@0.6.4
