# @johnhenry/aimatey-native-laya

## 0.4.9

### Patch Changes

- 13d6428: The `/js` backend now asks for `@johnhenry/laya` 0.4 instead of 0.3. laya 0.4 has the same API and needs Node 26 or newer, as this package does. Update both together: `npm install @johnhenry/aimatey-native-laya @johnhenry/laya@^0.4.0`. The ONNX backend is not affected.

## 0.4.8

### Patch Changes

- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [642857c]
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-errors@0.8.1

## 0.4.7

### Patch Changes

- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-native-onnx@0.1.6

## 0.4.6

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-errors@0.7.0
  - @johnhenry/aimatey-native-onnx@0.1.5

## 0.4.5

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-native-onnx@0.1.4

## 0.4.4

### Patch Changes

- Updated dependencies [00f4964]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.4.3

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.4.2

### Patch Changes

- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-errors@0.5.6

## 0.4.1

### Patch Changes

- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.4.0

### Minor Changes

- 6bc4b39: `LayaBackendAdapter` and `LayaJsBackendAdapter` take two new options. `stateFormat: 'prose'` rewrites an object state as sentences before Laya sees it, and `onOverBudget: 'reject'` throws a `ValidationError` (`CONTEXT_LENGTH_EXCEEDED`) instead of running a request that is over the token budget. The defaults (`'json'`, `'warn'`) keep the current behaviour. Prose is read better than nested JSON but makes Laya follow planted instructions much more often, so do not use it with untrusted text; the readme has the numbers. New export: `stateToProse` (#284).

### Patch Changes

- 670a752: The optional peer range for `@receptron/laya` is now `^0.1.2 || ^0.2.0`. With the old `^0.1.2`, installing this package beside `@receptron/laya@0.2.0` (the current release) stopped with an npm peer conflict. `LayaBackendAdapter` was run against 0.1.2 and 0.2.0 with the published weights and returns the same answers on both; no adapter code changed. 0.2.0 adds `answer_confidence` to each wire answer, which stays in `response.raw.answers` (#284).
- 493fded: `LayaBackendAdapter` (the `@receptron/laya` ONNX backend) reports two things the library does silently, as the laya-js backend already does: a nested-JSON state gets a `request-advisory` warning (Laya reads it poorly and answers collapse to mid-scale), and a question whose state, instructions and options clearly exceed the token budget they share (512, or 1024 for the `multilingual` checkpoint) gets a `token-limit-exceeded` warning that names the question. The length check is an estimate from character count, since the session does not expose its tokenizer. Nothing in the request is rewritten (#284).
- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-errors@0.5.4

## 0.3.0

### Minor Changes

- b927f53: Add `LayaJsBackendAdapter` on the new `@johnhenry/aimatey-native-laya/js` subpath: a second Laya decision backend that runs through `@johnhenry/laya` (laya-js) on MLX, WebGPU or CPU, including in a browser. `@johnhenry/laya` is an optional peer dependency, loaded on first use; a `load` function, a `LayaAgent` or a laya-js `Router` can be passed in instead. The existing ONNX `LayaBackendAdapter` is unchanged.

  A nested JSON state gets a `request-advisory` warning (Laya reads it poorly, #284), and a state that fills the token budget, which laya-js cuts off silently, gets a `token-limit-exceeded` warning.

### Patch Changes

- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.2.4

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2

## 0.2.3

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1

## 0.2.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-native-onnx@0.1.3

## 0.2.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-native-onnx@0.1.2

## 0.2.0

### Minor Changes

- b74fe24: `LayaBackendAdapter` repairs:
  - `decide(request, signal)` honours `signal`: it rejects with the signal's `AbortError` before loading, before running `systemOne()`, and after the result arrives (an in-flight ONNX run cannot be cancelled).
  - Answers are built by iterating `request.questions`, so a question Laya did not answer throws a `ProviderError` naming it, rather than going missing.
  - The per-answer `rl_agent` sub-object is kept, per question, under `response.raw.rl_agent`.
  - Declares `capabilities.decisionModels: ['english', 'multilingual', 'typed-decisions']`.
  - `@receptron/laya`'s `systemOne(state, questions)` takes no checkpoint, `task` or `lang`, so `parameters.model` (when it differs from the configured `subfolder`) and `parameters.custom.task` / `lang` now produce `parameter-unsupported` warnings on `response.metadata.warnings` instead of being dropped silently.
  - Corrects the stale module comment that said `noul` answers carry a real `confidence`.

  Also declares `decisionTypes`, `decisionLimits` (20 choice options, 10 score levels, 512 state tokens, 0 images) and `decisionImages: false`, sets `response.provider: 'laya'`, and warns (`capability-unsupported`) when a request carries images.

### Patch Changes

- a75dfb1: Every shipped adapter now sets `IRProvenance.locality` on the hop it adds (#174). Cloud providers declare `'external'`. The OpenAI-compatible family (including LM Studio and OmniRoute), Ollama and the System One adapters derive it from the resolved base URL: `'same-host'` for loopback or a unix socket, `'external'` otherwise, with `servedBy` set to the URL's `host[:port]`. `native-apple`, `native-laya`, `native-node-llamacpp` and the in-browser adapters declare `'in-process'`; `native-model-runner` stamps `'same-host'` (its runner is a child process) on whatever its subclasses build. The function backend takes an optional `locality` config, since only its author knows what the function does.

  Warm-up signals: Ollama reports `MODEL_LOADING` for a 503 "loading model" and for a deadline that expired while `/api/ps` shows the model not resident (also in-band on a stream); `native-model-runner` reports it for a request that arrives while `start()` is still waiting for the process; `native-node-llamacpp` reports it for a request that arrives while another request's load is running, and no longer loads the model twice in that case.

- 07d9bc7: Declare `decisionLimits.maxConcurrency: 1` (one ONNX session), so `Bridge.decideBatch` runs sequentially by default.
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-errors@0.3.0
  - @johnhenry/aimatey-native-onnx@0.1.1

## 0.1.1

### Patch Changes

- 2a4d7e4: Correct two Laya wire-format assumptions that were based on reading source, not running it — caught by adding a real demo app (`examples/laya/triage-demo.ts`) and actually running it against a live `@receptron/laya` response:
  - `noul` answers do not reliably include a `confidence` field on the wire (contrary to the original claim). `LayaBackendAdapter.decide()` now derives one (`max(p, 1-p)`) the same way `LayaFrontendAdapter.fromIR()` already did for the reverse direction.
  - `score` answers' `value` is confirmed as a probability-weighted expected value over the level indices, not necessarily an integer -- already correctly typed at the IR level, but worth confirming live.
  - The RL-agent sub-object Laya answers carry is named `rl_agent` in a live `@receptron/laya` response, not `action` as originally documented (likely a difference between the Python reference this frontend adapter's types model and the TS/ONNX port `native-laya` actually talks to). Still dropped on the way into the IR either way.

## 0.1.0

### Minor Changes

- 6f5e0a9: Add `LayaBackendAdapter`, running ConvAI's Laya typed-decision model in-process via `@receptron/laya` -- a real TypeScript/ONNX Runtime port (github.com/receptron/laya), not a hosted API. No network call, no API key, no Python service.

  Split into two packages: `@johnhenry/aimatey-native-onnx` is a general `onnxruntime-node` integration layer (shared execution-provider/session/cache config, a lazy-load helper, consistent error mapping) not tied to Laya, so a future ONNX-backed adapter shares it rather than reinventing it -- mirroring how `native-model-runner` already generalizes subprocess-based local backends. `@johnhenry/aimatey-native-laya` is the first consumer, implementing only `metadata`/`decide()`/`estimateDecisionCost()` (decision-only, like `TypeSafeBackendAdapter`).

  Both are Node-only, deliberately: `onnxruntime-node` is native bindings and cannot run in a browser. A browser-capable variant needs `onnxruntime-web` instead (WASM/WebGPU, a genuinely different API), which would be a separate package -- see `native-onnx`'s module comment.

  Corrects `LayaFrontendAdapter`'s module comment, which previously assumed Laya needed a new, separately-hosted Python wrapper service before a backend adapter was possible. That assumption is now known wrong; `@receptron/laya` made it unnecessary.

### Patch Changes

- Updated dependencies [6f5e0a9]
- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-native-onnx@0.1.0
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-errors@0.2.3
