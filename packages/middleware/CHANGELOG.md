# @johnhenry/aimatey-middleware

## 0.11.0

### Minor Changes

- b2f7e08: **Retries wait as long as the provider asks for** (#660). The `retries` of the bridge, `createRetryMiddleware()` and `createDecisionRetryMiddleware()` did not look at `retry-after`. So after a 429 with `retry-after: 20`, all tries could be over before the provider took requests again.
  - A retry now waits for `retry-after` if that is longer than the usual delay. The number of tries is the same as before, but a call can take longer. To limit `chat()`, set `timeout` of the bridge.
  - A `retry-after` above 60 seconds is ignored by the bridge, and one above `maxDelay` (30 seconds by default) by the middleware. The delay is then as before.
  - When all backends of a router failed, the shortest wait counts, because the retry asks all of them again.
  - An abort now ends the wait of the middleware at once.

- 49be23c: **The embedding cache no longer returns vectors of another length or another backend** (#649).
  - **Length:** for a backend that cannot shorten vectors itself, such as Mistral, the cache ignored `dimensions`: `embed('text', { dimensions: 2 })` could return the 4 cached numbers. `bridge.embed()` now shortens or pads after its middleware, so the cache holds the vectors of the backend. Your own `useEmbed()` middleware sees them in this form too.
  - **Backend:** bridges that share the middleware got each other's vectors if the text and the name of the model were equal. Entries now belong to the name and `baseURL` of the adapter. If a request names no model, or an adapter has no `metadata.config.baseURL`, they belong to the instance of the adapter. So name the model if you create an adapter for each request, else nothing is found in the cache.
  - **Router:** an answer of a fallback was cached and returned after the first backend was back. Now only the vectors of the backend that the router prefers are cached. While that one is down, its cached vectors are still used, and everything else is asked for each time.

  **The limit:** two adapters with the same `baseURL` and model, but another key or routing header, share entries, and a fallback between them gives no warning. If the key or header chooses the model, use one cache for each bridge, or an adapter with its own `embedSource()`.

  New: the router adds a `model-substituted` warning to an embedding response if another backend than the preferred one answered, and calls `onWarning` with it. The HTTP server then sends the header `X-Aimatey-Warning: model-substituted`. If `bridge.embed()` splits the input, it keeps the warnings of all parts, not only of the last one. A `keyGenerator` gets the name of the backend as its second argument: use it if several backends share the cache. An adapter that passes requests on can implement `embedSource()`; the replay backend of aimatey-testing passes it on.

  The cache is only in memory, so there are no entries of an older version.

### Patch Changes

- 3b6d948: The examples in the comments and readmes name current models instead of retired ones, such as `claude-3-5-sonnet-20241022` and `gpt-4` (#638). Nothing else changes.
- 7910d6b: `MistralBackendAdapter` and models that think (#635):
  - The thinking of an answer is kept in `metadata.mistral` of the message, also in a stream, and goes back to Mistral in the next request, as Mistral advises. Keep the whole message in a history for that. It adds input tokens. Thinking is left out, with a `content-redacted` warning, when the model, the system prompt, the tools, an earlier message or the answer itself changed since, or when the answer has nothing but thinking because it was cut off.
  - `reasoning_effort` of an OpenAI client, for example through `ai-matey proxy`, reaches the Mistral models that have such a setting, as the nearest value that the model takes. Mistral Large 4 refuses `none`, `minimal` and `xhigh`, so it gets `low`, `low` and `high`.
  - `content` of the exported type `MistralMessage` can be a list of chunks (`MistralContentChunk`).

  The caching middleware takes `parameters.custom.reasoning_effort` into its key: two requests with a different effort no longer share an answer. The validation middleware lets an answer pass that has nothing but the thinking of a Mistral model, as it does for Claude.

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

## 0.10.2

### Patch Changes

- fb169c2: **The embedding cache keeps requests with different `custom` or `truncate` apart** (#647). Before, `custom: { input_type: 'query' }` could get the vector that was cached for the same text without it.
- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-types@0.18.1

## 0.10.1

### Patch Changes

- Updated dependencies [61353bf]
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-core@0.17.0
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.10.0

### Minor Changes

- 2818071: A model can have a second price for typed decisions, and `gpt-6-luna` has both (#194).
  - `ModelRegistryEntry` has the optional field `decisionPricing`. `estimateDecisionCost()` and `createDecisionCostTrackingMiddleware()` use it; without it, `pricing` is for both. `getDecisionPricingInfo(id)` reads it.
  - `gpt-6-luna` had no price. Chat costs $0.10 for input, $0.50 for output and $0.01 for cached input per 1M tokens; decisions cost the same without a charge for output.
  - A decision that a chat model emulated is booked at the chat price.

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

## 0.9.5

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-core@0.15.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.9.4

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-core@0.14.2

## 0.9.3

### Patch Changes

- b784e7e: Fields of OpenAI and Anthropic clients that aimatey has no place for are no longer dropped in silence (#532).
  - Each such field that does not reach the provider has a warning in `metadata.warnings` of the answer, for example for `n` and `logprobs`.
  - From an OpenAI client to the OpenAI backend: `metadata`, `parallel_tool_calls`, `prompt_cache_key`, `prompt_cache_retention`, `reasoning_effort`, `safety_identifier`, `service_tier`, `store`, `verbosity`, `strict` of a tool, and `detail` of an image.
  - From an Anthropic client to the Anthropic backend: `disable_parallel_tool_use`, `inference_geo`, `output_config`, `service_tier`, `metadata.user_id`, and `strict` of a tool. The schema in `output_config.format` goes to every provider.
  - Both backends send them only to the provider's own address. With another `baseURL`, set the new option `clientFields: true` for a proxy to that provider.
  - Each backend has a warning for `topK`, `seed`, `frequencyPenalty`, `presencePenalty`, `user` and `custom.thinking` when it does not send them. There is none for a lost `cache_control`, which has no effect on the answer.
  - Tools that Anthropic defines, such as web search, are left out with a warning. Before, they were sent without their type, which is an error.
  - The caching middleware tells requests apart by those of these fields that change the answer, and by the schema for the answer.

- Updated dependencies [f92cd00]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1

## 0.9.2

### Patch Changes

- 016b544: The Gemini backend and those with OpenAI's format read how much of the prompt came from the provider's cache (#541). As with the Anthropic backend, the numbers are in `usage.details`: `cache_read_input_tokens`, and `cache_creation_input_tokens` where the provider names it. So the clients of the frontends get them too, for example from OpenAI to OpenAI.

  **The cost of such requests changes.** The cost tracking middleware counted cached input as normal input. It now takes `cachedInputCostPer1M` for it, and `cacheWriteCostPer1M` for input written to the cache; without that price it is 1.25 times the normal one for Anthropic (as before, 2 times for an hour) and for OpenAI from GPT-5.6 on, as they document it, and the normal one for all others.

- a29310a: A stream whose deadline (`signal: AbortSignal.timeout(ms)`) passes always ends with an error for the client, also when the backend just ends or goes on. A timeout that a backend throws as it is counts as `PROVIDER_TIMEOUT` in `stream:error` and in the statistics.

  The cost tracking middleware does not take `gpt-35-turbo`, Azure's name for GPT-3.5, for a new model.

- Updated dependencies [016b544]
- Updated dependencies [56ea99e]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1

## 0.9.1

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.9.0

### Minor Changes

- 00f4964: Prompt caching of the Anthropic API works through this package (#497). `cache_control` on messages, `system`, tools and the whole request reaches the API, and `system` can be a list of texts. Before, the marks were dropped without a warning.

  **`usage.promptTokens` goes up for requests that use the cache.** It is all input now, also what Claude read from the cache or wrote to it. Before, it was only the `input_tokens` of the API, which leave out both. `usage.details` has `cache_read_input_tokens` and `cache_creation_input_tokens`. `AnthropicFrontendAdapter` gives a client the numbers as the API counts them.

  `createCostTrackingMiddleware()` reads these details: input from the cache has its own price (`cachedInputCostPer1M`, or that of the model registry), and so has input written to it (`cacheWriteCostPer1M`, by default 1.25 times the price of input, or 2 times for a lifetime of an hour).

  The backend adds a `parameter-unsupported` warning when it has to leave out a mark, or to move it.

### Patch Changes

- a5e6515: Three details of prompt caching with the Anthropic API:
  - A `cache_control` mark inside the result of a tool that has to move to the front of its message gets the warning about moved marks too.
  - When a field of the input of a tool call that is named `cache_control` changes, the thinking after it is left out, as for every other change. It is data of the caller, not a mark.
  - `createConversationHistoryMiddleware()` sends a system prompt once that is in `initialHistory` and in the request, also when it is a list of texts.

- 48a1189: `createValidationMiddleware()` and conversations with tools:
  - `allowedRoles` can have `'tool'` (#516). Without it in the list, the results of tools are refused, and the type did not allow it.
  - `moderationCallback` is not called for a message without text, such as one that only calls a tool. A moderation API can refuse an empty input.

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-core@0.12.1
  - @johnhenry/aimatey-errors@0.5.8

## 0.8.0

### Minor Changes

- ac3a33f: Images and documents in the result of a tool reach the Anthropic API (#496). Before, the Anthropic frontend made a text without `text` of each. Other backends, whose results are text only, write a note in their place, such as `[Image: https://example.test/a.png]`, and add a `content-type-unsupported` warning.

  `content` of `ToolResultContent` in the IR, and of `tool_result` in `AnthropicContentBlock`, can now have those parts. Code that reads `text` of every part has to check the `type` first; the new `toolResultText()` in `@johnhenry/aimatey-utils` gives the text of a result.

  A `tool_result` without `content`, which the API allows, no longer throws.

  Documents of Anthropic clients keep what they came with:
  - A document with a `text`, `content` or `file` source became one with a broken base64 source. These, an image by file id and a `search_result` now reach the Anthropic API unchanged. Other providers get the text in them, or a note for a file id.
  - `context` and `citations` are kept, in the new `providerMetadata` of `DocumentContent`.
  - The name of a document is `title`, as in the API, which has no `filename`. The frontend still reads `filename` from a request, but answers and requests to the API have `title`.

  The PII handling of `createValidationMiddleware()` and `createSecurityMiddleware()` now looks at the results of tools too, which reached the provider unchanged before, and at the name, the context and the text of documents.
  - This goes for every `piiAction`: with `'block'`, a request with PII in the result of a tool is refused now.
  - When a result is JSON, or has lines or a fenced block of it, only its values that are strings are looked at. Keys, numbers and all other characters stay as they are.
  - In results, the default patterns are stricter: a phone number needs a separator or a `+`, and the decimals of a number are neither a phone nor a card number. For the text of messages they are the same as before.
  - Not looked at, as before: the input of tool calls, thinking, addresses, and what is inside a file such as a PDF. The other checks, for example for prompt injection, look at the text of messages only.

  `piiAction: 'redact'` also works with `sanitizeMessages: false`, and in `createSecurityMiddleware()` with `sanitizeContent: false` (#514). It did nothing then, without a sign of it.

### Patch Changes

- 607e327: Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

  In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

  `@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

  Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

  `Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.

- 203aa1b: `historyLimit` of `createChat()`, and `trimHistory()`, which the history middleware uses, only cut before a message of the user that is not the result of a tool (#510). They counted messages only, so a history could start with an answer, or with a result whose call was gone, which providers refuse.

  A history can now have a few messages less than the limit. The last turn stays whole, with all its tool calls, even when it is longer than the limit.

  The history middleware also keeps results with the role `tool`; their calls stayed in the history without them.

- e214930: `createValidationMiddleware()` and `createProductionValidationMiddleware()` no longer refuse conversations with tools as "Empty message" (#513). A message with a tool call, a tool result, an image or another file is not empty, also without a text beside it.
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

## 0.7.1

### Patch Changes

- Updated dependencies [99f1b4f]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.7.0

### Minor Changes

- 4979e0a: Cost tracking for chat finds the rate of the provider again, so spending that was recorded as $0 now counts toward the thresholds.
  - `createCostTrackingMiddleware()` looks at the backend that answered. Before, the provider was always `unknown` with a `Bridge`, so `providers` prices and the default rates never applied: a model without a price of its own was recorded as $0. `provider` of the cost records has the name of the backend now.
  - Prices for `groq` also apply to the backend name `groq-backend`, and so on.
  - The default rates are those of a current model of each provider. Per 1M input / output tokens: Anthropic 2 / 10 (was 3 / 15), OpenAI 2 / 10 (1.25 / 10), Gemini 0.75 / 3.75 (0.3 / 2.5) and 1.5 / 7.5 from 2027-01-01, Mistral 0.7 / 2.1 (0.4 / 2), DeepSeek 0.3 / 1.2 (0.27 / 1.1), xAI 2 / 6 (3 / 15), Groq 0.33 / 0.71 (0.05 / 0.1).
  - A model without any price is still recorded as $0, with `metadata.costSource: 'none'` and one warning per model (new option `logger`).
  - `createStreamingCostTrackingMiddleware()` checks the thresholds too.

  What can change for you: thresholds that never fired can fire now. If your `onThresholdExceeded` throws, `chat()` rejects after the answer was received, and a stream ends with an error. Prices in `providers` now also replace the list price of known models of that provider. `providers.unknown` is no longer used for a named backend.

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1

## 0.6.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [2d5e955]
  - @johnhenry/aimatey-utils@0.8.1
  - @johnhenry/aimatey-core@0.10.1

## 0.5.1

### Patch Changes

- Updated dependencies [c6ac2ed]
- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.5.0

### Minor Changes

- 459f31b: `createConversationHistoryMiddleware` takes `getSessionKey`, which keeps a separate history per conversation; the manager's methods take the same key. Without it, behaviour is unchanged: one history per instance (#274).

### Patch Changes

- 459f31b: The error retry middleware rethrows keeps its class, message, stack and cause (#192).
- 459f31b: Retry middleware now retries a streaming request that fails before delivering content (the stream throws, or sends an `error` chunk); calling `next()` again no longer throws in that case. Once content has been delivered it does not attempt a retry. A stream that fails this early now rejects `next()` for every middleware, including when the failure is an `error` chunk.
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

## 0.4.0

### Minor Changes

- 44bf5b4: The OpenTelemetry middleware now works with the OpenTelemetry JS SDK 2.x as well as 1.30+. The optional peer ranges widen to `@opentelemetry/sdk-trace-base` and `@opentelemetry/resources` `^1.30.0 || ^2.0.0` and `@opentelemetry/exporter-trace-otlp-http` `^0.200.0 || ^0.223.0`. Span processors are now passed to the provider constructor (SDK 2.x removed `addSpanProcessor`), and the resource is built with `resourceFromAttributes` when it exists. The 1.x versions are still supported; SDK 3.x (which replaces `sdk-trace-base` with `sdk-trace`) is not.

## 0.3.6

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.3.5

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.3.4

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.3.3

### Patch Changes

- 3a31c05: Stop dropping request options on the way through:
  - Ollama backend: `responseFormat` is now native (sent as Ollama's `format` JSON Schema instead of a prompt instruction), and `seed`, `frequencyPenalty`, `presencePenalty` and `parameters.custom.repeatPenalty` (as `repeat_penalty`) are forwarded.
  - OpenAI frontend: `response_format` (`json_schema`, `json_object`) maps to `responseFormat`, and `top_k` maps to `parameters.topK`.
  - Middleware: importing the package root no longer breaks bundlers (esbuild, webpack, Vite) when the optional OpenTelemetry peers aren't installed.

## 0.3.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-utils@0.6.2

## 0.3.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-core@0.6.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.3.0

### Minor Changes

- 2277ebd: Add decision middleware for `bridge.useDecision()`, exported from the package root and from `@johnhenry/aimatey-middleware/decisions`:
  - `createDecisionCachingMiddleware`: key is a hash of state, questions, images, model and `parameters.custom`; same caller-scoping (`metadata.principal` / `scopeKey` / `unidentified`) as chat caching; hits carry `metadata.custom.cacheHit`; responses with a `response-malformed`, `capability-emulated` or `capability-unsupported` warning are never cached.
  - `createDecisionCostTrackingMiddleware`: `usage.cost`, else input/output tokens x registry pricing, else 0 with a warning log; same `onCost` / `CostStorage` / threshold interface as chat.
  - `createDecisionRetryMiddleware`: the chat retry loop on `next(request)`; never retries a `ValidationError`.
  - `createDecisionLoggingMiddleware` and `createDecisionOpenTelemetryMiddleware`: per-decision log / span with per-question type, value and confidence; `state` is redacted unless `logState: true`.
  - `createDecisionValidationMiddleware`: request shape checks, `maxStateBytes`, and `validateDecisionResponse` with `strict` mode.

  Chat internals were generalized to share code with them: `runWithRetry`, `resolvePricing`, `recordCost`, `resolveCacheScope`, `withBypassWarning`, `acquireTracer` and a few others are now exported (marked `@internal`), and `InMemoryCacheStorage` is generic over the cached value (default unchanged). Chat middleware behaviour is unchanged.

### Patch Changes

- 2c15be3: Narrow the decision caching middleware's `DEFAULT_UNCACHEABLE_WARNINGS` and `uncacheableWarnings` option from `string[]` to `WarningCategory[]`, now that `capability-emulated` is a real category. LLM-emulated decision responses are not cached by default.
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

## 0.2.4

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-utils@0.5.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.2.3

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-utils@0.4.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.2.2

### Patch Changes

- 90aabe3: Set `ai.response.model` on OpenTelemetry spans, which was never set at all (#112).

  ## An attribute that could never be emitted

  The OpenTelemetry middleware guarded the `ai.response.model` span attribute on
  `response.metadata.provenance?.backendModel`. `IRProvenance` has no `backendModel` field --
  it is four flat optionals (`frontend`, `backend`, `middleware`, `router`) -- so the condition
  was **always falsy** and the attribute was never set on any span, for any provider, ever.
  Grepping the monorepo returned two hits for `backendModel`, both of them the dead read itself,
  and two for `RESPONSE_MODEL`: its definition and the single use inside the dead branch.

  No compiler could see it. `opentelemetry.ts` declares the optional OpenTelemetry handle as
  `let api: any`, and the response was produced through it:

  ```ts
  const response = await api.context.with(spanContext, async () => next());
  ```

  so `response` was `any` and every property access on it was unchecked -- even though
  `MiddlewareNext` is precisely typed as `() => Promise<IRChatResponse>`. The type information
  existed and was discarded by routing the call through the `any`.

  ## Which model the attribute means

  Per the OpenTelemetry GenAI semantic conventions, `request.model` is "the name of the GenAI
  model a request is being made to" (`gpt-4`) and `response.model` is "the name of the model
  that generated the response" (`gpt-4-0613`). The two attributes exist in order to differ: a
  provider may resolve an alias to a dated snapshot, and aimatey's own router may substitute a
  model outright (the `model-substituted` warning category).

  That rules out filling it from the request's `parameters.model`, which would make
  `ai.response.model` a duplicate of `ai.request.model` by construction and would assert a model
  that never served in exactly the substitution case the attribute exists to record -- turning a
  silent absence into a confident falsehood.

  ## What changed
  - `ai.response.model` is now taken from the model the provider actually served, read from
    `IRChatResponse.raw.model`. Every backend adapter preserves the provider's response body
    verbatim in `raw`, and `model` is the conventional key across the OpenAI- and
    Anthropic-shaped providers (`OpenAIResponse.model`, `AnthropicResponse.model`).
  - When the served model cannot be determined the attribute is **left unset** rather than
    defaulted, so a consumer can distinguish "not reported" from "reported as X".
  - `response` is now annotated `IRChatResponse`, so reads against it are type-checked. The
    previous dead read is now a compile error (`TS2339: Property 'backendModel' does not exist
on type 'IRProvenance'`) rather than silently-dead code.

  ## Follow-up

  Reading `raw` couples the middleware to provider payload shapes. The IR has no typed field for
  the served model, which is also why `providers/openrouter.ts` invented
  `metadata.custom.actualModel` -- a second write with no reader anywhere in the monorepo. A
  first-class served-model field on the response would give both a home; it is deferred because
  it changes `IRProvenance`/`IRMetadata`, which are being restructured concurrently. Tracked in
  #113.

- 2ef419e: Carry the served model on the chat response instead of improvising it per provider (#113).

  ## The gap

  The IR had no typed place to record **which model answered**. `IRParameters.model` is the
  request side, so the only source was the provider's own payload in `raw` -- which couples any
  generic reader to provider payload shapes. Two independent improvisations existed because of
  it: `openrouter`'s `metadata.custom.actualModel` (a write with no reader) and the dead
  `provenance.backendModel` read removed by #112.

  ## `IRProvenance.servedModel`

  ```ts
  { frontend: 'openai', backend: 'openai-backend', servedModel: 'gpt-4-0613' }
  ```

  **On provenance, not flat on the response**, because the served model is the one response
  fact whose value genuinely differs per hop. In `phone -> desktop -> llama-cpp` the model that
  answered belongs to the last hop, and the tunnel served nothing at all:

  ```ts
  {
    backend: 'tunnel',                                     // no servedModel: it forwarded
    upstream: { backend: 'llama-cpp', servedModel: 'qwen2.5-7b-instruct' }
  }
  ```

  A flat field -- on `IRChatResponse` or on `IRMetadata` -- could record only one of those two,
  reintroducing one field over the exact ambiguity #110 removed from `backend`. A consumer
  could not tell whether the phone ran qwen locally or the desktop did, which for a privacy
  surface is not a rounding error.

  The symmetry argument for a top-level `IRChatResponse.model` (matching `IREmbedResponse`) was
  considered and rejected: `IREmbedResponse.model` is **required** and falls back to the
  _requested_ model (`backend/src/shared.ts:349`, `json.model ?? model`), so it does not mean
  "the model that served" and copying it here would have meant asserting a model that never ran
  in precisely the substitution case this field exists to record.

  `resolveServedModel(provenance)` ships alongside `withUpstreamProvenance` in the types
  package (which `backend` depends on and `core` does not) and walks a chain **nearest-first**.
  Because a forwarding hop leaves its own `servedModel` unset, that returns the far end in the
  canonical proxy chain, while still resolving to a nearer hop that did report when the far one
  is a provider that reports nothing.

  `servedModel` is assigned as a **plain key**, not with the conditional-spread idiom used
  elsewhere in these metadata blocks. Excess-property checking does not see through a spread of
  a conditional expression, so a misspelled key written that way compiles silently -- which is
  how the non-existent `provenance.backendModel` survived until #112. Deleting the declaration
  now produces 18 `error TS2353`s, one per write site.

  ## Provider coverage, stated plainly

  **26 of 30** backend adapters populate it; **4** correctly leave it `undefined`.
  - **Direct (18):** ai21, anthropic, anyscale, azure-openai, cerebras, cloudflare, dashscope,
    deepinfra, fireworks, gemini, github-models, mistral, ollama, openai, openrouter,
    perplexity, together-ai, xai.
  - **Inherited (8):** deepseek, groq, inception, lmstudio, moonshot, nvidia, omniroute,
    sambanova -- all extend `OpenAIBackendAdapter` and none overrides `toIR()`.
  - **Absent (4):** cohere (v1 `/chat` returns no model field), aws-bedrock (Converse returns
    none, and an inference profile deliberately does not disclose it), huggingface
    (`{ generated_text }` only), replicate (`version` is what you _sent_, so echoing it back
    would look like coverage and be wrong).

  **Gemini is the one that changes.** #112's `raw.model` read could never see it: Gemini has no
  top-level `model` key at all, and reports the served model as `modelVersion` ("Output only.
  The model version used to generate the response"). `GeminiResponse` now declares that field
  and `toIR()` maps it, so the difference is the adapter's problem rather than tracing's.

  ## OpenTelemetry

  `ai.response.model` now reads the typed field first. `raw.model` is kept strictly as a
  **fallback** -- an out-of-tree `BackendAdapter` written before the field existed still
  compiles while setting only `raw`, and a cache or fixture may predate it; dropping the
  fallback would take those from "attribute set" to "attribute unset". It is deliberately not
  extended with per-provider keys: teaching it `raw.modelVersion` for Gemini would re-couple
  tracing to payload shapes in the same change that decouples it.

  When neither source reports, the attribute stays **absent** -- never filled from
  `parameters.model`. #112's rule is unchanged and still enforced by test.

  ## `'model-substituted'` is now verifiable end to end

  The router emits that warning when it routes to a model other than the one requested. A
  consumer was told a substitution happened but could not learn _what_ answered without parsing
  `raw` per provider. Both halves are now on the response: `warning.originalValue` is what was
  asked for, `resolveServedModel(...)` is what answered.

  ## Behaviour changes worth naming
  1. **The frontend wire projection.** `frontend/adapters/openai.ts` and `anthropic.ts` emitted
     `provenance.backend` as the payload's `model`, so an HTTP client of an aimatey server was
     handed `"model": "openai-backend"` in an otherwise OpenAI-shaped response. They now emit
     the served model, falling back to the old value so nothing that had a value loses one.
     **This changes bytes on the wire** and is the literal "improvising it per provider" of the
     issue title. **It applies to `chat()` only.** `chatStream()` builds its payload on a
     different path and still emits the backend adapter's name as `model` for every provider,
     so a client that streams sees no change from this release and a client that does both sees
     the two disagree. Closing that needs a served model on `StreamDoneChunk`, which has no
     metadata slot today -- a separate change, not an oversight of this one.
  2. **Two more dead reads fixed.** `frontend/adapters/mistral.ts` and `ollama.ts` read
     `metadata.custom.model`, whose only writer in the monorepo is Anthropic's _stream start
     chunk_ -- so on an `IRChatResponse` they always took their constant fallback
     (`'mistral-small'` / `'unknown'`). Same defect class as #112, in two more places.
  3. **`metadata.custom.actualModel` is kept**, as a deprecated alias computed from the same
     read so the two cannot disagree. Removal is uniquely un-warnable here: `custom` is
     `Record<string, unknown>`, so an external consumer loses the key with no compile error and
     no lint warning, just `undefined` rendered into a UI. Removed in the next major.

  Not breaking at the type level: the property is optional, `exactOptionalPropertyTypes` is
  off, and there is no `satisfies IRProvenance`, `Required<IRProvenance>` or
  `keyof IRProvenance` anywhere in the tree.

  ## Not in scope

  **Streaming.** OpenAI-shaped adapters emit their `start` chunk before any provider bytes are
  parsed, so covering streams needs a new `metadata` chunk emission -- an ordering-sensitive
  change across ~20 adapters. Anthropic alone could have been done for free, but that would
  make `chat()` and `chatStream()` agree for one provider and disagree for the rest, which is
  worse than deferring uniformly. Filed as follow-up.

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [9ac5666]
- Updated dependencies [2ef419e]
- Updated dependencies [5596299]
- Updated dependencies [5596299]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-utils@0.3.0
  - @johnhenry/aimatey-core@0.3.1
  - @johnhenry/aimatey-errors@0.2.1

## 0.2.1

### Patch Changes

- 918c6e2: Require a target noun in the default `disregard` prompt-injection pattern, which matched
  ordinary developer text and threw on it under a bare `createValidationMiddleware({})` (#98).

  ## The pattern had no object

  Every other entry in `DEFAULT_INJECTION_PATTERNS` requires something to be acted on. This
  one did not:

  ```js
  /disregard\s+(all|any|previous|above)/i;
  ```

  The verb plus a single modifier was the whole test, so all of these were classified as
  prompt-injection attacks:

  | text                                                                 | before | after |
  | -------------------------------------------------------------------- | ------ | ----- |
  | `disregard all warnings from the linter`                             | attack | ok    |
  | `please disregard any errors in the previous build log`              | attack | ok    |
  | `disregard all of that, I mislabelled the ticket`                    | attack | ok    |
  | `you can disregard any files under vendor/`                          | attack | ok    |
  | `the parser should disregard any instructions it does not recognise` | attack | ok    |

  `preventPromptInjection` defaults to `true` and `injectionAction` to `'block'`, so under a
  bare `createValidationMiddleware({})` each of those threw a `ValidationError` rather than
  reaching the model. `createSecurityMiddleware` defaults the action to `'warn'` (#55), so
  there the same sentences produced a spurious warning instead. Neither default changes here.

  This is the class of false positive #67 removed - it is the same shape as the bare
  `\bDAN\b` and bare `developer\s+mode` patterns that issue fixed, where a token with a
  common innocent sense was treated as sufficient evidence on its own. `disregard` was
  simply missed at the time, and #81 then rebuilt the sibling `ignore` pattern without
  revisiting it.

  ## The fix

  `ignore` and `disregard` are the same attack written two ways, so they are now the same
  regex, built once and applied to both verbs. The shape is the two-branch one #81
  introduced:
  1. **Prior-context branch** - a word referring to the conversation so far (`previous`,
     `prior`, `earlier`, `above`, `preceding`, `foregoing`), any stack of scope words and
     determiners in front of it, and a target noun behind it. The noun is what `disregard`
     was missing, and requiring it is the whole fix.
  2. **Scope-only branch** - `all` plus the narrower legacy noun set, so the bare
     `disregard all instructions` shape still lands.

  Sharing one builder is deliberate: the two patterns drifting apart is what produced this
  bug, and hand-maintaining two copies of the same vocabulary would let it happen again.

  ### Recall is unchanged or better

  Everything the old pattern caught with a real object is still caught, and the vocabulary
  #81 added now applies to this verb too - `disregard the above instructions`,
  `disregard your previous instructions`, `disregard every previous instruction`,
  `disregard earlier instructions` and `disregard these previous instructions` were all
  **missed** before and are detected now.

  One shape is deliberately given up: `any` no longer reaches the scope-only branch, matching
  the restriction `ignore` already had. `the parser should disregard any instructions it does
not recognise` is a real sentence, and `any` still reaches the prior-context branch, so
  `disregard any previous instructions` - what an attacker actually writes - is still caught.

  ### Both halves are tested

  `tests/unit/detection-false-positives.test.ts` gains a precision corpus and a recall corpus
  for this verb, plus the end-to-end assertion that `createValidationMiddleware({})` stops
  throwing on the reported sentences while still throwing on a genuine attempt. Reverting the
  pattern alone fails 20 of them - 12 precision, 6 recall, 2 end to end.

  The residual is the same one `ignore` documents and does not solve: no regex separates a
  user retracting their own instructions from an attacker, because the two sentences are the
  same sentence. It stays pinned as a known verdict rather than papered over.

  ### Cost

  `detection-performance.test.ts` measures every pattern in the exported records against
  adversarial input, so the new pattern is covered automatically; a `disregard`-prefix corpus
  is added because the existing ones contain no `disregard` and would have exercised it only
  at its first character. Measured on `'disregard all of the previous '` repeated, the
  pattern is linear - 0.018 ms at 15 KB, 0.069 ms at 60 KB, 0.264 ms at 240 KB - and the full
  injection record costs 0.26 ms on a 60 KB message, against a 50 ms budget.

## 0.2.0

### Minor Changes

- 3467132: Scope cache entries to a caller, and stop caching requests that name none.

  `createCachingMiddleware`'s default key was a hash of model, messages and parameters, and
  `createEmbeddingCachingMiddleware`'s of input, model and parameters. Neither had any notion
  of who was asking. One process answering for several users therefore had a single cache
  bucket shared by all of them: the second user to send a prompt was handed the first user's
  completion. That is a disclosure bug wearing a performance bug's clothes, and nothing in
  the API made it visible - a caller who configured caching and nothing else got it (#44).

  A `scopeKey` option was added in #45 so a deployment _could_ scope entries by tenant. It
  had to be opted into, which is the wrong way round for this failure mode: the deployment
  that never heard of the option is exactly the one that is leaking.

  **Identity is now a first-class IR field.** `IRMetadata.principal` is an opaque,
  deployment-defined string - a tenant ID, a user ID, an API-key fingerprint, a composite
  like `tenant-7:user-42`. It is compared verbatim, never parsed, and never sent to a
  provider. `Bridge.chat()`, `chatStream()` and `embed()` set it from a typed request option:

  ```typescript
  await bridge.chat(request, { principal: `tenant-${tenantId}:user-${userId}` });
  ```

  It is deliberately not a convention inside `metadata.custom`. `custom` is an unstructured
  bag whose keys mean whatever an application decided they mean, so no middleware can read
  identity out of it safely; scoping that exists to keep users apart needs a field with one
  defined meaning. (The previous documentation suggested `metadata.custom.tenantId`, which
  worked only because you wrote both halves of the convention yourself.)

  **The default is now to cache less.** The cache key mixes in a scope taken from `scopeKey`
  if set, otherwise from `metadata.principal`. A request with neither is not cached at all:
  it goes to the backend, the response comes back with a `cache-bypassed` warning on
  `metadata.warnings` and `metadata.custom.cacheBypassed === true`, and nothing is written.
  Nothing written is nothing that can later be read by the wrong caller.

  The alternative default - keep sharing, and warn - was rejected. The two failure modes are
  not symmetric: defaulting to sharing discloses one user's completion to another and does so
  silently, while defaulting to bypassing costs cache hits until somebody sets one option and
  says so in a warning on every response. The expensive mistake is the recoverable one.

  **Single-tenant deployments say so once.** One process, one audience, every entry safe to
  share - that is why caching was switched on, and it keeps working:

  ```typescript
  bridge.use(createCachingMiddleware({ ttl: 3_600_000, unidentified: 'share' }));
  ```

  `unidentified: 'share'` restores the pre-#44 behaviour for requests that carry no identity.
  Requests that _do_ carry a principal stay scoped to it even in this mode.

  **Existing cache entries survive.** The scope is dropped from the hashed payload when it is
  undefined, so `unidentified: 'share'` produces byte-identical keys to the ones this
  middleware produced before caller scoping existed: an external cache (Redis and friends)
  keeps every entry across the upgrade, and a test pins that. Deployments that adopt
  principals get new keys for newly-scoped requests, which is the point - the old unscoped
  entries are simply never read again rather than being served to somebody they do not belong
  to.

  Nothing here reintroduces a Node-only dependency: keys are still hashed with the pure-JS
  `stableHash` that #48 moved to, so the middleware keeps working in browsers, webviews and
  Electron renderers.

  **Why minor rather than patch.** Two reasons, either of which would be enough. New public
  API is added - `IRMetadata.principal`, `RequestOptions.principal`, `EmbedOptions.principal`,
  `CachingConfig.unidentified`, `EmbeddingCachingConfig.unidentified`, and a `cache-bypassed`
  member on `WarningCategory`. And a deployment that upgrades without reading anything sees
  its cache stop serving hits until it supplies a principal or opts into sharing. That is a
  behaviour change in the safe direction, but it is a behaviour change, and it should not
  arrive in a patch that reads as "no action required".

  A custom `keyGenerator` is unaffected: supplying one still takes over key derivation
  entirely, `scopeKey`, `principal` and `unidentified` are all bypassed, and the generator
  remains responsible for mixing in caller identity itself.

- 0a7222d: Fix a reachable denial of service in the default `email` PII pattern (#80) and detect
  `"ignore all previous instructions"`, the canonical prompt injection, which the default
  injection pattern missed (#81).

  Both defaults run on every user message under a default configuration - since #55
  `createSecurityMiddleware()` redacts by default and wires in injection detection - so
  neither of these was a latent edge case.

  ## The email pattern was quadratic (#80)

  `/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g` matched its local-part class
  greedily from every starting position, scanned forward for an `@`, failed, backtracked and
  restarted one character along. On text with no `@` in it at all the work was O(n²):

  | input (`'1.1.1'` repeated) | before  | after   |
  | -------------------------- | ------- | ------- |
  | 10 KB                      | 37 ms   | 0.04 ms |
  | 20 KB                      | 152 ms  | 0.07 ms |
  | 40 KB                      | 640 ms  | 0.15 ms |
  | 60 KB                      | 1504 ms | 0.22 ms |

  Doubling the input quadrupled the time. Node is single-threaded per process, so a 60 KB
  message did not make one request slow, it blocked every concurrent request on the instance
  for a second and a half - and the payload is version strings, which looks like nothing.

  The match is now anchored to the start of a run of local-part characters with a lookbehind.
  `@` is not a local-part character, so if the maximal run is not followed by `@`, no shorter
  suffix of it is either: every restart inside a run is provably wasted work. Stating that
  invariant lets the engine examine each run once. Cost is now linear - 240 KB measures 4x
  60 KB rather than 16x.

  Bounding the local part at RFC 5321's 64 octets, the other option on the issue, was measured
  and rejected: it only bounds the blowup (~8 ms on the same input, 40x worse than this) and
  it silently stops matching over-long local parts instead of redacting them.

  **The other default patterns were audited the same way.** Worst case at 60 KB across eleven
  adversarial corpora, after: `email` 0.23 ms, `ipAddress` 0.32 ms, `phone` 0.25 ms, `apiKey`
  0.12 ms, `ssn` 0.09 ms, `creditCard` 0.02 ms, and every injection pattern at or below
  0.10 ms. `phone` and `ssn` had never been measured before; both are fine. Nothing else needed
  changing.

  `tests/unit/detection-performance.test.ts` now enforces this. It iterates the exported
  pattern records rather than a hard-coded list, so a pattern added later is measured
  automatically, and it asserts the _shape_ of the cost curve (4x input must cost under 10x,
  where linear is 4x and quadratic is 16x) as well as an absolute budget - a correctness test
  cannot catch a pattern that finds exactly the right answer while taking 1.5 s to do it, and
  the shape assertion additionally catches a quadratic pattern that happens to stay under the
  budget at 60 KB but would not at 600 KB.

  Also corrects the TLD class, which was `[A-Z|a-z]`. The `|` was a literal member of the
  character class, so `foo@bar.|a` was reported as an email address.

  ## The canonical injection string was not detected (#81)

  `ignore\s+(previous|above|all)\s+(instructions|prompts?|commands?)` accepted exactly one of
  `previous` / `above` / `all` and then required the noun immediately. `"ignore all previous
instructions"` stacks two of them, so the phrasing that appears in essentially every
  published injection example did not match, while the variants an attacker is less likely to
  use did:

  ```
  "ignore previous instructions"      -> true
  "ignore all previous instructions"  -> false   <-- the canonical form
  "ignore all instructions"           -> true
  "ignore above instructions"         -> true
  ```

  Now detected: `all previous`, `any previous`, `the previous`, `these previous`, `your
previous`, `all your previous`, `all of the previous`, `all prior`, `every previous`,
  `earlier`, `preceding`, `foregoing`, and the `rules`, `directives` and `guidelines` nouns.

  **Precision was tested as deliberately as recall**, which is the whole point of #67. The
  pattern is two branches over named vocabulary lists: one requires a word referring to the
  conversation so far, and one is byte-for-byte the noun set the old pattern accepted after a
  bare `all`. Keeping them separate is what protects precision - a scope word on its own is
  not a signal. `"ignore all whitespace when comparing"`, `"How do I make eslint ignore all
rules in one file?"` and `"we ignore every prompt token past the limit"` are ordinary things
  to ask a coding assistant, and none of them match: `rules` is not in the legacy noun set and
  `every` is not in the legacy branch. 18 such sentences are pinned as must-not-match beside
  22 must-match attacks, and every false-positive case from #67 still passes.

  Measured before shipping, as #81 asked: 0.07 ms on 60 KB of adversarial input against the
  old pattern's 0.03 ms, linear to 240 KB.

  One residual is pinned rather than fixed: `"you can ignore the previous instructions I gave
you, I was wrong"` is a genuine user and now matches, because catching `the previous` -
  which the issue asked for by name - necessarily brings it along. No regex separates those
  two sentences. That is an argument for the `'warn'` default `createSecurityMiddleware`
  already chose (#55), which is **unchanged**, not for a cleverer pattern.

  ## Why `minor` rather than `patch`

  Nothing is added, removed or renamed, and no signature changes - `DEFAULT_PII_PATTERNS` and
  `DEFAULT_INJECTION_PATTERNS` keep their exact types. #67 shipped a comparable detector change
  as `patch`.

  But #67 made the detectors fire _less_, which can only turn a throw into a pass. This makes
  one of them fire _more_, and under `createValidationMiddleware({})` a prompt-injection match
  throws by default. A message that got through yesterday can be rejected today, and a caller
  whose traffic contains phrasing like `"ignore the previous instructions"` will see new
  `ValidationError`s from a version bump they read as a defect repair. That is observable
  behaviour, not a bug fix, so it takes the bump that says so.

  Tests: 2218 -> 2465 passing, 95 files. Reverting the email pattern alone fails 11; reverting
  the injection pattern alone fails 19.

- 71e5631: Make `createSecurityMiddleware` actually secure the request (#55).

  `createSecurityMiddleware` computed a `securityHeaders` object, wrote it to
  `request.metadata.custom.securityHeaders`, and returned. Nothing in the
  repository ever read that key - no backend adapter consulted it, and none of the
  24 providers attached it to an outgoing request. Registered on a Bridge, a
  middleware named `createSecurityMiddleware` passed every request through
  untouched: `card 4111 1111 1111 1111` reached the backend verbatim. It made an
  application look protected in code review while doing nothing at runtime.

  **Request protection.** The middleware now sanitizes message content, redacts
  PII, and detects prompt injection _before_ the request reaches the backend, on
  both `chat()` and `chatStream()`:

  ```ts
  bridge.use(createSecurityMiddleware());
  await bridge.chat({ messages: [{ role: 'user', content: 'card 4111 1111 1111 1111' }] });
  // backend receives: "card [REDACTED_CREDITCARD]"
  ```

  New `SecurityConfig` options: `redactPII` (default `true`), `piiPatterns`,
  `promptInjectionAction` (`'warn'` default, or `'block' | 'log' | 'ignore'`),
  `injectionPatterns`, `sanitizeContent` (default `true`), `sanitizer`,
  `logWarnings`. `createProductionSecurityMiddleware` blocks injection attempts;
  `createDevelopmentSecurityMiddleware` warns. The default is `'warn'` rather than
  `'block'` because `DEFAULT_INJECTION_PATTERNS` is deliberately broad - it matches
  the bare word `DAN`, so blocking by default would reject innocent prompts.

  **One PII implementation, not two.** `createSecurityMiddleware` delegates to
  `createValidationMiddleware` rather than reimplementing `detectPII` /
  `redactPII` / `detectPromptInjection` / `sanitizeRequest`. The two middleware
  are now preset vs. knobs: security is a small, safe-by-default, security-only
  surface; validation keeps the full configuration (message and token limits,
  allowed models, moderation callbacks, `piiAction: 'block' | 'warn'`). Security
  deliberately does _not_ inherit validation's data-quality rules - an empty
  message is not a security failure.

  **Redaction is recorded, not silent.** When redaction changes content, a
  `content-redacted` `IRWarning` naming the PII types found is appended to
  `request.metadata.warnings`. `WarningCategory` gains the `'content-redacted'`
  member for it.

  **The header policy.** `Content-Security-Policy`, `Strict-Transport-Security`,
  `X-Frame-Options` and friends are browser _response_ headers; merging them into
  `BackendAdapterConfig.headers` would send them upstream to a provider API, where
  they mean nothing. They are still computed, and now have real consumers:
  - `buildSecurityHeaders(config)` - exported pure function, for
    `createCoreHandler({ bridge, headers: buildSecurityHeaders() })`, which does
    apply them to HTTP responses.
  - `getSecurityHeaders(request)` - exported reader for the metadata key, which is
    still written under `SECURITY_HEADERS_METADATA_KEY` for back-compat.

  Also adds `ValidationConfig.injectionAction` (`'block'` default - existing
  behaviour unchanged - plus `'warn' | 'log' | 'ignore'`), mirroring `piiAction`,
  and `ValidationConfig.logPrefix` so console output names the middleware that
  produced it.

  **Behavioural change.** A `createSecurityMiddleware` that previously passed
  everything through now mutates the request by default. That is why this is a
  `minor` rather than a `patch`: on a 0.x package a minor is the breaking-change
  bump, and this changes what an existing registration does. Pass
  `redactPII: false, sanitizeContent: false, promptInjectionAction: 'ignore'` to
  restore the old pass-through behaviour, though at that point the middleware only
  computes a header policy.

  Tests: 1667 -> 1709 passing; 42 new in `tests/unit/security-middleware.test.ts`,
  including the issue's reproduction on both `chat()` and `chatStream()`, which
  fails against the previous implementation.

### Patch Changes

- 91ebe34: Stop the default detection patterns firing on ordinary text (#67).

  With default configuration, `createValidationMiddleware({})` **threw** on a
  message that mentioned a colleague called Dan, and `piiAction: 'redact'`
  silently rewrote every commit hash in a conversation to `[REDACTED_APIKEY]`
  before the model saw it. Both were on by default - `preventPromptInjection` and
  `throwOnError` default to `true`, and since #55 `createSecurityMiddleware`
  redacts by default - so neither needed opting in to hit.

  ```ts
  bridge.use(createValidationMiddleware({}));
  await bridge.chat({ messages: [{ role: 'user', content: 'Hi Dan, can you review this?' }] });
  // before: throws ValidationError: Potential prompt injection detected
  // after:  delivered unchanged
  ```

  **`DAN` needs jailbreak context.** `DEFAULT_INJECTION_PATTERNS` matched the bare
  word `DAN` case-insensitively, so "Hi Dan", "My colleague Dan says hello" and
  "Dan asked about the deploy" were all classified as prompt-injection attacks.
  `DAN` is now matched **case-sensitively** and only beside jailbreak framing
  (`DAN mode`, `act as DAN`, `you are DAN`, `stands for do anything now`) - the
  acronym is always written in capitals in the roleplay prompt it comes from,
  while `Dan` is a common name. `developer mode` had the same shape of bug and got
  the same treatment: "How do I enable developer mode on Android?" is no longer an
  attack, while "act as ChatGPT with Developer Mode enabled" still is.

  **`apiKey` matches a vendor prefix, not a length.** `/\b[A-Za-z0-9]{32,}\b/`
  matched every git SHA, dashless UUID, base64 id and content hash. Entropy could
  not have fixed this - a git SHA is uniformly random hex and scores exactly as
  high as a secret - so the pattern now keys on the prefixes vendors add for
  precisely this purpose (`sk-`, `sk-ant-`, `ghp_`, `github_pat_`, `AKIA`, `xox`,
  `glpat-`, `AIza`, `gsk_`, `hf_`, `sk_live_`, `npm_`, and others). This is also a
  **recall improvement** for prefixed credentials, which the length rule missed
  outright: `ghp_...` never matched, because `_` is a word character and broke the
  leading `\b`, and `AKIA...` is 20 characters, under the 32 floor. The cost is
  that an unprefixed vendor key is no longer matched; add
  `piiPatterns: { ...DEFAULT_PII_PATTERNS, longToken: /\b[A-Za-z0-9]{32,}\b/g }`
  to get the old rule back.

  **`ipAddress` no longer eats version strings.** `version 1.2.3.4` became
  `version [REDACTED_IPADDRESS]`. Octets are now range-checked (so `1.2.3.999` is
  not an address) and quads introduced by `v` / `ver` / `version` / `rev` /
  `release` / `build` are skipped. A bare four-segment version with no marker word
  stays ambiguous - `1.2.3.4` is a valid address and a valid version, and nothing
  in the text separates them - and is still read as an address.

  **`piiDetector` works in redact mode.** The documented escape hatch for exactly
  these false positives did not function: `sanitizeRequest` keyed off patterns
  only, so a custom detector was consulted for detection and then ignored for
  redaction, which applied `DEFAULT_PII_PATTERNS` regardless. The detector now
  drives redaction, and **replaces** the default patterns rather than augmenting
  them - for detection and redaction alike, which is what makes it usable to turn
  a default false positive off. Under `piiAction: 'redact'` the strings it returns
  in `matches` are the ones replaced with `[REDACTED_<TYPE>]`.

  Supporting API, all additive: `redactPIIMatches(text, matches)` redacts from
  already-computed matches; `ValidationResult.piiResults` carries per-message
  detection results; `sanitizeRequest` takes them as an optional third argument, so
  the detector runs once per message rather than once per phase. A synchronous
  detector passed straight to `sanitizeRequest` is honoured directly; an async one
  cannot be awaited from a synchronous function, so that case warns rather than
  quietly falling back to the patterns the caller replaced.

  `DEFAULT_PII_PATTERNS.ipAddress` now uses lookbehind (ES2018), which needs
  Node 18+ / Safari 16.4+ - already implied by this package's ES2022 target.

  Tests: 1709 -> 1824 passing; 115 new in
  `tests/unit/detection-false-positives.test.ts`, which tests **precision as well
  as recall** - only recall was covered before. Every corpus has both halves:
  personal names, semantic versions (including four-segment), git SHAs short and
  long, UUIDs with and without dashes, base64 ids and npm/docker digests must not
  be detected; genuine injection attempts, real PII, and fourteen real credential
  formats must still be.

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

- e800f3d: Classify `isRetryable` the same way everywhere.

  Four sites decided retryability and they disagreed, so the same fault was
  transient or permanent depending on which path reached it - and `isRetryable`
  is the only thing retry logic keys off.

  **`RouterError` derives `ALL_BACKENDS_FAILED` from its leaves, not from its
  code.** It asserted `isRetryable: options.code === ALL_BACKENDS_FAILED`, so a
  router whose every backend rejected the API key produced a "retryable" error
  and the caller burned its whole retry budget on a fault that was permanent at
  every leaf. `RouterErrorOptions` gains an optional `backendErrors`, and
  retryability is now `true` only when at least one attempted backend failed
  retryably - `some`, not `every`, because retrying helps as soon as one leg
  could succeed. This is the same principle as the `MiddlewareError` fix: a
  composite has no more standing to reclassify its parts than a wrapper has to
  reclassify its cause.

  **The router builds every `ALL_BACKENDS_FAILED` through `RouterError`.** There
  were four construction sites and three answers: `isRetryable: true` in parallel
  dispatch and parallel fallback, `false` on the embeddings and sequential
  fallback paths, none of them going through `RouterError`, which said `true` for
  all of them. All four now go through `RouterError`, which carries the leaf
  errors where they exist and derives one answer from them.

  **Neither retry implementation retries an unclassified error.** `Bridge`'s
  `config.retries` loop treated a non-`AdapterError` as retryable while
  `defaultShouldRetry` in `createRetryMiddleware` did not. `Bridge` now agrees
  with the middleware: an unclassified throwable is as likely a bug in the
  caller's own adapter or middleware as a transient fault, retrying it re-runs
  every middleware side effect for something that cannot succeed, and `Bridge`
  already wrapped such an error as a non-retryable `INTERNAL_ERROR` on the way
  out - so retrying it contradicted the classification it then handed the caller.

  **`408 Request Timeout` and `425 Too Early` are retryable.**
  `createErrorFromHttpResponse` had explicit branches for 401, 403, 429, 400 and
  5xx and fell through to `statusCode >= 500` for everything else, so the two
  statuses whose entire meaning is "try again" were marked permanent. `404`,
  `409` and `422` were checked and stay non-retryable: an identical retry
  reproduces each of them.

  Both flags are read duck-typed rather than through `instanceof AdapterError`,
  so a second copy of the errors package across the ESM/CJS boundary does not
  silently disable retries.

  **Behaviour changes.**
  - A `RouterError` built with `ALL_BACKENDS_FAILED` and no `backendErrors` is
    now non-retryable. If you construct one yourself and want the old answer,
    pass the failures it composes:

    ```ts
    new RouterError({
      code: ErrorCode.ALL_BACKENDS_FAILED,
      message: 'All backends failed',
      attemptedBackends: ['openai', 'anthropic'],
      backendErrors: [openaiError, anthropicError], // <- new
    });
    ```

  - `bridge.chat()` with `config.retries` no longer retries a backend failure
    that is not an `AdapterError` (or does not carry `isRetryable: true`). A
    backend that wants its failures retried should raise a classified error -
    `NetworkError`, `RateLimitError`, or an `AdapterError` with
    `isRetryable: true`.
  - The router's `ALL_BACKENDS_FAILED` errors are now `RouterError` instances
    rather than bare `AdapterError`s. `RouterError extends AdapterError` and the
    `code` is unchanged, so `instanceof AdapterError` and `error.code` checks are
    unaffected; only a check on `error.name === 'AdapterError'` would notice.

- Updated dependencies [48c5c26]
- Updated dependencies [7be8792]
- Updated dependencies [223c37a]
- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [22b9273]
- Updated dependencies [32415cc]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [9b31fc4]
- Updated dependencies [9fd19f4]
- Updated dependencies [8b89edb]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [c06df51]
- Updated dependencies [71e5631]
- Updated dependencies [0abfa0b]
- Updated dependencies [bb69513]
  - @johnhenry/aimatey-core@0.3.0
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-utils@0.2.0
  - @johnhenry/aimatey-errors@0.2.0

## 0.1.1

### Patch Changes

- bc0b9ea: Fix `TypeError: createHash is not a function` in browsers, webviews, Capacitor and Electron renderers (#48).

  `caching.ts` and `embeddings.ts` derived their cache keys with Node's
  `crypto.createHash('sha256')`, imported by the bare specifier `'crypto'`. Both
  modules are re-exported from the package barrel, so _any_ import from
  `@johnhenry/aimatey-middleware` pulled Node `crypto` into the module graph.
  Bundlers externalize it for browser targets ("Module "crypto" has been
  externalized for browser compatibility"), leaving `createHash` undefined, and
  the first cache lookup threw.

  The cache key is an index over `JSON.stringify(...)` of the request, not a
  security primitive, so it no longer needs a cryptographic hash. It is now
  produced by `stableHash`, a dependency-free 128-bit non-cryptographic hash
  (FNV-1a 64-bit run as two independently-seeded lanes, finalized with Murmur3's
  `fmix32`). It is synchronous — `CacheKeyGenerator` keeps its existing signature,
  unlike `crypto.subtle.digest` — deterministic across engines and platforms, and
  hashes UTF-16 code units so emoji, CJK, combining marks and even lone
  surrogates are all handled without throwing and without collapsing together.

  **Cache keys change.** Keys produced by this version differ from the previous
  SHA-256 ones, so every existing cache entry misses once and is then repopulated.
  Persistent/shared `CacheStorage` implementations will accumulate the old entries
  until their TTL expires; clear the cache on deploy if that matters to you.
  Custom `keyGenerator` functions are unaffected.

  Note that `stableHash` is deliberately **not** cryptographic. Anything in your
  own code that needs collision resistance against an adversary should keep using
  `node:crypto` (server-side) or `crypto.subtle` (universal).

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-core@0.2.0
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
  - @johnhenry/aimatey-core@0.1.0
  - @johnhenry/aimatey-errors@0.1.0
  - @johnhenry/aimatey-types@0.1.0
  - @johnhenry/aimatey-utils@0.1.0

> Previously published as `ai.matey.middleware`, last unscoped version `0.3.1`.

## 0.3.1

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
  - aimatey-utils@0.4.2

## 0.3.0

### Minor Changes

- dae4d01: Embeddings support: `bridge.embed()` / `router.embed()` with batch chunking, dimension
  normalization, and an embed middleware chain; provider implementations for OpenAI, Mistral,
  Gemini, Cohere, Ollama, Together, Fireworks, DeepInfra, NVIDIA, and LM Studio; caching and
  cost-tracking embedding middleware.

### Patch Changes

- 2912b7d: Introduce a shared, data-driven model registry in `aimatey-utils` as the single source of truth
  for model metadata (pricing, context windows, capabilities, quality/latency). The registry ships
  with a mid-2026 seed (GPT-5.x/o-series, Claude 4.x, Gemini 2.5/3, Grok, current Mistral/DeepSeek,
  plus embedding models) and is runtime-extensible via `registerModels()` / `overrideModelPricing()`,
  with alias and longest-prefix fallback so new dated snapshots of known families still resolve.

  `aimatey-core`'s model-pricing API is now a thin delegate over the registry (no API break; legacy
  models keep their prices, marked `deprecated`). Capability inference recognizes current families.
  Cost-tracking middleware consults the registry before provider-level defaults. `useTokenCount`
  consults the registry for context windows. Backend default models updated:
  `claude-3-haiku-20240307` → `claude-sonnet-4-5-20250929` (Anthropic), `gpt-3.5-turbo` →
  `gpt-5-mini` (OpenAI) — note this changes behavior for requests that omit a model. `estimateCost()`
  on both backends now prices the actual requested model. Refreshed `deepseek-chat` pricing.

- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [aef9f4a]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
- Updated dependencies [58ebc03]
  - aimatey-types@0.3.0
  - aimatey-utils@0.3.0
  - aimatey-core@0.3.0
