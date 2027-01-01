# @johnhenry/aimatey-patterns

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-patterns.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-patterns)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-patterns.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.patterns@0.2.1`.

Production integration patterns for the [aimatey](https://github.com/johnhenry/aimatey)
Universal AI Adapter System — the validated patterns from the pattern library, packaged as
importable utilities.

```bash
npm install @johnhenry/aimatey-patterns
```

## Patterns

| Utility | Purpose |
|---|---|
| `createComplexityRouter()` | Route by query complexity: cheap models for simple queries, capable models for hard ones |
| `createParallelAggregator()` | Query several providers at once; fastest-wins, all-results, or a custom judge |
| `createFailoverMiddleware()` | Bridge-level failover to fallback adapters (Router users: prefer built-in fallback chains) |
| `createCostOptimizer()` | Cost-optimized routing plus a sliding-window budget ceiling |
| `createBatchProcessor()` | Bounded-concurrency queue with token-bucket rate limiting and retries |
| `createEmulatedDecisionBackend()` | Wrap a chat backend so `Bridge.decide()` works on it through structured output (opt-in; no probabilities) |
| `createEscalatingDecisionBackend()` | Answer with a cheap decision backend first and send only the uncertain questions to the next one |

## Quick start

```typescript
import { createComplexityRouter, createBatchProcessor } from '@johnhenry/aimatey-patterns';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { OpenAIBackendAdapter, AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';

const router = createComplexityRouter({
  tiers: [
    { backend: 'fast', maxComplexity: 40 },
    { backend: 'powerful', maxComplexity: 100 },
  ],
  backends: {
    fast: new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY }),
    powerful: new AnthropicBackendAdapter({ apiKey: process.env.ANTHROPIC_API_KEY }),
  },
});

const bridge = new Bridge(new OpenAIFrontendAdapter(), router);

const processor = createBatchProcessor({
  execute: (request) => bridge.chat(request),
  concurrency: 5,
  requestsPerSecond: 10,
});
```

## Emulated decisions

`createEmulatedDecisionBackend(chatBackend, opts?)` makes any chat backend answer typed-decision
questions (`choice` / `score` / `noul`) with one structured-output call. It is **opt-in**: `Bridge`
and `Router` never emulate decisions on their own, so a chat backend only answers `decide()` when
you wrap it. It is also **honest**: the answers carry no `probabilities` and no `confidence` (a chat
model has no calibrated distribution to report, and a made-up one would mislead), every response has
a `capability-emulated` warning, and the adapter declares `decisionsEmulated: true`. A `noul` is the
one graded answer: the model is asked for the probability that the answer is yes, and that number
(0 to 1) is the `value`. It is the model's own estimate, not a calibrated probability, but it is no
longer a hard 0 or 1, so `probabilityBetween` rules, decision bands, a decision gate and the
escalating backend have a middle to act on. Pass `noul: 'boolean'` to get the old true/false question
with a `value` of exactly 1 or 0. Small models drift
from the schema, so near-misses are coerced rather than rejected: a boolean, `"true"` / `"false"`
(any case), a numeric string or a percentage with its sign (`"85%"`) for a `noul`, a numeric string
or number for a `score` index, and a trimmed,
case-insensitive match for a `choice` key or score label (an exact match always wins). Each
coercion adds a `response-malformed` warning; anything else outside the enum or the 0 to 1 range
still rejects (a bare `85` is not guessed at). Prefer a real
decision model (Jev, Laya, Tev1, Ollama's `nimble`) where one is available, and use this as the
fallback or for local experiments.

```typescript
import { createEmulatedDecisionBackend } from '@johnhenry/aimatey-patterns';
import { OllamaBackendAdapter } from '@johnhenry/aimatey-backend';

const backend = createEmulatedDecisionBackend(new OllamaBackendAdapter(), {
  model: 'qwen2.5:3b',
  includeReasoning: true, // answers get a short `reasoning` string
});
const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);

