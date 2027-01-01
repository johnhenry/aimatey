# @johnhenry/aimatey-native-laya

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-native-laya.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-native-laya)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-native-laya.svg)](LICENSE)

Run Aimatey typed-decision requests against ConvAI's Laya model on-device, via
[`@receptron/laya`](https://github.com/receptron/laya) -- a real TypeScript/
ONNX Runtime port, not a hosted-API wrapper. No network call, no API key.

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

A second backend, `LayaJsBackendAdapter` on the
`@johnhenry/aimatey-native-laya/js` subpath, runs the same model through
[`@johnhenry/laya`](https://github.com/johnhenry/laya-js) (laya-js) on MLX,
WebGPU or CPU, including in a browser. See
[laya-js backend](#laya-js-backend-mlx--webgpu--cpu) below.

## Requirements

- Node.js 18+ (this package: Node 26+)
- The optional native binding: `npm install @receptron/laya` (0.1.2 or
  0.2.x; the adapter has been run against both)
- ~1.7GB of ONNX weights, downloaded from HuggingFace on first use and cached
  locally (`cacheDir`, or `@receptron/laya`'s own `LAYA_CACHE` default)

## Installation

```bash
npm install @johnhenry/aimatey-native-laya @receptron/laya
```

## Quick Start

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { LayaFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { LayaBackendAdapter } from '@johnhenry/aimatey-native-laya';

const backend = new LayaBackendAdapter();

// Sessions are loaded lazily on first decide(); initialize eagerly to
// surface a missing-dependency or download failure early.
await backend.initialize();

const bridge = new Bridge(new LayaFrontendAdapter(), backend);

// IR in, IR out. The frontend is not involved.
const response = await bridge.decide(
  { headline: 'Local sea levels rising faster than predicted' },
  { urgency: { type: 'score', instructions: 'How urgent is this?', criteria: ['low', 'medium', 'high'] } }
);

// Laya's own request/response shapes in and out, via the frontend adapter.
const native = await bridge.decideFrom({
  state: { headline: 'Local sea levels rising faster than predicted' },
  questions: { urgency: { type: 'score', instructions: 'How urgent is this?', criteria: ['low', 'medium', 'high'] } },
});

await backend.close();
```

## What the adapter declares

- `decisionModels`: `english`, `multilingual`, `typed-decisions`
- `decisionTypes`: `choice`, `score`, `noul`
- `decisionLimits`: 20 choice options (Laya is weak beyond that), 10 score
  levels, 512 state tokens (the English checkpoint; multilingual allows 1024),
  no images (`decisionImages: false`; images are dropped with a
  `capability-unsupported` warning)

## Behaviour notes

- `decide(request, signal)` honours `signal` before loading, before running,
  and once the result arrives. An in-flight ONNX run cannot be cancelled.
- The checkpoint is chosen when the session loads (`subfolder`), and
  `@receptron/laya`'s `systemOne()` takes no `task`/`lang`. A
  `parameters.model` that differs from `subfolder`, and
  `parameters.custom.task`/`lang`, are reported as `parameter-unsupported`
  warnings on `response.metadata.warnings` rather than ignored silently.
- A nested JSON state is read poorly by Laya (answers collapse to the middle
  of the scale), so it gets a `request-advisory` warning; the state is still
  sent as given. The 512 tokens (1024 on `multilingual`) are shared by a
  question's instructions, its options and the state, and `@receptron/laya`
  cuts options and instructions down to fit without saying so. A question
  that is clearly over, estimated from character count, gets a
  `token-limit-exceeded` warning that names it.
- `stateFormat` and `onOverBudget` change how the two cases above are
  handled; see [State options](#state-options).
- Laya's per-answer `rl_agent` sub-object is kept under
  `response.raw.rl_agent`, keyed by question. Convai measured its
  `act_probability` as uninformative, so treat it as diagnostic.
- Laya reports no `confidence` for `noul` answers; the adapter derives
  `max(p, 1 - p)`. `@receptron/laya` 0.2.0 adds an `answer_confidence`
  (`max(p)`) to every answer; it has no IR field and is left in
  `response.raw.answers`.

## State options

Both backends take two options. Leave them out and nothing changes: the state
is sent as given and problems are reported as warnings.

```typescript
const backend = new LayaBackendAdapter({
  stateFormat: 'prose', // default 'json'
  onOverBudget: 'reject', // default 'warn'
});
```

- `stateFormat: 'prose'` rewrites an object or array state as short sentences
  before the model sees it: `{ npc: { role: 'guard' }, tags: ['a', 'b'] }` is
  sent as `npc role: guard. tags: a; b.` A string state is sent as given. The
  rewrite is reported with an `info` warning (`parameter-normalized`).
  `stateToProse(state)` is exported if you want to see or adjust the text.
- `onOverBudget: 'reject'` throws a `ValidationError` with code
  `CONTEXT_LENGTH_EXCEEDED` instead of running a request that is over the
  token budget. The ONNX backend, and a laya-js `Router`, can only estimate the
  length from the character count, so a request near the limit can still get
  through and an unusual one that fits can be refused. A laya-js agent reports
  its real token count, and a request that exactly fills the budget is refused
  too. With a `Router`, a state that would fit the multilingual checkpoint's
  1024 tokens is only refused when `parameters.model` names another checkpoint.

**Do not use `'prose'` with text you do not trust.** In the
[measurement for #273](https://github.com/johnhenry/aimatey/issues/273#issuecomment-7892678106),
writing the state as prose (a hand-written paragraph, not this function's
output) raised Laya's accuracy on clean choice questions only from 13% to 22%,
and raised the share of planted instructions it obeyed from 10% to 65%. It
helped more on `noul` (50% to 67%) and `score` (20% to 43%) questions.

## laya-js backend (MLX / WebGPU / CPU)

`LayaJsBackendAdapter` answers the same decision requests through
[`@johnhenry/laya`](https://www.npmjs.com/package/@johnhenry/laya): native
MLX on Apple Silicon (Node/Bun), WebGPU (browsers, and Node/Bun through
Dawn), or a pure-TypeScript CPU reference. It is a separate entry point and
imports nothing from the ONNX one, so it can be bundled for a browser.

```bash
npm install @johnhenry/aimatey-native-laya @johnhenry/laya
npm install @johnhenry/backend-mlx      # macOS on Apple Silicon
npm install @johnhenry/backend-webgpu   # browsers; Node/Bun through Dawn
```

`@johnhenry/laya` 0.4 is an optional peer dependency (Node 26+, Bun 1.2+, or a
browser). The GPU backends are optional peers of `@johnhenry/laya` itself.

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { LayaFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { LayaJsBackendAdapter } from '@johnhenry/aimatey-native-laya/js';

const backend = new LayaJsBackendAdapter({
  model: 'aac6fef/laya-mlx', // Hugging Face repo, local directory, or base URL
  checkpoint: 'english', // optional: the name this checkpoint goes by
  loadOptions: { backend: 'auto' }, // laya-js load(): 'auto' | 'mlx' | 'webgpu' | 'cpu', dtype, offline, ...
});

const bridge = new Bridge(new LayaFrontendAdapter(), backend);
const response = await bridge.decide(
  'I was billed twice. Please refund the duplicate.',
  {
    department: {
      type: 'choice',
      instructions: 'Who should handle this?',
      criteria: { billing: 'charges, refunds', technical: 'bugs, outages' },
    },
    refund: { type: 'noul', instructions: 'Does the user ask for a refund?' },
  }
);

await backend.close();
```

### Supplying the runtime

| Config | What happens |
| --- | --- |
| `{ model, loadOptions? }` | `@johnhenry/laya` is imported on first use and `load(model, loadOptions)` builds the agent. Node and Bun. |
| `{ model, load, loadOptions? }` | You pass laya-js's `load`. **Use this in a browser bundle**: a bundler cannot follow the adapter's dynamic import. |
| `{ predictor }` | You pass a built `LayaAgent` (or a test double). You own it; `close()` does not dispose it. |
| `{ predictor, routed: true }` | `predictor` is a laya-js `Router` (`@johnhenry/laya-router`). `parameters.model` and `parameters.custom.task`/`lang` are passed to it per request. |

```typescript
// Browser
import { load } from '@johnhenry/laya';
const backend = new LayaJsBackendAdapter({ model: 'aac6fef/laya-mlx', load });

// All three checkpoints, routed per request
import { Router as LayaRouter } from '@johnhenry/laya-router';
const layaRouter = new LayaRouter({ mlxRepos: true });
const routed = new LayaJsBackendAdapter({ predictor: layaRouter, routed: true });
```

### Mapping

| Question | Sent to laya-js | Answer |
| --- | --- | --- |
| `choice` | the same `criteria` object | `value`: the chosen label; `probabilities` by label |
| `score` | the same `criteria` array | `value`: expected level index (fractional); `probabilities` as an array in level order |
| `noul` | `criteria` when the request has it | `value`: probability of "true" |

- `confidence` is what laya-js reports, unchanged: `1 - H(p)/ln(k)` for
  choice and score, `max(p, 1 - p)` for noul. laya-js rounds to four
  places; the adapter does not round, clamp or harden anything. A predictor
  that reports no confidence gets none on choice and score answers.
- laya-js's own result, including each answer's `action.act_probability`
  and a Router's `routing` decision, is kept on `response.raw`.
- A question laya-js rejects (too many options for the token budget, empty
  criteria) or a state it cannot serialize is a `ValidationError`
  (`INVALID_REQUEST`). An answer that is missing or does not fit its
  question is a `ProviderError`. Neither is retryable.
- Images cannot be used and are reported with a `capability-unsupported`
  warning. On a single agent, a `parameters.model` other than the loaded
  one and `parameters.custom.task`/`lang` are reported with
  `parameter-unsupported` warnings.
- A nested JSON state is read poorly by Laya (answers collapse to the middle of the scale), so it gets
  a `request-advisory` warning; the state is still sent as given. When the question, options and state
  fill the model's token budget (512 on the English checkpoint) laya-js cuts the end of the state off
  without saying so: an agent that can report what it will send gets a `token-limit-exceeded` warning,
  and a Router (which cannot) gets one when the state is clearly longer than the budget. Neither
  check changes the request, unless you set the [state options](#state-options).
- It declares the same limits as the ONNX backend (20 choice options, 10
  score levels, 512 state tokens, no images, one request at a time).
  `decisionModels` is the loaded checkpoint, or all three with a Router.
- laya-js prints a warning when a checkpoint ships calibration
  temperatures it has to clamp. Pass `loadOptions.warn` to receive it.

## License

MIT - see [LICENSE](./LICENSE) for details.
