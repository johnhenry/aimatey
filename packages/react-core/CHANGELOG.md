# @johnhenry/aimatey-react-core

## 0.3.4

### Patch Changes

- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [9616f7c]
- Updated dependencies [694c2d3]
  - @johnhenry/aimatey-core@0.19.0
  - @johnhenry/aimatey-utils@0.18.0
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-wrapper@0.5.7

## 0.3.3

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-types@0.18.1
  - @johnhenry/aimatey-wrapper@0.5.6

## 0.3.2

### Patch Changes

- Updated dependencies [61353bf]
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-core@0.17.0
  - @johnhenry/aimatey-utils@0.16.0
  - @johnhenry/aimatey-wrapper@0.5.5

## 0.3.1

### Patch Changes

- 59e2d23: The hooks take `{ "type": "message_start" }` for Anthropic's format only if its `message` has the type `message`, as it always has there. A complete answer of a server that uses the same name with another end is no longer reported as cut off.
- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [6854b74]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-wrapper@0.5.4
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-core@0.16.0

## 0.3.0

### Minor Changes

- 370329e: `useChat`, `useCompletion` and `useObject` report an answer that stopped between two events. If a stream has shown a format that always has an end (OpenAI, Mistral, Anthropic, Ollama or our generic one) and this end is missing, `onError` is called and `error` is set, not `onFinish`: "The answer was cut off". Until now, such an answer counted as complete. The text up to there stays, as for other errors.

  A server that writes `{ content }`, `{ text }` or `choices` by hand need not send an end, as before.

## 0.2.6

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-core@0.15.0
  - @johnhenry/aimatey-utils@0.14.1
  - @johnhenry/aimatey-wrapper@0.5.3

## 0.2.5

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-wrapper@0.5.2
  - @johnhenry/aimatey-core@0.14.2

## 0.2.4

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1
  - @johnhenry/aimatey-wrapper@0.5.1

## 0.2.3

### Patch Changes

- Updated dependencies [016b544]
- Updated dependencies [56ea99e]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1

## 0.2.2

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-wrapper@0.5.0

## 0.2.1

### Patch Changes

- 91e49ed: When the model calls tools again after the last of the `maxToolRounds`, `createChat()` throws a `MaxToolRoundsError`, which has that answer in `response`. The message is still `Max tool rounds (N) exceeded`.

  `useChat` also leaves assistant messages that have only spaces out of its requests, as it does with empty ones.

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-wrapper@0.4.0
  - @johnhenry/aimatey-core@0.12.1

## 0.2.0

### Minor Changes