const { answers } = await bridge.decide(ticketText, {
  team: {
    type: 'choice',
    instructions: 'Which team should handle this?',
    criteria: { billing: 'Charges and invoices', auth: 'Login problems', other: 'Anything else' },
  },
  urgent: { type: 'noul', instructions: 'Does the customer need this today?' },
});
// answers.team => { type: 'choice', value: 'billing', reasoning: '...' }   (no probabilities)
// answers.urgent => { type: 'noul', value: 0.85, reasoning: '...' }       (self-reported)
```

Options: `model`, `concurrency` (chat calls in flight, default 4), `includeReasoning`, `noul`
(`'probability'`, the default, or `'boolean'`), `temperature`, `maxOutputTokens`, `timeoutMs`,
`name`, `systemPrompt`.

The chat call's parameters:

| Option | Default | What it does |
| --- | --- | --- |
| `temperature` | `0` | Sampling temperature. `null` sends none. |
| `maxOutputTokens` | sized from the questions | Output-token limit (`parameters.maxTokens`). `null` sends none. |
| `timeoutMs` | no deadline | Deadline for each chat call. `null` is the same as leaving it out. |

- **`temperature`.** Some models accept only their default temperature and answer a request that
  sets one with a 400. The parameter is left out, with a `parameter-unsupported` warning on the
  response, when the chat backend declares `capabilities.supportsTemperature: false`, or when the
  backend rejects a call with an error that identifies `temperature` as the problem. In the second
  case that call is retried once without it and the model is remembered for the life of the
  adapter, so only the first decision pays for the extra call. The error is recognised from an HTTP
  400 / 422 whose body names the parameter (`error.param: "temperature"`, as OpenAI-shaped APIs
  return), or failing that whose provider message says `temperature` is unsupported;
  `isUnsupportedTemperatureError(error)` is the check, exported for reuse. Pass `temperature: null`
  when you already know the model takes none, and no call is wasted. An error about the
  temperature's *value* (out of range, "must be between 0 and 2") is not a refusal of the parameter
  and is never retried: it reaches the caller.
- **`maxOutputTokens`.** The default is a ceiling on a runaway reply, not a tight fit: 4096 tokens,
  plus the longest allowed answer to each question, plus 256 per question with `includeReasoning`.
  The headroom is there because a model that reasons before answering spends the same limit on its
  reasoning. A reply that the limit cuts off before it is complete JSON rejects with a
  `ProviderError` that names `maxOutputTokens`. A chat backend that refuses the limit itself
  (`max_tokens` is not supported with this model) gets the same treatment as `temperature`: the call
  is retried once without it, with a `parameter-unsupported` warning, and the model is remembered.
  An error about the limit's *value* (too large) is not retried.
- **`timeoutMs`.** When the deadline passes the chat call's signal is aborted and `decide()` rejects
  with a `ProviderError` whose `code` is `PROVIDER_TIMEOUT` (retryable), even if the backend ignores
  its signal. Your own abort signal still works and is kept apart: it rejects with your abort reason
  (an `AbortError`), never with `PROVIDER_TIMEOUT`. Time spent queued behind `concurrency` does not
  count. There is no deadline by default: a fair one differs by orders of magnitude between a hosted
  model and a local one that is still loading, and the token limit already bounds a reply.

```typescript
const backend = createEmulatedDecisionBackend(chatBackend, {
  model: 'gpt-6-luna',
  temperature: null, // this model takes only its default
  maxOutputTokens: 2000,
  timeoutMs: 15_000,
});

