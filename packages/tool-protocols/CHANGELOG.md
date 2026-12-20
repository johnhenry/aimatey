# @johnhenry/aimatey-tool-protocols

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