- 3575109: `maxToolRounds` of `createChat()`, and of `useChat` with `direct`, counts rounds of tools whose results are sent to the model (#479). **One more request may be sent than before**: with `maxToolRounds: N`, one message makes up to `N + 1` requests, by default 11 in place of 10.

  Before, it counted the requests. The tools of the last answer were executed, with their side effects, and then the chat failed without sending their results, so `maxToolRounds: 1` always failed when the model called a tool. Now `1` executes the tools once and gives the answer of the model.

  When the answer after the last round has tool calls again, the chat still fails with `Max tool rounds (N) exceeded`, but these tools are not executed. That answer is not kept in the history either, so the next `send()` works. With `0`, tools are not executed, as before.

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [3575109]
- Updated dependencies [b5a066b]
- Updated dependencies [a5d7242]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-core@0.12.0
  - @johnhenry/aimatey-wrapper@0.3.0

## 0.1.16

### Patch Changes

- 8cbee88: `useChat`, `useCompletion` and `useObject` keep the state of each request apart (#471).
  - After `stop()` and at once a new request, the end of the first one no longer clears the state of the second: `isLoading` stays `true`, and `stop()` works. `isLoading` is `false` right after `stop()`.
  - When the component unmounts, its requests end, and their `onFinish` and `onError` are not called. Before, the answer was read to its end and `onFinish` came. An app that relies on that, for example to save the answer of a page that the user left, has to do it on the server or keep the hook mounted.
  - `data: [DONE]` ends the answer, also when the server leaves the connection open. The hook closes it a second later.
  - `useChat` with `direct`: a `stop()` no longer calls `onFinish` with a part of the answer, the same as without `direct`.

- 903f2fa: `useChat` leaves empty assistant messages out of its requests (#480). Such a message stays after `stop()` before the first text, after an error, or when the model only called tools. It was sent as `{ "role": "assistant", "content": "" }` each time, and a server or provider that refuses an empty message then refused the whole conversation. The message is still in `messages`. With `sendExtraMessageFields` a message that has `toolCalls` or `toolInvocations` is sent as before.
- Updated dependencies [92e3594]
- Updated dependencies [f159463]
- Updated dependencies [bfd2bbc]
  - @johnhenry/aimatey-core@0.11.2
  - @johnhenry/aimatey-wrapper@0.2.13

## 0.1.15

### Patch Changes

- 440a288: `useChat({ direct: { backend } })` works without `maxToolRounds` (#473). Before, every message failed with `Max tool rounds (0) exceeded`, and the backend was not called. Without a setting there are now up to 10 rounds, as the docs say.

  `maxToolRounds: 0`, in `useChat` and in `createChat()`, had the same failure. It now means that no tools are executed: the question is sent, and the answer comes back with its tool calls.

- 179b4e1: `useChat`, `useCompletion` and `useObject` no longer lose text of a streamed answer (#456).
  - **Events that the network cuts.** An event that arrived in two pieces was dropped, without an error. Now each event is read whole, wherever the body is cut.
  - **Errors.** An event that says that the answer failed was skipped, and so was the start of an event at the end of a broken body, so a part of an answer looked like all of it. What your app sees differently: `onError` is called and `error` is set where `onFinish` got a short answer before. The text up to there stays, unless `useChat` has `keepLastMessageOnError: false`. An event of your own server that has both text and a non-empty `error` now counts as an error.
  - **All frontends.** The hooks understood only the events of the OpenAI and Mistral frontends. With the Anthropic, Gemini, Ollama, Chrome AI and Generic frontends the answer stayed empty. Now they read these too, also as one JSON object per line, which our HTTP handlers send for `/api/chat`. In a stream of your own server (`{ content }`, `{ text }`, ...) they are not read.
  - A message with the role `user`, the question sent back, is not shown.
  - Events after `data: [DONE]` are not read any more.

  `parseSSEStream()` of `aimatey-react-stream` accepts the line break `\r\n`. The events of the Gemini frontend, which have it, came out as one event at the end. A `\r` alone is not a line break, for the hooks neither.

- Updated dependencies [440a288]
- Updated dependencies [ac141ae]
- Updated dependencies [179b4e1]
  - @johnhenry/aimatey-wrapper@0.2.12
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.1.14

### Patch Changes

- Updated dependencies [99f1b4f]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-wrapper@0.2.11

## 0.1.13

### Patch Changes

- Updated dependencies [91e1952]
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1
  - @johnhenry/aimatey-wrapper@0.2.10

## 0.1.12

### Patch Changes

- Updated dependencies [c6ac2ed]
- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-wrapper@0.2.8

## 0.1.11

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
- Updated dependencies [459f31b]
  - @johnhenry/aimatey-core@0.9.1
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-wrapper@0.2.7

## 0.1.10

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-wrapper@0.2.6

## 0.1.9

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-wrapper@0.2.5

## 0.1.8

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-wrapper@0.2.4
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0

## 0.1.7

### Patch Changes

- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-wrapper@0.2.2

## 0.1.6

### Patch Changes

- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [ce029c0]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [12505e8]
- Updated dependencies [cee0de7]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-core@0.6.0
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-wrapper@0.2.0

## 0.1.5

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-wrapper@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-wrapper@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-core@0.3.1
  - @johnhenry/aimatey-wrapper@0.1.3

## 0.1.2

### Patch Changes

- 9fd19f4: Fix package readmes that documented APIs which do not exist (#61).

  These readmes ship in the published tarball (`files: ["dist", "readme.md", ...]`),
  so the wrong examples reached npm:
  - `@johnhenry/aimatey-middleware`: the quick-start built a bridge with
    `new Bridge({ frontend, backend, middleware: [...] })`. `Bridge` takes
    positional arguments and `BridgeConfig` has no `middleware` field, so that
    snippet produced a bridge with **no middleware, silently** - the same
    fail-quiet mode as #46, reached by following the readme. Middleware is
    registered with `bridge.use()`. Also corrected `initialDelayMs`/`maxDelayMs`
    to `initialDelay`/`maxDelay`, `ttlMs` to `ttl`, and `detectPromptInjection`
    to `preventPromptInjection`.
  - `@johnhenry/aimatey-frontend` and `@johnhenry/aimatey-http`: the same
    `new Bridge({ frontend, backend })` object form, corrected to the real
    positional constructor.
  - `@johnhenry/aimatey-http-core`: the entire quick-start and API reference
    described `createCorsMiddleware`, `validateApiKey` and `parseRequestBody`,
    none of which exist. Replaced with the real `CoreHTTPHandler` class and its
    `CoreHandlerOptions`.
  - `@johnhenry/aimatey-testing`: listed `MockBackendAdapter`, `createMockResponse`
    and `assertChatRequest` as its exports; none exist in this package. Replaced
    with the real fixture / assertion / property-testing surface, and a pointer to
    `MockBackendAdapter` in `@johnhenry/aimatey-backend-browser/mock`.
  - `@johnhenry/aimatey-utils`: documented `asyncGeneratorToReadableStream` and
    `readableStreamToAsyncGenerator`, which do not exist. Replaced with the real
    `splitStream` / `teeStream` helpers.
  - `@johnhenry/aimatey-react-core`: `OpenAIBackend` -> `OpenAIBackendAdapter`.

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
  - @johnhenry/aimatey-wrapper@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-core@0.2.0
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-wrapper@0.1.1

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
  - @johnhenry/aimatey-types@0.1.0
  - @johnhenry/aimatey-wrapper@0.1.0

> Previously published as `ai.matey.react.core`, last unscoped version `0.2.2`.

## 0.2.2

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
  - aimatey-types@0.5.1
  - aimatey-wrapper@0.2.4

## 0.2.1

### Patch Changes

- f227db2: Lint hardening: previously-unlinted packages (cli, react-\*) now pass the strict ESLint config;
  fixed floating/misused promises in React hooks and CLI, case-block declarations, and unused
  variables. require-await and no-redundant-type-constituents re-enabled repo-wide.
- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [aef9f4a]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
  - aimatey-core@0.3.0