try {
  await backend.decide(request, controller.signal);
} catch (error) {
  if (error.code === 'PROVIDER_TIMEOUT') {
    // the deadline passed
  } else if (error.name === 'AbortError') {
    // controller.abort() was called
  }
}
```

Questions become a JSON schema (`choice` -> enum of keys, `score` -> enum of level
labels, `noul` -> number, or boolean with `noul: 'boolean'`; the number has no `minimum` /
`maximum` because several providers' strict structured output rejects them, so the range is
checked when the reply is read). If the chat backend lacks native structured output a JSON-only
instruction is added and the reply is parsed defensively; an answer outside its enum rejects with a
`ProviderError` naming the question. Images are passed to multi-modal chat backends and dropped
(with a warning) otherwise. `estimateDecisionCost()` delegates to the chat backend's `estimateCost()`.

## Decision patterns

Typed-decision models report confident answers that are not always trustworthy: they can follow an
option's *name* instead of its definition, be talked around by text inside the `state`, and ship
over-confident. These factories are **default-off**: nothing registers them for you. Middleware ones
plug into `bridge.useDecision()`; the ensemble is a backend.

**Escalation.** Rerun the whole request on a stronger backend when answers are shaky. The condition is
Vercel AI Gateway's `when` contract (`confidenceBelow`, `probabilityBetween`, `any`, `all`,
`atLeast`; max 5 levels, 1-20 conditions per list), validated against the request's question types
up front. The fallback's response is returned with `metadata.custom.escalation`
(`triggeredBy`, `primaryModel`, `primaryBackend`, `primaryUsage`), and `usage` is the **sum of both
stages**, as Vercel bills them. A rule that cannot apply to a request (`confidenceBelow` with no
`choice`/`score` question, `probabilityBetween` with no `noul` one) throws a `ValidationError` by
default; pass `onUnmatchable: 'skip'` to treat that leaf as not matched instead, so one policy can
serve mixed requests (a skipped leaf never matches: it adds nothing inside `any` and keeps an
`all` from matching). Unknown question names and malformed conditions still throw. A missing `confidence` matches `confidenceBelow` (reason
`confidence_unavailable`), so an emulated primary always escalates.

```typescript
import { createDecisionEscalation, createEmulatedDecisionBackend } from '@johnhenry/aimatey-patterns';

bridge.useDecision(
  createDecisionEscalation({
    fallback: createEmulatedDecisionBackend(chatBackend, { model: 'qwen2.5:3b' }),
    when: { any: [{ question: 'team', confidenceBelow: 0.7 }, { probabilityBetween: [0.4, 0.6] }] },
  })
);
```

`evaluateDecisionCondition(condition, answers)` is the pure predicate, and
`decisionBands(answer, { act, review })` sorts one answer into `'act' | 'review' | 'escalate'`
(confidence for `choice`/`score`, `noulConfidence(value)` for `noul`). **Choose the `act` and `review`
thresholds from your own `calibrationReport()`, not from defaults**: confidence is distribution
concentration (`decisionConfidence()` in `@johnhenry/aimatey-utils`: `1 - H(p) / ln(n)`), not accuracy, and there are deliberately no built-in numbers.

**Escalating backend.** `createEscalatingDecisionBackend(tiers, { policy })` is the backend form:
an ordered list of decision backends, cheapest first. Each tier is asked only what is still open; an
answer the policy accepts is final, and the rest go to the next tier, so one hard question does not
pay for rerunning the easy ones. It is a `BackendAdapter`, so `Bridge.decide()`,
`Bridge.decideBatch()` and `createDecisionGate()` take it as they take any backend.

```typescript
import {
  createEscalatingDecisionBackend,
  createEmulatedDecisionBackend,
} from '@johnhenry/aimatey-patterns';

