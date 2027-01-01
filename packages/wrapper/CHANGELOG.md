# @johnhenry/aimatey-wrapper

## 0.5.7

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
  - @johnhenry/aimatey-frontend@0.14.3
  - @johnhenry/aimatey-errors@0.8.1

## 0.5.6

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1
  - @johnhenry/aimatey-frontend@0.14.2

## 0.5.5

### Patch Changes

- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0
  - @johnhenry/aimatey-frontend@0.14.1

## 0.5.4

### Patch Changes

- b182427: Tools that Anthropic runs work for an Anthropic client with the Anthropic backend (#554): web search, web fetch, code execution and tool search, in any dated version and with all their settings.
  - The client gets the calls and results as the API sends them, in streams too, and they go back unchanged with the next request. The same goes for `container`, `stop_reason: "pause_turn"`, `usage.server_tool_use` and the `caller` of a call.
  - `defer_loading` and `allowed_callers` of a tool are sent. With other backends there is a warning for them.
  - Clients of other formats get only the text of the answer.
  - As with other fields of Anthropic, all this is sent only to Anthropic's own address, or with `clientFields: true`. Other backends leave the tools out with a warning, and get earlier calls and results as text, now without what only Anthropic can read.

  **Servers now check which fields for Anthropic a client may set.** Earlier versions passed on fields and blocks for Anthropic in a client's request as they were. Update if others can reach your server. These tools run on the key of the server and can cost extra, and the files of a `container` belong to the whole workspace. So the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy` do not send these tools, `container` or `container_upload`, and turn earlier calls and results into text, with a warning. Of the fields for Anthropic in `parameters.custom.anthropic`, a server sends those that it knows. To allow all of it for your clients, set `providerTools: true` (any other value counts as off), or start the proxy with `--provider-tools`. If you call a `Bridge` yourself, they are sent; for requests from others, use `bridge.chat(request, { providerTools: false })`.

  In a stream of the Anthropic backend, the input tokens are now those at the end of the answer. Anthropic counts the results of its tools only there, so the usage was too low.

  **Types:** `AnthropicContentBlock` has the blocks of these tools too, and `stop_reason` can be `pause_turn`. Code that lists all cases may have to add them.

  In `mapContentText()`, which middleware uses to redact text, the rewriting of text covers all fields of these blocks. When a place has to change that the API needs as it is, such as an id, only the changed text of the block is sent.

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-frontend@0.14.0
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.5.3

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-frontend@0.13.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.5.2

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-frontend@0.12.0
  - @johnhenry/aimatey-utils@0.14.0

## 0.5.1

### Patch Changes

- 3e151fc: `runTools()`, and `Chat` with `autoExecuteTools`, name the toolset of a call in its result, as Anthropic asks for with its computer and browser tools (#564). For a loop of your own, `createToolResultMessage(results, extractToolCalls(response))` does the same.
- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
- Updated dependencies [fdcc8f8]
  - @johnhenry/aimatey-frontend@0.11.0
  - @johnhenry/aimatey-utils@0.13.0

## 0.5.0

### Minor Changes

- 28d1ba4: The numbers of the prompt cache reach clients in the other formats, in answers and at the end of streams (#524): OpenAI's `usage.prompt_tokens_details` has `cached_tokens` and `cache_write_tokens`, Mistral's has `cached_tokens`, and Gemini's `usageMetadata` has `cachedContentTokenCount`. They are there only when the backend gave such numbers, as the Anthropic one does.

  `totalUsage` of `createChat()` and of `runTools()` adds them up in `details`. The new `addUsage()` and `cachedTokens()` in aimatey-utils do this. `chat.totalUsage` is now a new object after each request; one that you kept no longer changes.

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [79e0a5c]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-frontend@0.10.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.4.0

### Minor Changes

- 00f4964: Prompt caching of the Anthropic API works through this package (#497). `cache_control` on messages, `system`, tools and the whole request reaches the API, and `system` can be a list of texts. Before, the marks were dropped without a warning.

  **`usage.promptTokens` goes up for requests that use the cache.** It is all input now, also what Claude read from the cache or wrote to it. Before, it was only the `input_tokens` of the API, which leave out both. `usage.details` has `cache_read_input_tokens` and `cache_creation_input_tokens`. `AnthropicFrontendAdapter` gives a client the numbers as the API counts them.

  `createCostTrackingMiddleware()` reads these details: input from the cache has its own price (`cachedInputCostPer1M`, or that of the model registry), and so has input written to it (`cacheWriteCostPer1M`, by default 1.25 times the price of input, or 2 times for a lifetime of an hour).

  The backend adds a `parameter-unsupported` warning when it has to leave out a mark, or to move it.

- 91e49ed: When the model calls tools again after the last of the `maxToolRounds`, `createChat()` throws a `MaxToolRoundsError`, which has that answer in `response`. The message is still `Max tool rounds (N) exceeded`.

  `useChat` also leaves assistant messages that have only spaces out of its requests, as it does with empty ones.

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [4c55ff9]
- Updated dependencies [91e49ed]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-frontend@0.9.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.3.0

### Minor Changes

- 3575109: `maxToolRounds` of `createChat()`, and of `useChat` with `direct`, counts rounds of tools whose results are sent to the model (#479). **One more request may be sent than before**: with `maxToolRounds: N`, one message makes up to `N + 1` requests, by default 11 in place of 10.

  Before, it counted the requests. The tools of the last answer were executed, with their side effects, and then the chat failed without sending their results, so `maxToolRounds: 1` always failed when the model called a tool. Now `1` executes the tools once and gives the answer of the model.

  When the answer after the last round has tool calls again, the chat still fails with `Max tool rounds (N) exceeded`, but these tools are not executed. That answer is not kept in the history either, so the next `send()` works. With `0`, tools are not executed, as before.

- a5d7242: The answers of `OpenAIFrontendAdapter`, and so those of the OpenAI wrapper and of an HTTP server that speaks OpenAI's format, have their text as a string in `message.content`, as OpenAI's API does (#483). An answer without a text, for example one that only calls tools, has `null`. Before, a message with blocks had a list: `[{ "type": "text", "text": "Hm." }]`, or `[]` for a tool call.

  Code that read the list has to read the string now. In TypeScript, `OpenAIMessage.content` can be `null`. Only an answer with images or audio still has a list, since OpenAI's format has no other place for them.

### Patch Changes

- 203aa1b: `historyLimit` of `createChat()`, and `trimHistory()`, which the history middleware uses, only cut before a message of the user that is not the result of a tool (#510). They counted messages only, so a history could start with an answer, or with a result whose call was gone, which providers refuse.

  A history can now have a few messages less than the limit. The last turn stays whole, with all its tool calls, even when it is longer than the limit.

  The history middleware also keeps results with the role `tool`; their calls stayed in the history without them.

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [2c66929]
- Updated dependencies [831ec3a]
- Updated dependencies [b5a066b]
- Updated dependencies [a5d7242]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-frontend@0.8.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.2.13

### Patch Changes

- f159463: `OpenAIFrontendAdapter` takes an assistant message with `content: null`, or without `content` (#464). OpenAI answers so when the model only calls tools, and clients send that message back with the results. Before, the second turn of a tool loop failed with `Cannot read properties of null (reading 'map')`.

  In TypeScript, the messages of `OpenAIRequest` have the new type `OpenAIRequestMessage`. Code that reads `request.messages[i].content` now has to expect `null` and `undefined`. `OpenAIMessage`, which the answers have, is the same as before.

- bfd2bbc: `new OpenAI({ backend })` and `new Anthropic({ backend })`, the style of the readme, now type check. They worked at run time, but both were declared as plain functions, so strict TypeScript reported TS7009 and without `strict` the client was `any`. `OpenAI(backend)` stays as it is. The types are exported as `OpenAIConstructor` and `AnthropicConstructor`.
- Updated dependencies [f159463]
  - @johnhenry/aimatey-frontend@0.7.4

## 0.2.12

### Patch Changes

- 440a288: `useChat({ direct: { backend } })` works without `maxToolRounds` (#473). Before, every message failed with `Max tool rounds (0) exceeded`, and the backend was not called. Without a setting there are now up to 10 rounds, as the docs say.

  `maxToolRounds: 0`, in `useChat` and in `createChat()`, had the same failure. It now means that no tools are executed: the question is sent, and the answer comes back with its tool calls.

- Updated dependencies [9dfddbb]
- Updated dependencies [ac141ae]
- Updated dependencies [179b4e1]
  - @johnhenry/aimatey-frontend@0.7.3
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.2.11

### Patch Changes

- Updated dependencies [99f1b4f]
- Updated dependencies [74a2c68]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-frontend@0.7.2
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.2.10

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-types@0.13.1
  - @johnhenry/aimatey-frontend@0.7.1

## 0.2.9

### Patch Changes

- ef0b1e5: **Behaviour change:** Gemini, Bedrock, Anthropic, Replicate and Ollama no longer report a failed or cut answer as `stop` (#369), and overload and rate limits inside a stream can be retried (#377).

  Finish reasons, in `execute()` and in streams:

  | Adapter   | `content_filter`                                                                                                                                  | `length`                        | `error`                                                                                                                                                                        |
  | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | Gemini    | `RECITATION`, `LANGUAGE`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `ESCALATION`, `IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT`, `IMAGE_RECITATION` | `CONTINUATION`                  | `MALFORMED_FUNCTION_CALL`, `MALFORMED_RESPONSE`, `UNEXPECTED_TOOL_CALL`, `TOO_MANY_TOOL_CALLS`, `MISSING_THOUGHT_SIGNATURE`, `PUP_LIMITED_DISABLED`, `IMAGE_OTHER`, `NO_IMAGE` |
  | Bedrock   | `content_filtered`, `guardrail_intervened`                                                                                                        | `model_context_window_exceeded` | `malformed_model_output`, `malformed_tool_use`                                                                                                                                 |
  | Anthropic | `refusal`                                                                                                                                         | `model_context_window_exceeded` | `schema_enforcement_failed`                                                                                                                                                    |
  | Ollama    |                                                                                                                                                   | `length`, also with tool calls  |                                                                                                                                                                                |
  - A stream with a reason of the last column ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`, as for the OpenAI-style adapters. `MISSING_THOUGHT_SIGNATURE`, `PUP_LIMITED_DISABLED` and `UNEXPECTED_TOOL_CALL` are `PROVIDER_ERROR` and not retryable.
  - Replicate: a prediction that was canceled, or aborted before it started, is `cancelled`. An aborted one is no longer polled until the time limit.
  - `pause_turn` (Anthropic), `OTHER` (Gemini) and reasons that are not known are still `stop`.
  - Gemini: `execute()` with a blocked prompt throws an error that names the reason and is not retryable.

  Errors that a provider sends inside a stream:
  - The `error` chunk has `statusCode` and `retryable` in its `details`, as for a response with the same HTTP status, and for 429 the `errorCode` `RATE_LIMIT_EXCEEDED`: for a numeric `code` of Gemini and the OpenAI-style adapters, and for the error types of Anthropic. So the retry middleware tries again after 408, 429 and 5xx, but never after a part of the answer has reached the caller.
  - Gemini errors without `data:` and Ollama errors sent as an object keep the provider's message.

  Other packages:
  - `createCachingMiddleware` does not store an answer with the finish reason `error` or `cancelled`.
  - The Anthropic frontend reports `content_filter` as `refusal`. Before, it was `null` in a response and `end_turn` in a stream.

- Updated dependencies [2d5e955]
- Updated dependencies [ef0b1e5]
  - @johnhenry/aimatey-utils@0.8.1
  - @johnhenry/aimatey-frontend@0.7.0

## 0.2.8

### Patch Changes

- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-frontend@0.6.4
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.2.7

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4
  - @johnhenry/aimatey-frontend@0.6.3

## 0.2.6

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-frontend@0.6.2
  - @johnhenry/aimatey-errors@0.5.3

## 0.2.5

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4
  - @johnhenry/aimatey-frontend@0.6.1

## 0.2.4

### Patch Changes

- 2c26308: OpenAI frontend: a failed stream no longer ends silently as if it had finished. An IR `error` chunk (or a stream that throws) now yields a final `{ error: { message, type, param, code } }` frame, the shape OpenAI-compatible servers send as `data: {"error": ...}` and that the OpenAI SDKs raise; nothing is emitted after it. An upstream OpenAI error's own `type`/`code` (from the IR error's `details`) are kept. `fromIRStream` now yields `OpenAIStreamEvent` (`OpenAIStreamChunk | OpenAIStreamError`); use the new `isOpenAIStreamError()` guard before reading `choices`. The OpenAI SDK wrapper raises the error frame as an `AdapterError` (`STREAM_ERROR`), and the CLI's `toOpenAIStream` is typed accordingly.
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-frontend@0.6.0
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.2.3

### Patch Changes

- Updated dependencies [3a31c05]
  - @johnhenry/aimatey-frontend@0.5.0

## 0.2.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-utils@0.6.2
  - @johnhenry/aimatey-frontend@0.4.2

## 0.2.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-utils@0.6.1
  - @johnhenry/aimatey-frontend@0.4.1

## 0.2.0

### Minor Changes

- 12505e8: Add decision SDK wrappers: `createTypeSafeClient(bridge)` (a `@typesafe-ai/sdk`-shaped `systemOne()`/`decide()` client) and `createDecide(bridge)` / `createDecisionModel(bridge, modelId)` (the AI SDK `decide()` signature), each over any Bridge with a decision-capable backend.

### Patch Changes

- ce029c0: `Bridge.decide()` and `decideBatch()` accept `options.images` and put them on the `IRDecisionRequest`; a backend without `decisionImages` still rejects them at validation. The decision wrappers (`createTypeSafeClient`, `createDecide`, `createDecisionModel`) no longer refuse image requests when the Bridge's frontend differs from the wrapper's, and the `decide` CLI passes `--image` through the option instead of a middleware.
- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [b74fe24]
- Updated dependencies [b74fe24]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [12505e8]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [59f7fbe]
- Updated dependencies [59f7fbe]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-utils@0.6.0
  - @johnhenry/aimatey-errors@0.3.0
  - @johnhenry/aimatey-frontend@0.4.0

## 0.1.5

### Patch Changes

- 22dc8ca: Add a typed-decision capability, sibling to chat and embeddings, plus a backend/frontend adapter pair for TypeSafe's Jev.

  A typed-decision request ("System One" models: TypeSafe's Jev, ConvAI's Laya) sends a state and a set of typed questions (`choice`/`score`/`noul`) and gets back typed answers with calibrated probabilities in a single forward pass -- no generated text, nothing to parse. This is not a chat variant: it has its own IR (`IRDecisionRequest`/`IRDecisionResponse` in `decisions.ts`, mirroring `embeddings.ts`), its own `Bridge.decide()`/`useDecision()` entry point, and its own capability flags (`IRCapabilities.decisions`/`decisionModels`).

  **Breaking-adjacent, but backward compatible for every existing implementer:** `BackendAdapter.fromIR`/`toIR`/`execute`/`executeStream` are now optional. A decision-only backend (like the new `TypeSafeBackendAdapter`) implements only `metadata` and `decide()` -- it is not forced to fake a chat capability it doesn't have. Every existing chat backend still implements all four; nothing changes for it. `Bridge`/`Router`/the SDK wrappers (`packages/wrapper`) and the CLI's `ollama run`/proxy server now check for chat support up front and throw a clear `UNSUPPORTED_FEATURE` error if a decision-only backend is used somewhere that requires chat, instead of a raw "not a function" crash.

  New: `TypeSafeBackendAdapter` (`packages/backend/src/providers/typesafe.ts`) calling Jev's real `/systemone` API, and `TypeSafeFrontendAdapter` (`packages/frontend/src/adapters/typesafe.ts`) translating `@typesafe-ai/sdk`-shaped `systemOne()` calls into the Decision IR -- deliberately not an implementation of the (chat-typed) `FrontendAdapter` interface, since a decision request isn't a chat request in a costume.

- Updated dependencies [6f5e0a9]
- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-frontend@0.3.0
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-utils@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.1.4

### Patch Changes

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-utils@0.4.0
  - @johnhenry/aimatey-frontend@0.2.1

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
  - @johnhenry/aimatey-frontend@0.2.0

## 0.1.2

### Patch Changes

- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [22b9273]
- Updated dependencies [32415cc]
- Updated dependencies [30629d4]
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
  - @johnhenry/aimatey-frontend@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-utils@0.1.1
  - @johnhenry/aimatey-frontend@0.1.1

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
  - @johnhenry/aimatey-types@0.1.0
  - @johnhenry/aimatey-utils@0.1.0
  - @johnhenry/aimatey-frontend@0.1.0

> Previously published as `ai.matey.wrapper`, last unscoped version `0.2.4`.

## 0.2.4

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
  - aimatey-frontend@0.4.1
  - aimatey-types@0.5.1
  - aimatey-utils@0.4.2

## 0.2.3

### Patch Changes

- Streaming methods now check `AbortSignal` between chunks in Bridge, Router, and the chat wrapper,
  so aborting a request stops delivery promptly instead of draining the remaining stream. (#8)
