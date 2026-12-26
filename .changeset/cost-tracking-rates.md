---
'@johnhenry/aimatey-middleware': minor
---

Cost tracking for chat finds the rate of the provider again, so spending that was recorded as $0 now counts toward the thresholds.

- `createCostTrackingMiddleware()` looks at the backend that answered. Before, the provider was always `unknown` with a `Bridge`, so `providers` prices and the default rates never applied: a model without a price of its own was recorded as $0. `provider` of the cost records has the name of the backend now.
- Prices for `groq` also apply to the backend name `groq-backend`, and so on.
- The default rates are those of a current model of each provider. Per 1M input / output tokens: Anthropic 2 / 10 (was 3 / 15), OpenAI 2 / 10 (1.25 / 10), Gemini 0.75 / 3.75 (0.3 / 2.5) and 1.5 / 7.5 from 2027-01-01, Mistral 0.7 / 2.1 (0.4 / 2), DeepSeek 0.3 / 1.2 (0.27 / 1.1), xAI 2 / 6 (3 / 15), Groq 0.33 / 0.71 (0.05 / 0.1).
- A model without any price is still recorded as $0, with `metadata.costSource: 'none'` and one warning per model (new option `logger`).
- `createStreamingCostTrackingMiddleware()` checks the thresholds too.

What can change for you: thresholds that never fired can fire now. If your `onThresholdExceeded` throws, `chat()` rejects after the answer was received, and a stream ends with an error. Prices in `providers` now also replace the list price of known models of that provider. `providers.unknown` is no longer used for a named backend.
