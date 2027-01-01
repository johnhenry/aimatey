# @johnhenry/aimatey-patterns

## 0.4.3

### Patch Changes

- 3b6d948: The examples in the comments and readmes name current models instead of retired ones, such as `claude-3-5-sonnet-20241022` and `gpt-4` (#638). Nothing else changes.
- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [9616f7c]
- Updated dependencies [694c2d3]
- Updated dependencies [642857c]
  - @johnhenry/aimatey-core@0.19.0
  - @johnhenry/aimatey-utils@0.18.0
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-errors@0.8.1

## 0.4.2

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-types@0.18.1

## 0.4.1

### Patch Changes

- Updated dependencies [61353bf]
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-core@0.17.0
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.4.0

### Minor Changes

- fc870ed: **Breaking:** when every backend of a `Router` fails, the error has all failures, also with `fallbackStrategy: 'sequential'`, the default (#440).

  `chat()` and `execute()` throw a `RouterError` with the code `ALL_BACKENDS_FAILED`, as `'parallel'` does. `backendErrors` has the error of each backend, the first one first. Before, they threw the error of the last backend, so a retry was skipped when only an earlier backend could have answered it. Now `isRetryable` is `true` if it is for one of them. The same goes for `'custom'`, and for `embed()` and `decide()` when more than one backend was tried. With `fallbackStrategy: 'none'` nothing changes.

  **How to adapt:** code that checks the class, the `code` or a field such as `retryAfter` of the error finds them in `backendErrors`:

  ```ts
  import { decisiveFailure, RateLimitError } from '@johnhenry/aimatey-errors';

  try {
    await bridge.chat(request);
  } catch (error) {
    // The last failure that a retry can help with, or else the last one. Other errors as they are.
    if (decisiveFailure(error) instanceof RateLimitError) {
      // ...
    }
  }
  ```

  - `decisiveFailure()` is new in `aimatey-errors`. `toUserMessage()` uses it.
  - The HTTP handlers and `ai-matey proxy` answer with the status and the text of that failure, so clients still get a 429 or a 400 and not a 500. This is new for `'parallel'` and for a router with one backend, where it was a 500 or 502.
  - The last `error` chunk of a stream is still that of the last backend. Its `details.retryable` is `true` if a retry can help with one of the backends.
  - `isRateLimitError()`, `isNetworkError()`, `isServerError()` and `createRetryPredicate()` of the retry middleware look at that failure too. `createEmulatedDecisionBackend()` over a router still asks again without a parameter that the model refuses.
  - `createChatHandler()` gives the client the text of that failure. `createChatAction()` now throws a plain `Error` with that text, masked like that of `createChatHandler()`, and logs the error itself with `console.error`. **If you catch its errors** to read a `code` or another field, call `bridge.chat()` yourself.

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [6854b74]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-core@0.16.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.3.12

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-core@0.15.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.3.11

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-core@0.14.2

## 0.3.10

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1

## 0.3.9

### Patch Changes

- Updated dependencies [016b544]
- Updated dependencies [56ea99e]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1

## 0.3.8

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.3.7

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-core@0.12.1
  - @johnhenry/aimatey-errors@0.5.8

## 0.3.6

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-core@0.12.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.3.5

### Patch Changes

- Updated dependencies [99f1b4f]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.3.4

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1

## 0.3.3

### Patch Changes

- 2d5e955: The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

  New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.

- Updated dependencies [2d5e955]
  - @johnhenry/aimatey-utils@0.8.1
  - @johnhenry/aimatey-core@0.10.1

## 0.3.2

### Patch Changes

- Updated dependencies [c6ac2ed]
- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.3.1

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
- Updated dependencies [459f31b]
  - @johnhenry/aimatey-core@0.9.1
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4

## 0.3.0

### Minor Changes

- d3d6829: Add `createEscalatingDecisionBackend(tiers, { policy })`: a decision backend that answers with the first tier and sends only the uncertain questions to the next. The policy reads the signals an answer carries (`choice`: top probability, margin between the top two, confidence; `score`: top probability, confidence; `noul`: an uncertain band or confidence) plus an optional `shouldEscalate` callback. `metadata.custom.decisionTiers` says which tier answered each question. `scope: 'request'` reruns every question instead, `onTierError` picks between passing over a failing tier and rejecting, and an abort always rejects. It is a `BackendAdapter`, so `Bridge.decide()`, `decideBatch()` and `createDecisionGate()` use it unchanged. `decisionEscalationReason(answer, policy)` is the pure check.

  **Behaviour change, potentially breaking:** `createEmulatedDecisionBackend` now asks the chat model for the probability that a `noul` answer is yes and returns that number as `value`, where it used to ask true/false and return exactly 1 or 0. Code that compared an emulated `noul` value with `=== 1` / `=== 0` should compare against a threshold, or pass `noul: 'boolean'` to keep the old question and the hard 0/1. The value is the model's own estimate, not a calibrated probability; the `capability-emulated` warning says so. The `noul` JSON schema sent to the chat model is now `{ type: 'number' }` (no `minimum`/`maximum`; the range is checked on the reply), a boolean reply is still accepted as 1/0 with a `response-malformed` warning, and a `probabilityBetween` escalation rule or a decision gate's review band can now match an emulated answer.

- 4e22843: `createEmulatedDecisionBackend`: the chat call's `temperature` is configurable and no longer breaks models that reject it, and the call now has an output-token limit and an optional deadline.
  - `temperature?: number | null` (default `0`, as before; `null` sends none). The parameter is left out, with a `parameter-unsupported` warning, when the chat backend declares `supportsTemperature: false`, or when the backend rejects a call with an error that identifies `temperature` as unsupported: that call is retried once without it and the model is remembered for the life of the adapter. Before, every decision on such a model (OpenAI `gpt-6-luna`, for one) failed with the provider's 400. `isUnsupportedTemperatureError(error)` is exported. An error about the temperature's value (out of range) is not treated as unsupported and reaches the caller.
  - `maxOutputTokens?: number | null`. **Behaviour change:** a limit is now sent by default (`parameters.maxTokens`), sized from the questions: 4096 tokens, plus the longest allowed answer per question, plus 256 per question with `includeReasoning`. Before, none was sent and a small model could generate for minutes. Pass `null` to send none. A chat backend that rejects the limit itself as an unsupported parameter is retried once without it (warning `parameter-unsupported`), and the model is remembered, as with `temperature`; an error about the limit's value is not retried. A reply cut off by the limit before it is complete JSON rejects with a `ProviderError` that names `maxOutputTokens`.
  - `timeoutMs?: number | null` (default: no deadline). When it passes, the chat call is aborted and `decide()` rejects with a `ProviderError` whose code is `PROVIDER_TIMEOUT`; the caller's own abort still rejects with the caller's abort reason, so the two can be told apart.

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.2.4

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.2.3

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.2.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-utils@0.6.2

## 0.2.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-core@0.6.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.2.0

### Minor Changes

- 3a3c98b: `createEmulatedDecisionBackend` now coerces near-miss chat-model answers instead of rejecting them: `"true"`/`"false"` (any case) or `1`/`0` for `noul`, numeric strings for `score` indices, and a trimmed, case-insensitive match for `choice` keys and score labels (exact matches win). Each coercion adds a `response-malformed` warning. `createDecisionEscalation` gains `onUnmatchable?: 'throw' | 'skip'` (default `'throw'`); `'skip'` treats a leaf that cannot apply to the request's question types as not matched instead of throwing, and `validateDecisionCondition` takes the same option. Temperature scaling, ensembles, neutral option keys and `decisionBands` now compute `confidence` with the shared `decisionConfidence` / `noulConfidence`, so a computed `noul` confidence is the concentration of `[p, 1 - p]` rather than `max(p, 1 - p)`.
- 5936850: Add `createEmulatedDecisionBackend(chatBackend, opts?)`: wraps any chat backend as a decision backend that answers `choice` / `score` / `noul` questions in one structured-output chat call (schema generated from the questions; `includeReasoning` populates `answer.reasoning`). It is opt-in, never applied by `Bridge` or `Router`, and returns **no** `probabilities` or `confidence`: it does not fake a distribution. Every response carries a `capability-emulated` warning and the adapter declares `decisionsEmulated: true`. An answer outside its enum rejects with a `ProviderError` naming the question.
- af22382: Decision patterns (#147), each a default-off factory: `createDecisionEscalation` (Vercel's `when` contract; reruns the whole request on a fallback, sums both stages' usage, records `metadata.custom.escalation`) with `evaluateDecisionCondition`, `validateDecisionCondition` and `decisionBands`; `createNeutralOptionKeys` (opt_1..n keys with the name folded into the description, optional seeded shuffle and `noulAsChoice`); `createDecisionEnsemble` (parallel members, mean/median/custom aggregation, agreement-aware confidence, intersected capabilities); `createStateScreening` (delimits untrusted state and optionally screens it with a noul question before the model); and `createTemperatureScaling` (per-type / per-option-count temperature). `createEmulatedDecisionBackend` now warns with the new `capability-emulated` category instead of `capability-unsupported`.

### Patch Changes

- 88df633: Declare the `@johnhenry/aimatey-utils` dependency both packages already import. It resolved only through workspace hoisting, so a published install could fail.
- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [ce029c0]
- Updated dependencies [b74fe24]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [cee0de7]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [59f7fbe]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-core@0.6.0
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-utils@0.6.0
  - @johnhenry/aimatey-errors@0.3.0

## 0.1.5

### Patch Changes

- 22dc8ca: Add a typed-decision capability, sibling to chat and embeddings, plus a backend/frontend adapter pair for TypeSafe's Jev.

  A typed-decision request ("System One" models: TypeSafe's Jev, ConvAI's Laya) sends a state and a set of typed questions (`choice`/`score`/`noul`) and gets back typed answers with calibrated probabilities in a single forward pass -- no generated text, nothing to parse. This is not a chat variant: it has its own IR (`IRDecisionRequest`/`IRDecisionResponse` in `decisions.ts`, mirroring `embeddings.ts`), its own `Bridge.decide()`/`useDecision()` entry point, and its own capability flags (`IRCapabilities.decisions`/`decisionModels`).

  **Breaking-adjacent, but backward compatible for every existing implementer:** `BackendAdapter.fromIR`/`toIR`/`execute`/`executeStream` are now optional. A decision-only backend (like the new `TypeSafeBackendAdapter`) implements only `metadata` and `decide()` -- it is not forced to fake a chat capability it doesn't have. Every existing chat backend still implements all four; nothing changes for it. `Bridge`/`Router`/the SDK wrappers (`packages/wrapper`) and the CLI's `ollama run`/proxy server now check for chat support up front and throw a clear `UNSUPPORTED_FEATURE` error if a decision-only backend is used somewhere that requires chat, instead of a raw "not a function" crash.

  New: `TypeSafeBackendAdapter` (`packages/backend/src/providers/typesafe.ts`) calling Jev's real `/systemone` API, and `TypeSafeFrontendAdapter` (`packages/frontend/src/adapters/typesafe.ts`) translating `@typesafe-ai/sdk`-shaped `systemOne()` calls into the Decision IR -- deliberately not an implementation of the (chat-typed) `FrontendAdapter` interface, since a decision request isn't a chat request in a costume.

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.1.4

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-core@0.3.1
  - @johnhenry/aimatey-errors@0.2.1

## 0.1.2

### Patch Changes

- Updated dependencies [48c5c26]
- Updated dependencies [7be8792]
- Updated dependencies [223c37a]
- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [9b31fc4]
- Updated dependencies [8b89edb]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [c06df51]
- Updated dependencies [71e5631]
  - @johnhenry/aimatey-core@0.3.0
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-errors@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-core@0.2.0
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-errors@0.1.1

## 0.1.0

### Minor Changes

- Republish from current main with a real fresh build.

  The 0.0.0 scope-import publishes (2026-08-26) shipped stale dist output --
  local npm publish without a rebuild, so the tarballs were missing everything
  after mid-July: the OmniRoute/GitHub Models/DashScope/Moonshot/SambaNova/
  Inception providers, litert-lm, the embeddings types module, and the
  provider-default-model fixes. This release republishes every package from
  current main (which also includes the 2026-08-26 audit fixes) via the CI
  release workflow, which always builds fresh before publishing.

### Patch Changes

- Updated dependencies
  - @johnhenry/aimatey-core@0.1.0
  - @johnhenry/aimatey-errors@0.1.0
  - @johnhenry/aimatey-types@0.1.0

> Previously published as `ai.matey.patterns`, last unscoped version `0.2.1`.

## 0.2.1

### Patch Changes

- 73aa9f1: Fix broken CJS entry points across the whole package family. Every package declares
  `"type": "module"` for ESM subpath resolution, but shipped `dist/cjs/` builds with no nested
  override - Node walked up to the package root, saw `"type": "module"`, and misinterpreted the
  compiled CommonJS as ESM, so `require("aimatey-x")` failed with `Cannot find module './y.js'`
  on every package in the family (ESM `import` was unaffected). Each package's build now emits a
  `dist/cjs/package.json` containing `{"type":"commonjs"}` (via a new
  `scripts/fix-cjs-package-json.js` post-build step) to correctly scope the CJS build's module
  type. No source or `exports` map changes - verified via `npm pack` + fresh install against the
  exact repro in #23, both direct `require()` and the `require` export condition on subpaths (e.g.
  `aimatey-backend.browser/chrome-ai`).

  (#23)

- Updated dependencies [73aa9f1]
  - aimatey-core@0.3.3
  - aimatey-errors@0.2.1
  - aimatey-types@0.5.1

## 0.2.0

### Minor Changes

- aef9f4a: New `aimatey-patterns` package: complexity routing, parallel aggregation, failover middleware,
  cost optimization with budget windows, and batch processing. Router's `dispatchParallel` now
  actually honors the `fastest` strategy (previously returned the first-registered success).

### Patch Changes

- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [aef9f4a]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
  - aimatey-core@0.3.0
