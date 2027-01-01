# @johnhenry/aimatey-backend-browser

## 0.3.8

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
  - @johnhenry/aimatey-utils@0.18.0
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-errors@0.8.1

## 0.3.7

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1

## 0.3.6

### Patch Changes

- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.3.5

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.3.4

### Patch Changes

- c024395: When a server names no model in its answer, the client gets the model that was asked for, as with Bedrock, Cohere and Replicate. Until now it got the name of the adapter, such as `groq-backend`. This is so for all chat backends of `aimatey-backend`, plain and in a stream; the metadata has it as `provenance.requestedModel`.

  An answer also no longer has the model of an earlier one, when a program uses the metadata of that for a new request.

## 0.3.3

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.3.2

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0

## 0.3.1

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0

## 0.3.0

### Minor Changes

- e62fbd1: The `code` of an `error` chunk of a stream is always an `ErrorCode` now. For an answer with an error status it is the one that `chat()` throws (#528). It was the name of a JavaScript error. **If you compare `error.code` with one of the old values, change that:**

  | What happened                                            | Before                                                    | Now                                                    |
  | -------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------ |
  | Status 400                                               | `ValidationError`                                         | `INVALID_REQUEST`                                      |
  | Status 401                                               | `AuthenticationError`                                     | `INVALID_API_KEY`                                      |
  | Status 403                                               | `AuthorizationError`                                      | `INSUFFICIENT_PERMISSIONS`                             |
  | Status 404                                               | `AdapterError`, or `ValidationError` for an unknown model | `PROVIDER_ERROR`, or `UNSUPPORTED_MODEL`               |
  | Status 429                                               | `RateLimitError`                                          | `RATE_LIMIT_EXCEEDED`                                  |
  | Status 5xx                                               | `ProviderError`                                           | `PROVIDER_ERROR`                                       |
  | The connection is refused                                | `TypeError`                                               | `NETWORK_ERROR`                                        |
  | The connection breaks in the answer                      | `TypeError`                                               | `STREAM_INTERRUPTED`                                   |
  | A deadline passed (`AbortSignal.timeout()`)              | `TimeoutError`                                            | `PROVIDER_TIMEOUT`                                     |
  | The caller cancelled                                     | `AbortError`, or the name of the reason                   | `STREAM_CANCELLED`                                     |
  | Any other error                                          | its name                                                  | `PROVIDER_ERROR`                                       |
  | An `error` event of Anthropic                            | its type, such as `overloaded_error`                      | the code for its status; the type is in `details.type` |
  | An error with a status in the stream of another provider | `PROVIDER_ERROR`                                          | the code for that status                               |
  | A failure of a model runner                              | `EXECUTION_ERROR`                                         | the code of the error                                  |

  `details.errorCode` is the same code, so code that reads it goes on working. It and `details.retryable` are there for every failure of these backends now. A refused or broken connection and a passed deadline are `retryable`, so a retry middleware tries them again if no text has been sent yet.

  New in `aimatey-utils`: `errorToStreamChunk(error, sequence, options)`, for backends of your own.

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.2.10

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.2.9

### Patch Changes

- 5ef173c: `Bridge` accepts messages with documents, audio and video (#501). Its check of a request knew only text, images, tool calls and results, and refused the other content types of the IR with "Invalid content block type".

  A backend whose provider does not take such content writes a note such as `[Document: a.pdf (application/pdf)]` in its place, and adds a `content-type-unsupported` warning to `metadata.warnings` of the response, or of the `start` chunk of a stream. Before, most backends wrote the whole block as JSON into the prompt, with the base64 of the file, and Replicate left it out silently. This also goes for images with Ollama, which got them as JSON, and with Mistral, AI21, Hugging Face and Replicate, which left them out. Bedrock takes no image by URL, and got one without data; it gets the note too.

  `@johnhenry/aimatey-utils` has the helpers `contentToNote()`, `isMediaContent()` and `stringifyWithoutFiles()`.

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.2.8

### Patch Changes

- d950930: Comments in the source and the types use the full package names (`@johnhenry/aimatey-core`, not `aimatey-core`).
- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.2.7

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-types@0.13.1

## 0.2.6

### Patch Changes

- c031f26: Stopping a stream early now closes the connection to the provider. Before, after a `break` in the loop, or after a malformed line or an error event, the connection stayed open: the provider could keep generating, and a Node process could stay alive. Every backend adapter that sends an HTTP request now aborts it when its stream ends for any reason, also when the consumer stops at the `start` chunk, before any text. The Chrome AI adapter cancels its prompt stream when the consumer stops.
- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.2.5

### Patch Changes

- 92eecd4: Errors, stream error chunks and warnings about a failed request no longer repeat its credentials:
  - An API key or custom header with a line break in it made the runtime's error quote the whole value. The error now names the header and says what to check.
  - Errors of the runtime no longer quote the request URL, only its scheme and host. If `baseURL` is not a valid HTTP URL, or has an `@` after its host (which can be a part of a password that is not percent-encoded), the error keeps its type and code, and its message names the option instead of quoting it.
  - If the provider repeats a credential of the request in an HTTP error, a stream error, a `decide()` error or data that cannot be read, it is replaced by `[REDACTED]`. That covers `Authorization`, cookies, headers whose names say that they hold a key, token or secret, and the user name, password and query parameters of the URL, as they are or in the usual escapes of URLs and JSON. It does not cover values shorter than six characters, the path of the URL, or a credential that the provider sends back in another encoding.
  - The class, code and retryability of the adapter's error do not change, with one exception: on Bun, an answer with status 200 and an empty body now gives the same error as on Node and Deno.
  - `LiteRtLmBackendAdapter` names a model file that it cannot fetch without the user name, password and query of its URL.

- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4

## 0.2.4

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.2.3

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.2.2

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.2.1

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-utils@0.6.2

## 0.2.0

### Minor Changes

- 8479b62: LiteRT-LM adapter: abort and load progress. An abort signal now stops `execute`/`executeStream` during engine load (no more waiting on a multi-GB download/compile), calls `conversation.cancel()` the moment it fires even when the model never yields a chunk, and ends with a `STREAM_CANCELLED` error. New `onProgress` config and `preload({ signal, onProgress })` report `{ stage: 'download' | 'compile' | 'loading' | 'ready', loaded, total? }`. New opt-in `fetchModel` makes the adapter download the bundle itself (same request the runtime makes) so bytes are counted and the download can be cancelled when the last caller aborts; the runtime cannot interrupt compilation, so abort during compile returns immediately and leaves the engine cached for the next call (#208).

## 0.1.7

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.1.6

### Patch Changes

- a75dfb1: Every shipped adapter now sets `IRProvenance.locality` on the hop it adds (#174). Cloud providers declare `'external'`. The OpenAI-compatible family (including LM Studio and OmniRoute), Ollama and the System One adapters derive it from the resolved base URL: `'same-host'` for loopback or a unix socket, `'external'` otherwise, with `servedBy` set to the URL's `host[:port]`. `native-apple`, `native-laya`, `native-node-llamacpp` and the in-browser adapters declare `'in-process'`; `native-model-runner` stamps `'same-host'` (its runner is a child process) on whatever its subclasses build. The function backend takes an optional `locality` config, since only its author knows what the function does.

  Warm-up signals: Ollama reports `MODEL_LOADING` for a 503 "loading model" and for a deadline that expired while `/api/ps` shows the model not resident (also in-band on a stream); `native-model-runner` reports it for a request that arrives while `start()` is still waiting for the process; `native-node-llamacpp` reports it for a request that arrives while another request's load is running, and no longer loads the model twice in that case.

- b74fe24: `MockBackendAdapter` gains `decide()` (configured with `decisionAnswers` or `decisionHandler`, with an `allDecisionRequests` log) and now reports `capabilities.decisions: true`, so it can stand in for a decision backend as well as a chat one.
- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [b74fe24]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [59f7fbe]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-utils@0.6.0
  - @johnhenry/aimatey-errors@0.3.0

## 0.1.5

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-utils@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.1.4

### Patch Changes

- 305af90: Give `sequence` a contract and make every adapter keep it, and let a warning say the
  delivery was degraded rather than the translation (#120, #123, #131).

  ## `sequence` had no contract, and 27 adapters broke the one it turned out to have

  `BaseStreamChunk.sequence` shipped with no doc comment at all. Nothing said whether it
  starts at 0, whether it increments by one, whether a `metadata` chunk between two `content`
  chunks consumes a number, or what a consumer should do on a gap. In-process none of that
  matters: an async generator cannot drop or reorder its own yields, so the field is
  decoration. Across a wire it is the only loss-detection primitive the IR has, and a gap can
  only mean loss if a gap is illegal.

  It is now documented as **monotonic and contiguous from 0, across all chunk types of one
  stream**. That is not a new rule -- it is the rule `validateChunkSequence()` and
  `validateStream()` in `@johnhenry/aimatey-utils` have always enforced. It was simply never
  written down, so nothing checked that the library's own adapters obeyed it.

  They did not. Every streaming adapter emitted its terminal `error` chunk from a `catch` that
  could not see the counter, so it hardcoded `sequence: 0`:

  ```ts
  } catch (error) {
    yield { type: 'error', sequence: 0, ... };   // after 40 content chunks
  }
  ```

  A provider failing part-way through a generation therefore produced `0, 1, 2, … 40, 0` --
  a duplicate and a decrease in the one place a consumer most needs to trust the numbering.
  Passed through this repo's own strict `validateStream()`, that stream throws
  `Out-of-order chunk: sequence 0 after 41`, replacing the provider's real error with a
  validator artefact. A consumer using `sequence` to detect a severed connection sees a reset
  instead.

  Fixed in all 27 emitters -- 22 HTTP providers, `chrome-ai`, `litert-lm`, `native-apple`,
  `native-model-runner` and `native-node-llamacpp` -- by hoisting the counter above the `try`.
  `native-model-runner`, which delegates with `yield*`, now tracks the delegated stream's
  numbering so its own terminal chunk continues it.

  `Router.executeStream` had the same fault twice over. Its synthesized error chunk was
  numbered 0 after it had already delivered a committed stream's chunks; and a _backend's_
  error chunk was forwarded with the number the backend gave it, even though the router may
  have withheld that backend's preamble or failed over from it -- opening a stream at
  `sequence: 3` with nothing before it. The terminal chunk is now renumbered onto the stream
  the consumer actually received.

  ## `WarningCategory` could not say a turn was served badly

  All thirteen existing members describe a **translation** problem: a parameter normalized or
  clamped, a capability missing, content redacted, a model substituted. Coherent, and with no
  room for a turn that was translated faithfully and then _delivered_ badly. The only thing to
  reach for was `capability-unsupported`, which says the backend could not do what was asked
  -- a different claim, and one that stops carrying information after a few stretches.

  Three additive members, and a factory for each in `@johnhenry/aimatey-utils`:
  - **`request-queued`** -- a store-and-forward transport held the request and ran it later.
    `createRequestQueuedWarning(queuedMs, source)`; the wait goes in `details`, because a
    caller that has already shown a spinner needs the elapsed time and not just the fact.
  - **`transport-degraded`** -- the link degraded the turn: a stream that reconnected
    mid-response, a re-send after a transport failure, a hop an order of magnitude slower than
    the same request served locally. `createTransportDegradedWarning(reason, { details, source })`.
  - **`provenance-lost`** -- a response arrived where the receiver had reason to expect
    `IRMetadata.provenance` and there was none. `createProvenanceLostWarning(expectedFrom, source)`.

  The last one closes a gap that only exists across a wire. `provenance` is optional, so
  `undefined` means both "the chain recorded nothing" and "the chain recorded something and
  the trip ate it" -- dropped by a transport, a re-serialization, or a hop that rebuilt
  `metadata` without spreading the old one. In one process the second never happens; across a
  boundary it is the difference between "we do not know where this ran" and "something ate the
  answer", and an application whose rule is that unknown provenance renders as _no_ trust label
  needs "unknown" to stay rare and honest.

  It is the **receiving hop's claim about what it expected**, never an inference by a walker
  and never attached by an adapter that had no such expectation -- so an absent provenance
  carrying no `provenance-lost` warning still means "not recorded", exactly as before.

  Adding members to a union is additive for producers. Consumers that switch exhaustively on
  `WarningCategory` will need the usual new-member arms.

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-utils@0.4.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [9ac5666]
- Updated dependencies [2ef419e]
- Updated dependencies [5596299]
- Updated dependencies [5596299]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-utils@0.3.0
  - @johnhenry/aimatey-errors@0.2.1

## 0.1.2

### Patch Changes

- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [22b9273]
- Updated dependencies [32415cc]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [9fd19f4]
- Updated dependencies [8b89edb]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [71e5631]
- Updated dependencies [0abfa0b]
- Updated dependencies [bb69513]
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-utils@0.2.0
  - @johnhenry/aimatey-errors@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-errors@0.1.1
  - @johnhenry/aimatey-utils@0.1.1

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
  - @johnhenry/aimatey-errors@0.1.0
  - @johnhenry/aimatey-types@0.1.0
  - @johnhenry/aimatey-utils@0.1.0

> Previously published as `ai.matey.backend.browser`, last unscoped version `0.5.1`.

## 0.5.1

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
  - aimatey-errors@0.2.1
  - aimatey-types@0.5.1
  - aimatey-utils@0.4.2

## 0.5.0

### Minor Changes

- 19f5982: Rewrite `ChromeAIBackendAdapter` to target Chrome's modern Prompt API (`LanguageModel` global,
  Chrome 138+) instead of the now-defunct pre-138 origin-trial API (`window.ai.languageModel`).
  - Multi-turn history (including system messages) maps onto `initialPrompts`; the final message
    becomes the `prompt()`/`promptStreaming()` call.
  - `responseFormat.schema` maps to the Prompt API's `responseConstraint`, reported via
    `capabilities.structuredOutput: 'native'` and `response.metadata.custom.responseFormatEnforced`.
  - New `checkAvailability()` method exposes the modern tri-state
    (`unavailable`/`downloadable`/`downloading`/`available`) directly, with `healthCheck()` kept as
    a boolean convenience wrapper. An optional `onDownloadProgress` config callback surfaces model
    download progress.
  - `session.inputUsage`/`inputQuota` are surfaced under `metadata.custom` rather than fabricating
    an `IRUsage` split the API doesn't provide.
  - Dropped `tools`, non-text content, and a non-`user`-final-turn each surface an `IRWarning`
    instead of silently misbehaving.

  (#21)

## 0.4.0

### Minor Changes

- New LiteRT-LM backend adapter: run Gemma on-device in the browser via WebGPU
  (`@litert-lm/core`, optional peer). Streaming-native with engine caching per model URL,
  AbortSignal cancellation, and semantic-drift warnings for the Web SDK's dropped features
  (sampler params, tools, non-text content). Registry entries for Gemma-4 E2B/E4B. Also:
  node-llama-cpp is now properly declared as an optional peer dependency of
  aimatey-native.node-llamacpp.

### Patch Changes

- Updated dependencies
  - aimatey-utils@0.4.1

## 0.3.0

### Minor Changes

- 7b80cb3: Multimodal attachment content types in the IR: `AudioContent`, `DocumentContent`, and
  `VideoContent` join the `MessageContent` union, with provider mappings for OpenAI
  (`input_audio` for base64 audio; text fallbacks elsewhere), Anthropic (native `document`
  blocks), and Gemini (`inline_data`/`file_data` parts). The Chrome AI backend now supports the
  Chrome 138+ API surface (`create()`/`availability()`/`params()`) alongside the legacy Chrome
  129-137 methods (`createTextSession()`/`capabilities()`), detected at runtime. (#10)

### Patch Changes

- Updated dependencies [7b80cb3]
  - aimatey-types@0.4.0
