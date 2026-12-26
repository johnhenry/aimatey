# @johnhenry/aimatey-docs

## 0.2.3

### Patch Changes

- 49810c5: Chat API tutorial: the server listens on `localhost`, checks the `Host` header and asks for an API key, `.env` stays out of the Docker image, and the steps work from an empty folder.

## 0.2.2

### Patch Changes

- 6fbb70d: Docs: new Decisions guide (decision models, `Bridge.decide` / `decideFrom` / `decideBatch`, `Router.decide`, every backend and dialect, local Ollama setup, the escalation / neutral-keys / ensemble / screening / calibration patterns with their cited numbers, `useDecision`, tool-call gating, dataset capture, the demo gateway, CLI and benchmark harness). Decision IR section in the IR format guide, `decide` entries in the Bridge, Router and types API pages, a decision-patterns section in Integration Patterns, and a Typed Decisions examples section.

## 0.2.1

### Patch Changes

- 6f5e0a9: Add `LayaBackendAdapter`, running ConvAI's Laya typed-decision model in-process via `@receptron/laya` -- a real TypeScript/ONNX Runtime port (github.com/receptron/laya), not a hosted API. No network call, no API key, no Python service.

  Split into two packages: `@johnhenry/aimatey-native-onnx` is a general `onnxruntime-node` integration layer (shared execution-provider/session/cache config, a lazy-load helper, consistent error mapping) not tied to Laya, so a future ONNX-backed adapter shares it rather than reinventing it -- mirroring how `native-model-runner` already generalizes subprocess-based local backends. `@johnhenry/aimatey-native-laya` is the first consumer, implementing only `metadata`/`decide()`/`estimateDecisionCost()` (decision-only, like `TypeSafeBackendAdapter`).

  Both are Node-only, deliberately: `onnxruntime-node` is native bindings and cannot run in a browser. A browser-capable variant needs `onnxruntime-web` instead (WASM/WebGPU, a genuinely different API), which would be a separate package -- see `native-onnx`'s module comment.

  Corrects `LayaFrontendAdapter`'s module comment, which previously assumed Laya needed a new, separately-hosted Python wrapper service before a backend adapter was possible. That assumption is now known wrong; `@receptron/laya` made it unnecessary.
