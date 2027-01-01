# @johnhenry/aimatey-react-stream

## 0.1.25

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
  - @johnhenry/aimatey-react-core@0.3.4

## 0.1.24

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1
  - @johnhenry/aimatey-react-core@0.3.3

## 0.1.23

### Patch Changes

- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-utils@0.16.0
  - @johnhenry/aimatey-react-core@0.3.2

## 0.1.22

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [59e2d23]
- Updated dependencies [a090c4b]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-react-core@0.3.1

## 0.1.21

### Patch Changes

- Updated dependencies [370329e]
  - @johnhenry/aimatey-react-core@0.3.0

## 0.1.20

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-utils@0.14.1
  - @johnhenry/aimatey-react-core@0.2.6

## 0.1.19

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-react-core@0.2.5

## 0.1.18

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-react-core@0.2.4

## 0.1.17

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-react-core@0.2.2

## 0.1.16

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-react-core@0.2.1

## 0.1.15

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [3575109]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-react-core@0.2.0

## 0.1.14

### Patch Changes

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
  - @johnhenry/aimatey-react-core@0.1.15
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.1.13

### Patch Changes

- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-react-core@0.1.14

## 0.1.12

### Patch Changes

- 6e89eb8: `parseSSEStream` and `toAsyncIterable` cancel their source when the consumer stops early. Before, they only released it, so the connection behind it stayed open.
- fbc4309: A stream given to `toAsyncIterable` cannot be read further after the loop ends early, because it is now cancelled instead of released (#363). To read a part and keep the rest, use `stream.getReader()`, or `stream.values({ preventCancel: true })` where the runtime has it.
- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-react-core@0.1.12

## 0.1.11

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-react-core@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-react-core@0.1.10

## 0.1.9

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-react-core@0.1.9

## 0.1.8

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-react-core@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-react-core@0.1.7

## 0.1.6

### Patch Changes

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
  - @johnhenry/aimatey-react-core@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-react-core@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-react-core@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-react-core@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [30629d4]
- Updated dependencies [eb8580b]
- Updated dependencies [9fd19f4]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [71e5631]
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-react-core@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-react-core@0.1.1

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
  - @johnhenry/aimatey-react-core@0.1.0

> Previously published as `ai.matey.react.stream`, last unscoped version `0.2.2`.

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
  - aimatey-react.core@0.2.2
  - aimatey-types@0.5.1

## 0.2.1

### Patch Changes

- f227db2: Lint hardening: previously-unlinted packages (cli, react-\*) now pass the strict ESLint config;
  fixed floating/misused promises in React hooks and CLI, case-block declarations, and unused
  variables. require-await and no-redundant-type-constituents re-enabled repo-wide.
- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
  - aimatey-react.core@0.2.1