const backend = createEscalatingDecisionBackend(
  [
    smallDecisionBackend, // or { backend, model } to pin a model on a tier
    createEmulatedDecisionBackend(chatBackend, { model: 'gpt-6.2-sol' }),
  ],
  {
    policy: {
      choice: { minTopProbability: 0.7, minMargin: 0.2 },
      score: { minConfidence: 0.3 },
      noul: { uncertainBand: [0.3, 0.7] },
    },
  }
);
const res = await new Bridge(frontend, backend).decide(ticket, questions);
res.metadata.custom.decisionTiers.answeredBy.team;
// => { tier: 1, backend: '...', model: 'gpt-6.2-sol', confident: true }
```

The policy (`DecisionConfidencePolicy`) has no default numbers, for the same reason the bands have
none:

| Type | Rule | Escalates when |
|---|---|---|
| `choice` | `minTopProbability` | the winning option's probability is below it |
| `choice` | `minMargin` | the two highest probabilities are closer than it |
| `choice`, `score`, `noul` | `minConfidence` | `confidence` is below it (the given one, else derived from `probabilities`; for `noul`, `noulConfidence(value)`) |
| `score` | `minTopProbability` | the most likely level's probability is below it |
| `noul` | `uncertainBand: [lo, hi]` | the value lies inside, inclusive |
| any | `shouldEscalate(context)` | it returns `true` (`false` accepts, `undefined` keeps the thresholds' verdict) |

Minimums are strict (equal is accepted). A threshold that an answer has no signal for (an emulated
`choice` has no `probabilities`) escalates by default; `whenUnavailable: 'accept'` lets it through.
`decisionEscalationReason(answer, policy)` is the pure check.

Options: `scope` (`'question'`, the default, sends on only the uncertain questions; `'request'`
sends on everything the tier was asked, for backends whose answers lean on each other),
`onTierError` (`'escalate'`, the default, passes over a tier that throws; `'throw'` rejects),
`onEscalate`, `name`. An aborted signal always rejects and is checked before every tier. The last
tier's answers are returned whatever their confidence, marked `confident: false`; if a later tier
fails, the earlier uncertain answer is kept with a warning, and a question no tier answered rejects
with the last error.

`metadata.custom.decisionTiers` (`DecisionTiersInfo`) is `{ answeredBy, tiers }`: per question the
tier index, backend, model and `confident`; per tier that ran, what it was `asked`, what it
`answered`, what it left `uncertain` (each with a reason such as `top_probability_below`,
`margin_below`, `probability_in_band`, `signal_unavailable`, `tier_error`), its `error` and its
`usage`. Response `usage` is the sum over the tiers that ran. `model` is the answering tier's when
one tier produced every final answer, otherwise `name(model-a,model-b)`. Capabilities are the
intersection of the tiers'.

Use the middleware (`createDecisionEscalation`) when you want Vercel's `when` contract and a whole
rerun attributed to one model; use the backend for more than two tiers, per-question escalation, or
anywhere a backend is expected (a gate, an ensemble member, a router entry).

**Neutral option keys.** Rewrites each `choice` to `opt_1..n` with the original key folded into the
description (`"billing: Charges and invoices"`), and maps `value` and `probabilities` back. In
arXiv 2609.26758, reassigning option names flipped Laya's answer 76.9 % of the time (Jev 32.5 %)
against 6.5 % with neutral keys. `shuffle` + `seed` randomize order repeatably; `noulAsChoice` also
turns each `noul` into a two-option choice.

```typescript
bridge.useDecision(createNeutralOptionKeys({ shuffle: true, seed: 7 }));
```

**Ensemble.** A backend that asks every member and aggregates per question: mean (or `'median'`, or
your function) of probabilities, then argmax; `confidence = mean(member confidence) x (1 -
disagreement)`. A member without probabilities counts as a one-hot vote, with a warning.
`metadata.custom.ensemble` lists each member's answers and the per-question disagreement.

```typescript
const ensemble = createDecisionEnsemble([jev, nimble, emulated], { aggregate: 'median', timeout: 20_000 });
```

**State screening.** Fences untrusted parts of `state` in explicit markers with a "data, not
instructions" preamble and, if given a `screener`, first asks one `noul` question about it. Check
Point found that a planted fake audit flipped a verdict *with unchanged high confidence*, so an
injection cannot be spotted from the answer afterwards; screening has to come before the model.

```typescript
bridge.useDecision(
  createStateScreening({ untrusted: () => ['report.body'], screener: cheapBackend, onFlag: 'throw' })
);
```

**Calibration.** Rescales probabilities with a temperature per question type and option count
(`softmax(log p / T)`; `noul` via logit), then recomputes `confidence`. It never changes the winner.
Fit `T` from labeled runs with `fitTemperature()` and check the result with `calibrationReport()`
(Brier, ECE, ten reliability buckets), both in `@johnhenry/aimatey-testing`. `calibrationReport()` buckets on the winner's probability mass from `probabilities` (not on `confidence`, which is concentration, not P(correct)); `confidence` is only a fallback for answers without `probabilities`. `nameInvariance()`
there measures how much a model needs neutral keys, with no labels.

```typescript
const { temperature } = fitTemperature(labeledRuns); // > 1: the model is over-confident
bridge.useDecision(createTemperatureScaling({ byType: { noul: temperature } }));
```

See the [pattern guide](https://github.com/johnhenry/aimatey/blob/main/docs/PATTERNS.md) for
the full write-ups, benchmarks, and trade-offs behind each pattern.

## License

MIT
