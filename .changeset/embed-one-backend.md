---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-backend": minor
---

**One embedding response never has vectors of two backends** (#651). `Router.embed()` splits a long input itself, by the limit of the backend that it asks. If a part fails, the next backend gets the whole input, and the response has the `model-substituted` warning. The parts that were finished before are then paid twice, and the costs of the router (`trackCost`) do not have them. With `fallbackStrategy: 'none'`, the error is thrown.

- **The limits of the providers are kept behind a router.** Before, nothing was split there by default, so 5,000 texts went to OpenAI in one request, although it takes 2,048. Only the number of texts is kept, not the tokens: OpenAI also takes at most 300,000 tokens in one request, so set a lower `maxBatchSize` for long texts.
- `maxBatchSize` can lower the limit of a backend behind a router, but no longer raise it. 0, negative and broken numbers are a `ValidationError`.
- For the statistics, `latency` and the circuit breaker, all parts together are one request.
- `bridge.embed()` throws an error if two parts come back from different backends or models, for example from a router of your own. If your adapter splits long inputs itself, set `capabilities.splitsEmbeddings`.

**DashScope gets as many texts as it takes:** 20 in one request for `qwen3.7-text-embedding`, 10 for every other model. It was 100, which its reference does not allow. `DashScopeBackendAdapter.embed()` splits long inputs itself now. Also without a router, `maxBatchSize` can now only lower this limit.

**An `onWarning` hook of the router that throws or rejects no longer fails the request.** Its error is ignored, as for the listeners of the bridge. This is for chat too.

**Wrong or unreachable `dimensions` are no longer hidden** (#652). `bridge.embed()` throws a `ValidationError` for 0, negative and broken numbers. If the vectors of the backend are shorter than you asked for, they stay as they are, as before, but `dimensions` in the response is now their real length, with a warning. `dimensionStrategy: 'pad'` still fills them with zeros.
