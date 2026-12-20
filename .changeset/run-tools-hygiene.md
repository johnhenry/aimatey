---
'@johnhenry/aimatey-types': minor
'@johnhenry/aimatey-core': minor
'@johnhenry/aimatey-tool-protocols': patch
---

`runTools` loop hygiene (#272, #248). Nothing changes for existing callers: every new behavior is opt-in.

- `stopWhen`: one condition or an array of them, `(state) => boolean | Promise<boolean>`, evaluated after each iteration that ran tools (after `onStepFinish`). `state` is `{ iteration, step, steps, messages, toolCalls, totalUsage, denials }`. When one returns true the run resolves with `status: 'stop-when'` and everything accumulated.
- `onMaxIterations: 'throw' | 'return'`. `'return'` resolves with `status: 'max-iterations'` and the messages, steps, usage and denials so far instead of rejecting with `MAX_TOOL_ITERATIONS_EXCEEDED`. The default stays `'throw'`: a caller that only reads `result.text` would otherwise get an empty string where it used to get an error, with nothing at compile time to point it out.
- `onAbort: 'throw' | 'return'`. `'return'` resolves with `status: 'aborted'` and the completed iterations when the abort signal fires; the default still rejects with the abort error. An abort before the first iteration completes rejects either way (there is no response to return).
- `RunToolsStatus` is now `'completed' | 'stop-when' | 'max-iterations' | 'max-denials' | 'aborted'`, the one field that says how a run ended. Code that switches exhaustively over the old two-member union needs the new cases; the new values only occur when the matching option is set.
- `clock` and `generateId` replace `Date.now()` and `crypto.randomUUID()` for the request metadata the loop stamps, so runs are reproducible in tests. Defaults unchanged.
- `ToolCallGateCall` (and `ToolReviewEvent`) carry the run's abort `signal`, and `createDecisionGate` forwards it to the decision call, so aborting a run cancels a decision in flight.
- #248: a `ToolProtocolOutcome` of kind `'final'` may carry optional `calls` and `results`, which the loop puts in the last step. The `code` protocol now reports the tool calls a snippet made before `final(answer)`; they were missing from `RunToolsStep.toolCalls` / `toolResults`.

New exported types: `RunToolsState`, `RunToolsStopCondition`, `RunToolsCallRecord`.
