# @johnhenry/aimatey-utils

## 0.18.0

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

- 9dd07dc: **One embedding response never has vectors of two backends** (#651). `Router.embed()` splits a long input itself, by the limit of the backend that it asks. If a part fails, the next backend gets the whole input, and the response has the `model-substituted` warning. The parts that were finished before are then paid twice. With `fallbackStrategy: 'none'`, the error is thrown.
  - **The limits of the providers are kept behind a router.** Before, nothing was split there by default, so 5,000 texts went to OpenAI in one request, although it takes 2,048.
  - `maxBatchSize` can lower the limit of a backend behind a router, but no longer raise it. 0, negative and broken numbers are a `ValidationError`.
  - For the statistics, `latency` and the circuit breaker, all parts together are one request.
  - `bridge.embed()` throws an error if two parts come back from different backends or models, for example from a router of your own. If your adapter splits long inputs itself, set `capabilities.splitsEmbeddings`.

  **DashScope gets as many texts as it takes:** 20 in one request for `qwen3.7-text-embedding`, 10 for every other model. It was 100, which its reference does not allow. `DashScopeBackendAdapter.embed()` splits long inputs itself now. Also without a router, `maxBatchSize` can now only lower this limit.

  **An `onWarning` hook of the router that throws or rejects no longer fails the request.** Its error is ignored, as for the listeners of the bridge. This is for chat too.

  **The first error of a hook is shown with `console.warn`** (#657), once for each bridge and each router, so that you learn that it is broken. For the bridge, these are the event listeners and `onContractViolation`. An async listener of the bridge that rejects no longer ends the process.

  **`trackCost` of the router has the parts of a long input that a backend answered before it failed** (#656). They are an estimate, as all costs there. For a backend that splits long inputs itself, such as DashScope, only whole inputs are counted.

  **Wrong or unreachable `dimensions` are no longer hidden** (#652). `bridge.embed()` throws a `ValidationError` for 0, negative and broken numbers. If the vectors of the backend are shorter than you asked for, they stay as they are, as before, but `dimensions` in the response is now their real length, with a warning. `dimensionStrategy: 'pad'` still fills them with zeros.

- f4bb7dd: **`bridge.embed()` uses the `retries` of the bridge for long inputs** (#655). If a part after the first gets a 429, or a 503 with `retry-after`, it is tried again at the same backend. Before, a router gave the whole input to the next backend at once, and the finished parts were paid twice.
  - The wait is the same as for `chat()`, or longer if `retry-after` says so. All waits together are 60 seconds at most for each backend: if the provider asks for more, the error counts at once. An abort ends the wait.
  - `retries` is 0 by default, so nothing changes if you did not set it. If you did, `embed()` can now take longer before it fails.
  - The first part is not tried again: nothing is lost if the next backend gets the input.
  - `Router.embed()` and `DashScopeBackendAdapter.embed()` take it as `parameters.retries`.

- 6684c8d: **Long inputs for OpenAI are split by tokens too** (#654). OpenAI takes at most 300,000 tokens in one embedding request. Before, only the number of texts was kept, so 2,048 texts with 150 tokens each were refused.
  - The tokens are estimated: one for two bytes of UTF-8, 0.7 for each byte of Chinese, and about one for each byte of digits, emoji, Greek and Cyrillic capitals, phonetic letters and scripts such as Armenian, Georgian, Hebrew, Amharic, Burmese and Telugu. That leaves a margin for normal text in most languages and for code, so English texts can go out in more requests than needed.
  - Old Chinese texts with rare characters, Base64, chemical formulas, and single characters with spaces between them have more tokens than estimated. Set a lower `maxBatchSize` for them.
  - An adapter of your own can set `capabilities.maxEmbeddingTokens`. The adapters for other providers do not have it, and neither has the OpenAI adapter with your own `baseURL`.

### Patch Changes

- 9616f7c: **Breaking: the adapters of three services that no longer exist are removed** (#640, #325).

  | Removed                      | Subpath           | The service ended | Use instead                                                                  |
  | ---------------------------- | ----------------- | ----------------- | ---------------------------------------------------------------------------- |
  | `AnyscaleBackendAdapter`     | `./anyscale`      | 2024-08-01        | `OpenAIBackendAdapter` with the `baseURL` of your own deployment at Anyscale |
  | `GitHubModelsBackendAdapter` | `./github-models` | 2026-07-30        | the adapter of the model's own provider, or `OpenRouterBackendAdapter`       |
  | `InceptionBackendAdapter`    | `./inception`     | 2026-12-28        | the adapter of another provider                                              |

  All three were deprecated and warned on their first request. Their types (such as `GitHubModelsRequest`) went with them. The model registry of `@johnhenry/aimatey-utils` no longer has `mercury-decide`. The model catalog (`@johnhenry/aimatey-models`) keeps its entries for the three providers as a record: the models of Inception are `retired` there.

- 694c2d3: Models that their providers shut down are now `retired` in the catalog, each with the replacement its provider names (#265):
  - OpenAI: `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5-pro`, `o3`, `o3-pro` and `o3-mini`.
  - Google: `gemini-4-argon`, `gemini-2.5-pro` and `gemini-2.5-flash`. Google sends their requests to the replacement, so they now have its price.
  - xAI: `grok-build-0.1`, without a replacement.

  The prices of OpenAI, Gemini, xAI, DeepSeek and Mistral were read again on 2027-01-01. None of the current models changed. OpenAI's models with a higher price above 272K input tokens now say so in `pricingNote`.

- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [642857c]
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-errors@0.8.1

## 0.17.0

### Minor Changes

- c482e81: **`embed()` no longer sends OpenAI's `text-embedding-3-small` to other providers** (#643). What an adapter's own `embed()` sends for a request that names its model does not change, except that NVIDIA's gets the `inputType`. Without a model:
  - `NVIDIABackendAdapter` uses `nvidia/nemotron-3.5-embed-1b`. NVIDIA lists it on its hosted API, but not as a free endpoint. The adapter also understands `inputType` now: `'query'` is sent as NVIDIA's `input_type: 'query'`, every other one as `'passage'`, and `truncate` as `END` or `NONE`. If the request does not say what the text is for, the default model gets `'passage'`, and the response has a warning in `metadata.warnings`.
  - `LMStudioBackendAdapter` throws a `ValidationError`, because the models are those that you loaded. If a request without a model worked for you, name it now.
  - `OmniRouteBackendAdapter` does not change: OmniRoute knows `text-embedding-3-small`, and sends it to OpenAI if you connected it.
  - `DeepSeekBackendAdapter`, `GroqBackendAdapter`, `InceptionBackendAdapter`, `MoonshotBackendAdapter` and `SambaNovaBackendAdapter` throw an `AdapterError` with the code `UNSUPPORTED_FEATURE`. These providers have no embeddings (SambaNova: only SambaStack has them). If a server of your own at `baseURL` has some, `adapter.embed()` works when you name the model. `bridge.embed()` and the router refuse these adapters, as before.

  **A router no longer goes on to the next backend if an embedding request lacks the model that a backend needs.** This concerns LM Studio and Together. With LM Studio first and OpenAI second, a request without a model now fails with the `ValidationError` of LM Studio, and nothing is sent to OpenAI. So texts meant for a local model do not reach a cloud because of a missing setting. If the local backend is down or its circuit is open, the router still uses the next one. To keep texts local, do not add a cloud backend. With Together first, such a request was answered by the next backend until now: name a model that your backends have, or put a backend with a default first. This error does not count for the circuit breaker. All other errors lead to the next backend as before.

  `POST /v1/embeddings` of the HTTP server passes `input_type` on: `"query"` as `inputType: 'query'`, `"passage"` as `'document'`. Before, it was dropped.

  Except for OmniRoute, `estimateEmbedCost()` returns `null` in these cases. Before, it was OpenAI's price. If you extend `OpenAIBackendAdapter` for another provider, override `defaultEmbedModel`, or set `capabilities.embeddings: false`.

### Patch Changes

- b2a8b87: The prices of Gemini 3.8, 3.7 and 3.6 Flash that Google announced for 2027-01-01 are now the only ones in the data: 1.50 / 7.50 USD per 1M tokens, 0.15 for cached input. Since `@johnhenry/aimatey-models` 0.5.0 and `@johnhenry/aimatey-utils` 0.9.0, the packages switch to them on that day by themselves (#265); older versions keep the old price. The difference is `catalog.json`: its `pricing` has the new price, without a `priceChange`.
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-types@0.18.1

## 0.16.0

### Minor Changes

- 1d15a3c: 504 for a provider that takes too long, also in `ai-matey proxy` and for a 504 of the provider itself (#621).
  - `ai-matey proxy` answers `PROVIDER_TIMEOUT` with 504 on the chat and decision routes. Before, it was 502. On decision routes with an error type, it is `upstream_timeout`.
  - When the provider itself answers with 504, the HTTP handlers, `createChatHandler()` with `stream: false` and the decision routes of the proxy pass that on. Before, it was 503, 500 or 502.
  - The same goes for an error of an SDK that is not from this library and has the status in `status` or `statusCode`. For a stream, `errorToStreamChunk()` puts any such status from 400 to 599 into `details.statusCode`, so the proxy also passes on, for example, a 429 there.
  - New function `isProviderTimeout(error)` in `@johnhenry/aimatey-errors`.

  **To update**, install the new versions by name, for example `npm install @johnhenry/aimatey-http@latest @johnhenry/aimatey-core@latest @johnhenry/aimatey-backend@latest @johnhenry/aimatey-frontend@latest`. `npm update` keeps the old ones, and updating only a server package leaves two versions of `aimatey-core`. See "Updating" in the readme.

### Patch Changes

- 61353bf: A few cases where a stream that fails at its start got another answer than a request without a stream:
  - `errorToStreamChunk()` puts the `retry-after` header of an SDK's error into `details.retryAfter`, so `ai-matey proxy` sends `Retry-After` for a stream too.
  - A `status` that is text, such as `"401"`, counts like the number.
  - `isProviderTimeout()` also looks at the error's own status when an `INTERNAL_ERROR` has a cause.

  The readmes of the server packages say that the other aimatey packages of an application must be updated in the same command.

- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-errors@0.8.0

## 0.15.0

### Minor Changes

- b182427: Tools that Anthropic runs work for an Anthropic client with the Anthropic backend (#554): web search, web fetch, code execution and tool search, in any dated version and with all their settings.
  - The client gets the calls and results as the API sends them, in streams too, and they go back unchanged with the next request. The same goes for `container`, `stop_reason: "pause_turn"`, `usage.server_tool_use` and the `caller` of a call.
  - `defer_loading` and `allowed_callers` of a tool are sent. With other backends there is a warning for them.
  - Clients of other formats get only the text of the answer.
  - As with other fields of Anthropic, all this is sent only to Anthropic's own address, or with `clientFields: true`. Other backends leave the tools out with a warning, and get earlier calls and results as text, now without what only Anthropic can read.

  **Servers now check which fields for Anthropic a client may set.** Earlier versions passed on fields and blocks for Anthropic in a client's request as they were. Update if others can reach your server. These tools run on the key of the server and can cost extra, and the files of a `container` belong to the whole workspace. So the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy` do not send these tools, `container` or `container_upload`, and turn earlier calls and results into text, with a warning. Of the fields for Anthropic in `parameters.custom.anthropic`, a server sends those that it knows. To allow all of it for your clients, set `providerTools: true` (any other value counts as off), or start the proxy with `--provider-tools`. If you call a `Bridge` yourself, they are sent; for requests from others, use `bridge.chat(request, { providerTools: false })`.

  In a stream of the Anthropic backend, the input tokens are now those at the end of the answer. Anthropic counts the results of its tools only there, so the usage was too low.

  **Types:** `AnthropicContentBlock` has the blocks of these tools too, and `stop_reason` can be `pause_turn`. Code that lists all cases may have to add them.

  In `mapContentText()`, which middleware uses to redact text, the rewriting of text covers all fields of these blocks. When a place has to change that the API needs as it is, such as an id, only the changed text of the block is sent.

- 2818071: A model can have a second price for typed decisions, and `gpt-6-luna` has both (#194).
  - `ModelRegistryEntry` has the optional field `decisionPricing`. `estimateDecisionCost()` and `createDecisionCostTrackingMiddleware()` use it; without it, `pricing` is for both. `getDecisionPricingInfo(id)` reads it.
  - `gpt-6-luna` had no price. Chat costs $0.10 for input, $0.50 for output and $0.01 for cached input per 1M tokens; decisions cost the same without a charge for output.
  - A decision that a chat model emulated is booked at the chat price.

- a090c4b: **Breaking for servers:** the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy` no longer send your own fields in `parameters.custom`, or files by `file_id`, when they come from a client. If your clients need them, set `providerTools: true` or start the proxy with `--provider-tools`. This lets clients use everything below but `metadata.principal`, so for a few fields it is better to add them in a middleware.

  Servers send only fields that are up to the client, for every provider. `providerTools: false`, the default of the HTTP and WebSocket handlers, `createChatHandler()`, `createChatAction()` and `ai-matey proxy`, now covers more than the tools of Anthropic. These are left out with a warning:
  - `inference_geo` and `service_tier` of Anthropic, and documents and images by `file_id`
  - `service_tier`, `store: true`, `metadata`, `prompt_cache_retention` and every field of OpenAI that the library does not know, such as `web_search_options`
  - everything else in `parameters.custom` that the library does not know to be harmless, such as `provider` and `route` of OpenRouter and `n` of AI21
  - `backend` and `capabilityRequirements` in `metadata.custom`, by which a client could pick the backend of a router
  - on the decision routes of `ai-matey proxy`: `provider`, `trace`, `session_id` and `keep_alive`

  **Breaking for a cache behind a handler:** the HTTP and WebSocket handlers also leave out `metadata.principal`, which says who the caller is, with every setting. If your code writes it into the body in front of the handler, these requests are no longer cached. Give the caching middleware a `scopeKey`, for example from an `AsyncLocalStorage`, or call `bridge.chat(request, { principal })` yourself. In `toRequest` of `createChatHandler()` you can still set it. Never return the client's `metadata` there as it is, as with `toRequest: (body) => body`: a client could then name itself as another caller.

  **Update `@johnhenry/aimatey-core` too.** With a `Bridge` of an older version, the handlers throw an error that says so.

  If you pick the backend in `toRequest`, use a middleware, or `bridge.chat(request, { backend })`.

  If your clients send fields for a backend or middleware of your own in `parameters.custom`, these are left out too. Read them in `toRequest` or in the server and add them with a middleware, which runs after this, or set `providerTools: true` to send everything. The same goes for these fields if you want to set them for all requests. A `Bridge` that you call yourself is not affected, unless you pass `providerTools: false`.

- d62956d: A new version of a known model no longer takes the price of the old one (#400).
  - `getModelEntry()` takes an unknown id for a known model only when it is a snapshot of it: the known id with a date, `-latest` or `-preview` after it. Before, every longer id matched, so a new `claude-opus-5-9` would have had the price of `claude-opus-5`. Now it has no entry, price, context window or capabilities until you add it with `registerModels()`. The same goes for ids such as `gemini-2.0-flash-001`.
  - `createCostTrackingMiddleware()` still uses its rate for the provider when a model has no price.
  - The catalog has GPT-6.3 Astra, GPT-6.2 Astra and Sol, GPT-6.1 Terra, Gemini Helium, Gemini 4 Neon and Hydrogen, Mistral 5 Flash and Nano, Kimi K3.1 Pro (also high speed) and Kimi K3.2 Flash.
  - `recommendedModel()` follows the pages of the providers. OpenAI: `default` is `gpt-6.2-sol`, `best` is `gpt-6.3-astra`. Gemini: `default` is `gemini-helium`. Moonshot: `default` and `best` are `kimi-k3.1-pro`, `fast` is `kimi-k3.2-flash`. The models they replace are `legacy`, and Kimi K2.6 and K2.7 Code are `deprecated`. The default models of the backends do not change.

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.14.1

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0

## 0.14.0

### Minor Changes

- 6e3b6f8: An Anthropic client gets the citations of an answer from the Anthropic backend (#575), plain and in a stream, where each text is a block of its own then, as the API has it. When the client sends the answer back with the next request, they go along. Before, the answer came without them.

  In the IR they are in `providerMetadata.anthropic.citations` of a text block, and a stream has them in `metadata` chunks. The content of an answer with one text is a list and not a string if that text has citations. Other clients and providers get the text as before. `mapContentText()` of `aimatey-utils`, which the redaction of the validation middleware uses, changes the quotes in citations too. With `transformText` of the `Bridge`, an answer has no citations, as they quote the text from before.

## 0.13.0

### Minor Changes

- f92cd00: Tools that Anthropic defines and the client runs go from an Anthropic client to the Anthropic backend (#554): bash, the text editor, memory, and computer and browser use, in any dated version and with all their settings. Calls and results keep their `toolset_name`, in streams too. As with other fields of Anthropic, they are sent only to Anthropic's own address, or with `clientFields: true`; other backends leave them out with a warning. Tools that Anthropic runs, such as web search, are still left out.

  The Anthropic backend also takes the usage of a stream that has it only at its end, as some compatible servers do.

- b784e7e: Fields of OpenAI and Anthropic clients that aimatey has no place for are no longer dropped in silence (#532).
  - Each such field that does not reach the provider has a warning in `metadata.warnings` of the answer, for example for `n` and `logprobs`.
  - From an OpenAI client to the OpenAI backend: `metadata`, `parallel_tool_calls`, `prompt_cache_key`, `prompt_cache_retention`, `reasoning_effort`, `safety_identifier`, `service_tier`, `store`, `verbosity`, `strict` of a tool, and `detail` of an image.
  - From an Anthropic client to the Anthropic backend: `disable_parallel_tool_use`, `inference_geo`, `output_config`, `service_tier`, `metadata.user_id`, and `strict` of a tool. The schema in `output_config.format` goes to every provider.
  - Both backends send them only to the provider's own address. With another `baseURL`, set the new option `clientFields: true` for a proxy to that provider.
  - Each backend has a warning for `topK`, `seed`, `frequencyPenalty`, `presencePenalty`, `user` and `custom.thinking` when it does not send them. There is none for a lost `cache_control`, which has no effect on the answer.
  - Tools that Anthropic defines, such as web search, are left out with a warning. Before, they were sent without their type, which is an error.
  - The caching middleware tells requests apart by those of these fields that change the answer, and by the schema for the answer.

- 3e151fc: `runTools()`, and `Chat` with `autoExecuteTools`, name the toolset of a call in its result, as Anthropic asks for with its computer and browser tools (#564). For a loop of your own, `createToolResultMessage(results, extractToolCalls(response))` does the same.

## 0.12.1

### Patch Changes

- 87117e4: Two more failures of a stream give `stream:error` and count as failed requests (#542). Both counted as a success, with `stream:complete`:
  - A backend, or a middleware for streams, that throws after the first text, with the OpenAI, Anthropic, Mistral and Ollama frontends.
  - A deadline that passes, `signal: AbortSignal.timeout(ms)`. The client now gets the error of the stream too, where the stream just ended before. A request that the caller cancels is still no failure.

  A `baseURL` that is no URL is `retryable: false` in the error of a stream.

- Updated dependencies [016b544]
  - @johnhenry/aimatey-types@0.16.1

## 0.12.0

### Minor Changes

- 1d0e4e1: `OpenAIBackendAdapter` sends audio of the type `audio/mpeg` as `mp3`, and `audio/x-wav` or `audio/wave` as `wav` (#529). It sent `mpeg` and `x-wav`, which the API refuses. The API takes no other formats, so for those the model gets a note, and the client a warning. Another server behind `baseURL` still gets them, as some take more: `audio/ogg` as `ogg`, `audio/x-flac` as `flac`, `audio/mp4` as `m4a`.

  `GeminiBackendAdapter` sends each name of WAV as `audio/wav`. `OpenAIFrontendAdapter` uses the same names in answers.

  New in `aimatey-utils`: `audioFormat(mediaType)`, which returns `'mp3'`, `'wav'` or `undefined`.

- 28d1ba4: The numbers of the prompt cache reach clients in the other formats, in answers and at the end of streams (#524): OpenAI's `usage.prompt_tokens_details` has `cached_tokens` and `cache_write_tokens`, Mistral's has `cached_tokens`, and Gemini's `usageMetadata` has `cachedContentTokenCount`. They are there only when the backend gave such numbers, as the Anthropic one does.

  `totalUsage` of `createChat()` and of `runTools()` adds them up in `details`. The new `addUsage()` and `cachedTokens()` in aimatey-utils do this. `chat.totalUsage` is now a new object after each request; one that you kept no longer changes.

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

- Updated dependencies [3befd06]
  - @johnhenry/aimatey-errors@0.5.9

## 0.11.0

### Minor Changes

- 00f4964: Prompt caching of the Anthropic API works through this package (#497). `cache_control` on messages, `system`, tools and the whole request reaches the API, and `system` can be a list of texts. Before, the marks were dropped without a warning.

  **`usage.promptTokens` goes up for requests that use the cache.** It is all input now, also what Claude read from the cache or wrote to it. Before, it was only the `input_tokens` of the API, which leave out both. `usage.details` has `cache_read_input_tokens` and `cache_creation_input_tokens`. `AnthropicFrontendAdapter` gives a client the numbers as the API counts them.

  `createCostTrackingMiddleware()` reads these details: input from the cache has its own price (`cachedInputCostPer1M`, or that of the model registry), and so has input written to it (`cacheWriteCostPer1M`, by default 1.25 times the price of input, or 2 times for a lifetime of an hour).

  The backend adds a `parameter-unsupported` warning when it has to leave out a mark, or to move it.

- a7cf2f8: A `data:` URL of a client, as OpenAI clients use for images, becomes a `base64` source in the IR. As a URL, it reached Gemini and Bedrock only as a note, and Anthropic as an address, which its API does not take. The function for it is `urlToSource()` in `@johnhenry/aimatey-utils`.

### Patch Changes

- 91e49ed: `stringifyWithoutFiles()` recognizes a `data:` URL with up to 2000 characters before the data. With more than 200, its base64 went into the prompt. In `urlToSource()`, a fragment after a `data:` URL is no part of the data.
- Updated dependencies [00f4964]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.10.0

### Minor Changes

- 607e327: Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

  In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

  `@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

  Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

  `Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.

- 5ef173c: `Bridge` accepts messages with documents, audio and video (#501). Its check of a request knew only text, images, tool calls and results, and refused the other content types of the IR with "Invalid content block type".

  A backend whose provider does not take such content writes a note such as `[Document: a.pdf (application/pdf)]` in its place, and adds a `content-type-unsupported` warning to `metadata.warnings` of the response, or of the `start` chunk of a stream. Before, most backends wrote the whole block as JSON into the prompt, with the base64 of the file, and Replicate left it out silently. This also goes for images with Ollama, which got them as JSON, and with Mistral, AI21, Hugging Face and Replicate, which left them out. Bedrock takes no image by URL, and got one without data; it gets the note too.

  `@johnhenry/aimatey-utils` has the helpers `contentToNote()`, `isMediaContent()` and `stringifyWithoutFiles()`.

- b5a066b: `transformChunk` of `createChatHandler()` for Next.js gets the text of the answer with every frontend, before the frontend converts it (#457).
  - **OpenAI, Anthropic and Ollama frontends:** it was never called, without an error. If your route sets it, it starts to work now.
  - **Gemini, Generic and Chrome AI frontends:** (corrected; this text said that it works with them) every request to `createChatHandler()` fails with them in this version (#530).
  - **Mistral frontend:** it got the whole event (`data: {...}` and a blank line) and had to return one. Now it gets only the text. A function that takes the event apart has to be changed: `(event) => event.replace(...)` on the text still works, one that parses the JSON does not.
  - **Your own frontend that yields the text as a string or in `content`:** it still gets the text. If your frontend adds something to the text, the function no longer sees that part.
  - **`stream: false` in the body:** the answer went out unchanged. Now the function gets its whole text.

  A simple `text.replace(...)` is no safe filter for a stream: a word that comes in two chunks passes. Tool calls and their arguments are not changed, and middleware that caches or logs gets the text from before the change. The function must return a string; anything else, also a promise, now fails the request.

  For every other use there is the option `transformText` of `chat()`, `chatStream()`, `executeIR()` and `executeIRStream()` of a bridge, which this uses, and `transformStreamText()` and `transformResponseText()` in `aimatey-utils`. With the option, the answer has no `raw`, which has the old text in it.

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

- 203aa1b: `historyLimit` of `createChat()`, and `trimHistory()`, which the history middleware uses, only cut before a message of the user that is not the result of a tool (#510). They counted messages only, so a history could start with an answer, or with a result whose call was gone, which providers refuse.

  A history can now have a few messages less than the limit. The last turn stays whole, with all its tool calls, even when it is longer than the limit.

  The history middleware also keeps results with the role `tool`; their calls stayed in the history without them.

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.9.2

### Patch Changes

- 179b4e1: `useChat`, `useCompletion` and `useObject` no longer lose text of a streamed answer (#456).
  - **Events that the network cuts.** An event that arrived in two pieces was dropped, without an error. Now each event is read whole, wherever the body is cut.
  - **Errors.** An event that says that the answer failed was skipped, and so was the start of an event at the end of a broken body, so a part of an answer looked like all of it. What your app sees differently: `onError` is called and `error` is set where `onFinish` got a short answer before. The text up to there stays, unless `useChat` has `keepLastMessageOnError: false`. An event of your own server that has both text and a non-empty `error` now counts as an error.
  - **All frontends.** The hooks understood only the events of the OpenAI and Mistral frontends. With the Anthropic, Gemini, Ollama, Chrome AI and Generic frontends the answer stayed empty. Now they read these too, also as one JSON object per line, which our HTTP handlers send for `/api/chat`. In a stream of your own server (`{ content }`, `{ text }`, ...) they are not read.
  - A message with the role `user`, the question sent back, is not shown.
  - Events after `data: [DONE]` are not read any more.

  `parseSSEStream()` of `aimatey-react-stream` accepts the line break `\r\n`. The events of the Gemini frontend, which have it, came out as one event at the end. A `\r` alone is not a line break, for the hooks neither.

- Updated dependencies [ac141ae]
  - @johnhenry/aimatey-types@0.14.1

## 0.9.1

### Patch Changes

- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-errors@0.5.6

## 0.9.0

### Minor Changes

- 1512ac0: Security: web pages of other origins can no longer use a server without being allowed to. Before, any website that a user visited could send requests to a server that the user's browser can reach, also on localhost, and with most handlers read the answers.

  **You have to change something** if a web page of another origin, port or subdomain uses your server: list its origin. The 403 answer and the server's log say what to set.
  - `@johnhenry/aimatey-http`, `@johnhenry/aimatey-http-core`: CORS is off by default. A request from a page of another origin gets a 403 before the backend runs, whatever its content type. Set `cors: { origin: ['https://app.example.com'] }`. A CORS middleware of your own before the handler also works, and decides: with `app.use(cors())`, which allows every website, your server stays open, so give it a list of origins. `cors: false` now turns CORS off, also in `createSimpleListener()`, `createLoggingListener()` and `createSecureListener()`; the first two have a new parameter for the `cors` option.
  - `cors: true` and `'*'` still allow every website, now without `Access-Control-Allow-Credentials`. `origin: ['*']` means the same. Before, it sent back the origin of the request, with credentials.
  - `createWebSocketHandler()` and `attachWebSocketServer()` close connections of pages of other origins, when they get the upgrade request (`ws` passes it). New options `allowedOrigins` and `allowedHosts`, and `isWebSocketRequestAllowed()` for a check before the upgrade, which Deno and Bun need.
  - `ai-matey proxy`: no CORS headers by default, and a 403 for pages. New options `--cors-origin` and `--allowed-host`. The proxy answers only to `localhost`, IP addresses, the value of `--host` and the names of `--allowed-host`.
  - `createChatHandler()` of `@johnhenry/aimatey-react-nextjs`: a 403 for pages of other origins. New options `allowedOrigins` and `allowedHosts`. CORS headers in `next.config.js` do not allow an origin.
  - New option `allowedHosts` for the HTTP handlers: for a server on localhost, `allowedHosts: []` refuses requests under any other name, so that a website cannot reach it with DNS rebinding. Off by default.
  - WebSocket: a client could end the server process with an invalid message. Each message is now checked, and an invalid one gets an answer of the type `error`.
  - WebSocket: `maxConcurrentStreams` did not count streams with the same `id`, and most of them went on after the connection was closed. An `id` that is in use is now refused, and a closed connection stops all its streams.
  - An error in your `onError` is logged, and no longer ends the process of a WebSocket server. The handlers for Node, Hono, Deno and Next.js then send the built-in answer with a general text, or end the response when `onError` has sent the headers. With Express, Fastify and Koa the error goes to the error handling of the framework, as before. `CoreHTTPHandler` has the new option `answerFailedOnError` for this, off by default.
  - Next.js: `onError` can be async.
  - The log of a body that is not JSON no longer has control characters of the client in it.
  - An origin in the `cors` option can have a slash at the end. A regular expression throws an error when the handler is created. A function has to return `true`; the promise of an async function is a no, and so is an error in it, which is logged once.
  - `allowedHosts` and `--allowed-host` have to be names without scheme, port or path; other values throw an error when the server is created.
  - `ai-matey proxy`: a stream that fails in the middle ends with an `error` event and no longer ends the process.
  - Fastify streams have the headers that were set on the reply, such as those of CORS.
  - `normalizeCORSOptions(undefined)` returns `null`, not options for every origin.
  - New in `@johnhenry/aimatey-utils`: `checkRequestOrigin()`, `createRequestGuard()`, `isAllowedHost()`, `isAllowedOrigin()`, `normalizeOrigins()`, `normalizeHosts()`, `escapeControlCharacters()`, `allowsEveryOrigin()` and `originNotAllowedMessage()`.

  Requests that do not come from a web page (SDKs, curl, other servers) and requests of the server's own pages work as before, except those that reach `ai-matey proxy` under another name (`host.docker.internal`, `my-mac.local`, a tunnel): start it with `--allowed-host`. Keep the `Host` header in a reverse proxy, or list the public origin; Chromium's WebSockets need this also on https.

- 62710fd: Model prices, read from the pricing pages of OpenAI, Anthropic, Google, Mistral, DeepSeek, xAI and Moonshot on 2026-12-25:
  - New in the registry: the current Claude, GPT-6, Gemini 4, Grok, Mistral, DeepSeek and Kimi models. Some of them took the price of an older model with a similar id, such as `claude-opus-5-6` (5 / 25 instead of 4 / 20) and `grok-4.7` (3 / 15 instead of 2 / 6).
  - `gpt-5.6-sol` is 5 / 30 on OpenAI's page (4 / 20 before).
  - `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are billed at the price of `deepseek-flash`, 0.30 / 1.20.
  - Cache rates for `gemini-3.5-flash-lite`, `gemini-3.1-pro-preview` and `gemini-2.5-flash-lite`.
  - `mistral-large-latest` is Mistral Large 4.
  - A model of another size or purpose without an entry, such as a `-pro`, `-tts` or `-image` model, has no price. Before, it took the price of the model without that suffix.
  - The catalog has prices for the Kimi models and `gpt-5.3-codex`.

### Patch Changes

- a47740e: Gemini 3.6, 3.7 and 3.8 Flash cost 1.50 / 7.50 per 1M input / output tokens, cached input 0.15, from 2027-01-01 (0.75 / 3.75 / 0.075 before). The registry and the catalog return the price of the current day (UTC), so this needs no further release.
  - New field `priceChange` of a catalog model: the announced price and its first day. `getModel()` and the other functions already return the right `pricing`. If you read `catalog.json` yourself, compare the date.

- Updated dependencies [91e1952]
  - @johnhenry/aimatey-types@0.13.1

## 0.8.1

### Patch Changes

- 2d5e955: The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

  New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.

## 0.8.0

### Minor Changes

- 08aab3d: **Behaviour change:** a tool call whose arguments are not a JSON object is no longer delivered with the input `{}`, so a tool never runs with input that the model did not send (#361).
  - A stream with such a call ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`, also when the provider ends the stream normally. Before, it ended in `done`. `execute()` throws a retryable `ProviderError`.
  - If the token limit or a content filter cut the answer, it stays `done` (or a response) with its finish reason, and the call that was cut is left out of the message.
  - A tool without arguments is not affected: no arguments, blank text, `null` and `{}` are still the input `{}`.
  - Arguments that are an object instead of text are accepted, for every adapter: Mistral documents both, and some servers send `{}` for a tool without arguments. Ollama also takes text.
  - Several tool calls in a stream without an `index` are now all delivered by the OpenAI adapter and those built on it. Before, all but one were lost.
  - `accumulatorToMessage` and the Ollama and Gemini frontends leave such a call out.
  - New in `aimatey-utils`: `parseToolArguments`; in `aimatey-backend`: `toolArgumentsText`. `safeParseJSON` in `aimatey-backend` is unchanged.

  The `tool_use` chunks still have the raw text of the arguments, for callers that repair it.

### Patch Changes

- e28da2b: `streamWithTimeout` stops the stream that it reads from at the timeout and when the consumer stops early (#357). Before, the source and its connection to the provider stayed open. A source that waits for a silent provider can only stop when something arrives, so abort its request in `onTimeout` to close the connection at once; the documentation shows how. An error of the source with the message "Stream timeout" is no longer taken for a timeout, and an error of the source no longer leaves a timer behind.
- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.7.2

### Patch Changes

- 03d3f62: `clef-flash` costs 0.038 USD per 1M input tokens (was 0.09) and has a 24,576-token context window (was 65,536), as on Cloudflare's pricing and model pages on 2026-12-24 (#194).
- 1f92b79: Two changes to what a model lookup returns (#194):
  - `gpt-4o` is priced as OpenAI bills it today, 2.50 / 10.00 per 1M tokens with cached input at 1.25, instead of the 5.00 / 15.00 launch price. Reported costs for `gpt-4o` go down.
  - The prefix fallback no longer matches an unknown `-mini`, `-nano` or `-lite` model to its larger sibling. `getModelEntry`, `getModelPricingInfo` and the lookups built on them return `null` for such a model instead of the sibling's data. The cost-tracking middleware then uses its provider-level fallback rate. Dated snapshots still match, and `registerModels` adds a missing model.

- 670a752: The model registry has entries for `o3-mini` (1.10 / 4.40 per 1M, cached input 0.55) and `claude-opus-4-6` (5.00 / 25.00, cached input 0.50; alias `claude-opus-4.6`). Neither had an entry or a shorter id to fall back to, so `getModelPricingInfo`, `getModelPricing` and cost tracking returned nothing for them. Prices are those of the `aimatey-models` catalog (#194).
- 06a993d: The model registry has entries for `gpt-4.1-nano`, `gpt-5.4-mini` and `gpt-5.4-nano`. Without one, each fell through the prefix match to its larger sibling: `gpt-4.1-nano` was priced as `gpt-4.1` (2.00 / 8.00 per 1M instead of 0.10 / 0.40) and `gpt-5.4-mini` as `gpt-5.4` (2.50 / 15.00 instead of 0.75 / 4.50), so cost tracking and `getModelPricing` over-reported them. Prices and limits are those of the `aimatey-models` catalog (#194).
- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-errors@0.5.4

## 0.7.1

### Patch Changes

- 021ec1d: Request validation accepts a `metadata.timestamp` of `0`. It was treated as missing, so `runTools` with `clock: () => 0` failed with "Request metadata missing timestamp". A missing or non-finite timestamp is still rejected.

## 0.7.0

### Minor Changes

- 3945d75: `generateObject` and `streamObject` accept `messages` as an alternative to `prompt`, so instructions and untrusted content can stay in separate messages (and multi-part content can be sent). Pass exactly one of the two: both or neither is a type error and a `ValidationError` (`INVALID_REQUEST`) at runtime, as are an empty `messages` array and a non-string `prompt`. `prompt` behaves as before.

  With `messages`, the caller's messages are sent in order and never rewritten; the schema still travels as a forced tool call, so a caller's own `system` message is untouched. The retry correction is sent as one extra `user` message after the caller's (with `prompt` it is still appended to the prompt text). `RepairPromptContext` gains `messages`; its `prompt` is the last user message's text when the call was made with `messages`.

  `GenerateObjectOptions` and `StreamObjectOptions` are now type aliases (base options intersected with `ObjectGenerationInput`) rather than interfaces, so they can no longer be the target of `interface X extends ...`; use the new `GenerateObjectBaseOptions` / `StreamObjectBaseOptions` for that. `bridge.generateObject()` / `bridge.streamObject()` pick the change up through `@johnhenry/aimatey-utils`.

### Patch Changes

- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.6.4

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2

## 0.6.3

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1

## 0.6.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0

## 0.6.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1

## 0.6.0

### Minor Changes

- 291c3a5: Add the helpers behind the proxying-adapter contracts (#121, #124, #127).
  - `prepareForwardedRequest(request, { proxyName })` / `prepareForwardedResponse(response, { proxyName, expectProvenance? })`: strip `raw` and `metadata.principal` always, forward only `metadata.custom` keys prefixed `FORWARDED_CUSTOM_PREFIX` (`'e2e:'`), append the proxy to the request's provenance middleware chain, nest the far side's provenance under the proxy via `withUpstreamProvenance`, merge far-side warnings with `source` rewritten to `<proxyName>/<source>`, and add `provenance-lost` when provenance was expected and missing. Pure.
  - `withCancellation()` / `withStreamCancellation()`: call `adapter.cancel(requestId)` once when a signal aborts mid-call.
  - `createCancellationRegistry({ tombstoneMs? })`: the far side's map from an incoming cancel's `requestId` to the in-flight `AbortController`.
  - `resolveCapabilities(adapter, signal?)`: the discovered capabilities, or the static ones for an adapter that cannot discover.
  - `supportsEmbeddings(adapter, capabilities?)` and `supportsDecisions(adapter, capabilities?)` take an optional second argument (default: static metadata, unchanged behaviour).

- f787563: Adapters can declare where a hop went (#174, follow-up to #130). `localityForBaseURL(url)` (`'same-host'` for loopback, `localhost`, `*.localhost`, `127.0.0.0/8`, `::1` and unix sockets; `'external'` for everything else, including anything unparseable) and `servedByForBaseURL(url)` (`host[:port]` only; never credentials, path or query) are new in `@johnhenry/aimatey-utils`. New optional `IRProvenance.servedBy`: the host the adapter actually called, informational and never a trust signal, separate from `locality` and from `IRMetadata.principal`. `prepareForwardedResponse()` now marks the proxy's own hop `locality: 'external'` (override with the new `ForwardingOptions.locality`).

  Breaking change: the provenance `prepareForwardedResponse()` returns now carries `locality: 'external'` on the proxy hop; a test that compares it with an exact object needs the extra field.

- 3a3c98b: Add `decisionConfidence(probabilities)` and `noulConfidence(p)`: the single definition of decision `confidence` (`1 - H(p) / ln(n)`, the distribution-concentration measure Jev and Ollama report), replacing the local copies in the patterns and Together code.
- b74fe24: Add `validateDecisionResponse(request, response)`. It checks that a typed-decision response actually answers its request and **throws** a `ValidationError` for hard failures: an unanswered question, an answer whose `type` differs from its question's, a `choice` value that is not a `criteria` key, a `score` outside `[0, levels - 1]` or a `noul` outside `[0, 1]`, or any non-finite number. It **returns** `IRWarning`s (category `response-malformed`) for soft ones: probabilities that sum to 1 +/- 0.02 fails, or probability keys or length that do not match the question's `criteria`.
- e853983: - Add `supportsChatFrontend()` and `supportsDecisionFrontend()`, the frontend-side mirrors of `supportsChat()` / `supportsDecisions()`.
  - The model registry seed gains `kind: 'decision'` entries: `jev-1.13.0` (aliases `jev-latest`, `~typesafe/jev-latest`, `typesafe/jev-1.13`), `clef`, `clef-flash`, `pplx-decider-v1-27b`, `nimble`, `tev1`, `kev-4b` and `mercury-decide`, with input pricing (output is free). Their prices come from provider announcements and were not re-verified against first-party pricing pages.
- 07d9bc7: Add `validateDecisionRequest(request, capabilities?)`. It throws `ValidationError` for empty questions or instructions, choices/scores with fewer than 2 options, question types the backend's `decisionTypes` excludes, counts over `decisionLimits` (`maxQuestions`, `maxChoiceOptions`, `maxScoreLevels`, `maxImages`) and images sent to a backend without `decisionImages`; it returns `IRWarning`s for instructions over 2000 characters, polar-word choice keys (option-name bias) and mostly non-Latin state for an English-only model. Without `capabilities`, only the shape checks run.
- 88ce5c7: The IR is documented as JSON, and media content can name a payload by a transport-resolved reference.

  **JSON (#118).** New `JsonValue`, `JsonObject` and `JsonPrimitive` types, and the contract that the IR's free-form bags (`metadata.custom`, `parameters.custom`, tool `input`, warning `details`, `raw`) are JSON-valued, with `undefined` meaning absent everywhere. The bags stay typed `unknown` in this release: tightening them would reject every caller that stores a class instance or an optional `undefined` property. `findNonJsonValues()`, `isJsonSerializable()` and `assertJsonSerializable()` (utils) give a transport one shared answer, with the path of each offender, and are the migration path to typing the bags `JsonValue` at the next major.

  **Blob references (#122) -- breaking for exhaustive consumers.** `ImageContent`, `AudioContent`, `DocumentContent` and `VideoContent` `source` gains a third member, `BlobRefSource` (`{ type: 'ref'; ref: string; mediaType?: string; bytes?: number }`). Code that narrows `source` with `type === 'url' ? ... : source.data` no longer type-checks; handle or reject the `ref` case (`requireResolvedContent()` / `mediaSourceToUrl()` in utils do this in one call). The contract: the transport that minted a handle resolves it before the request reaches a backend; anything that cannot resolve one refuses it with `UNSUPPORTED_FEATURE` -- never drops it, never sends it to a provider, never fetches it. `Bridge` and `Router` enforce it after request middleware (`assertNoUnresolvedBlobRefs()`), `Router` skips a backend that cannot resolve a reference for one that can without counting a failure, the shipped provider adapters refuse a reference handed to them directly, `validateDecisionRequest()` and the System One client reject one in `images`, and a backend that resolves handles itself declares the new `IRCapabilities.blobRefs`.

- 88ce5c7: The `IRChatStream` contract is now written down and enforced: a stream ends with exactly one terminal chunk, the deltas are the text, and a resumed stream continues its numbering.

  **Termination.** An iterator that completed without a `done` or `error` chunk used to look like a finished reply, and `Router` credited it as a success, so the circuit breaker could not open on the failure that most resembles a healthy one. `Bridge` and `Router` now run every backend stream through the new `withTerminationGuard()` (utils), which closes a silent end with an `error` chunk (`code: 'stream-truncated'`, numbered as the next sequence), drops anything after a terminal chunk, and leaves a cancelled request alone.

  **Behaviour change (core).** `Router` now counts a stream that ends without a terminal chunk as a backend failure (it may open the breaker, and a truncation before anything was delivered fails over). A third-party adapter that legitimately ended without `done` must now emit one. `tests/unit/router-streaming-fallback.test.ts` asserted the old behaviour and was updated.

  **Authoritative text.** `StreamContentChunk.accumulated`, when present, MUST equal the running sum of `delta`; `StreamDoneChunk.message`, when present, is authoritative and MUST equal the delta sum (a mismatch is a transport fault, not a model fault); a proxy may drop `accumulated` only from every chunk of a stream. Every shipped backend already satisfied this; `convertChunkMode`'s `transform` option does not, and is documented as such. New in utils: `validateStreamContract()`, `monitorStreamContract()`, `createStreamContractMonitor()`, `getMessageText()`. New in types: `StreamContractViolation`, `StreamContractViolationCode`, and `BridgeConfig.onContractViolation` (opt-in dev/test check; costs nothing when unset).

  **Resumption.** New optional `BaseStreamChunk.resumedFrom?: { sequence: number }` marks the first chunk after an interrupted stream was resumed; its `sequence` must be `resumedFrom.sequence + 1`. Additive. It is not a resume key (a per-stream id is a separate design, shared with cancellation, and is not decided here).

  Documented in `docs/IR-FORMAT.md` and the docs-site IR page.

### Patch Changes

- 59f7fbe: Seed the model registry with the OpenAI Decisions model (`kind: 'decision'`, provider `openai`), with no pricing since OpenAI has published none.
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
  - @johnhenry/aimatey-errors@0.3.0

## 0.5.0

### Minor Changes

- 22dc8ca: Add a typed-decision capability, sibling to chat and embeddings, plus a backend/frontend adapter pair for TypeSafe's Jev.

  A typed-decision request ("System One" models: TypeSafe's Jev, ConvAI's Laya) sends a state and a set of typed questions (`choice`/`score`/`noul`) and gets back typed answers with calibrated probabilities in a single forward pass -- no generated text, nothing to parse. This is not a chat variant: it has its own IR (`IRDecisionRequest`/`IRDecisionResponse` in `decisions.ts`, mirroring `embeddings.ts`), its own `Bridge.decide()`/`useDecision()` entry point, and its own capability flags (`IRCapabilities.decisions`/`decisionModels`).

  **Breaking-adjacent, but backward compatible for every existing implementer:** `BackendAdapter.fromIR`/`toIR`/`execute`/`executeStream` are now optional. A decision-only backend (like the new `TypeSafeBackendAdapter`) implements only `metadata` and `decide()` -- it is not forced to fake a chat capability it doesn't have. Every existing chat backend still implements all four; nothing changes for it. `Bridge`/`Router`/the SDK wrappers (`packages/wrapper`) and the CLI's `ollama run`/proxy server now check for chat support up front and throw a clear `UNSUPPORTED_FEATURE` error if a decision-only backend is used somewhere that requires chat, instead of a raw "not a function" crash.

  New: `TypeSafeBackendAdapter` (`packages/backend/src/providers/typesafe.ts`) calling Jev's real `/systemone` API, and `TypeSafeFrontendAdapter` (`packages/frontend/src/adapters/typesafe.ts`) translating `@typesafe-ai/sdk`-shaped `systemOne()` calls into the Decision IR -- deliberately not an implementation of the (chat-typed) `FrontendAdapter` interface, since a decision request isn't a chat request in a costume.

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.4.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.3.0

### Minor Changes

- 5596299: Give `splitStream` a working reference count so an abandoned split stops leaking (#102).

  ## The count never counted

  ```ts
  const activeConsumers = consumerCount; // never reassigned
  // ...
  while (activeConsumers > 0) {          // invariant
  ```

  Because `activeConsumers` was a `const`, `while (activeConsumers > 0)` was `while (true)`
  whenever `consumerCount > 0`, and the loop's real exit was the `break` on `streamDone`
  below it. The dead condition was the visible half of the problem; the missing decrement was
  the costly one.

  There was no deregistration path at all. A split that stopped iterating early -- `break` out
  of a `for await`, an early `return`, a throw in the consuming loop -- stayed in `consumers`
  forever, and the producer kept appending every subsequent chunk to a queue nothing would
  ever drain:

  ```ts
  for (const consumer of consumers) {
    consumer.queue.push(chunk); // unconditional
  ```

  On a long stream with one abandoned split that grows without bound.

  ## What changed

  `activeConsumers` is now a real `let`, decremented in a `finally` inside each split's
  generator. A generator's `finally` runs on every way out -- completion, `break`, `return`,
  and throw -- which is exactly the deregistration hook that was missing. On deregistration a
  split's queue is dropped and the producer stops enqueuing for it. Once every split has
  finalised the producer stops pulling from the source entirely, which is safe because an
  async generator that has completed cannot be read again.

  The consumer loop is now `while (true)` with explicit exits, matching `teeStream`. A split
  must not stop because its _siblings_ left -- it still owes its own buffered chunks -- so the
  reference count is read only by the producer.

  | scenario                                        | before                                           | after                                           |
  | ----------------------------------------------- | ------------------------------------------------ | ----------------------------------------------- |
  | one split `break`s early, sibling still reading | abandoned queue grows for the rest of the stream | abandoned split deregisters; sibling unaffected |
  | every split `break`s early                      | source drained to completion into dead queues    | producer stops pulling                          |
  | a split never starts iterating                  | receives full buffered history                   | receives full buffered history (unchanged)      |

  The last row is deliberate: the late-subscriber contract from #37 is untouched. A split that
  has not started yet has not finalised, so it is still counted as active and is still owed
  every chunk.

  ## Why this is `minor`, not `patch`

  The source is no longer necessarily drained to completion. Anything relying on
  `splitStream` as a way to force an upstream stream to run to its end -- for side effects,
  say -- while abandoning all of its splits will now see the source stop early. That is the
  intended fix, but it is an observable change, and on 0.x `minor` is the channel for one.

- 5596299: Propagate a source error out of every `splitStream` split instead of ending them cleanly (#101).

  ## Truncation looked exactly like completion

  The producer that drains the source was `try`/`finally` with no `catch`:

  ```ts
  void (async () => {
    try {
      for await (const chunk of stream) {
        /* distribute */
      }
    } finally {
      streamDone = true;
      // resolve every parked consumer with { done: true }
    }
  })();
  ```

  When the source threw, the `finally` still ran, set `streamDone`, and resolved every parked
  split with `{ done: true }`. Each split therefore ended **normally**. A caller draining a
  split with `for await` could not distinguish a stream that finished from one that was cut
  off mid-response, and committed the partial output as though it were whole -- the worst
  available failure mode for a streaming API, because it is silent.

  Separately, the producer is invoked as `void (async () => { ... })()`. With no `catch` the
  rejection had no handler anywhere, so the source error also surfaced as an **unhandled
  rejection**; under Node's default `--unhandled-rejections=throw` that terminates the
  process. That happened whether or not anything was consuming the splits.

  `teeStream`, one function away, already did this correctly -- it captures the error into a
  local and rethrows it into each consumer. `splitStream` now follows it:

  ```ts
  } catch (e) {
    sourceError = e instanceof Error ? e : new Error(String(e));
  } finally {
    /* ... */
  }
  ```

  and each split, having yielded whatever genuinely arrived, throws `sourceError` rather than
  returning.

  | source behaviour           | split before                      | split after                 |
  | -------------------------- | --------------------------------- | --------------------------- |
  | completes                  | ends cleanly                      | ends cleanly                |
  | throws after 2 of 5 chunks | yields 2 chunks, **ends cleanly** | yields 2 chunks, **throws** |
  | throws, nothing consuming  | unhandled rejection               | no unhandled rejection      |

  ## Why this is `minor`, not `patch`

  This changes observable behaviour. Code that relied on the silent truncation -- treating a
  split's clean end as proof of a complete response -- will now see a throw. That reliance was
  on a bug rather than a contract, but it is a real behavioural break for such callers, and on
  0.x `minor` is the channel that carries one.

  The chunks that did arrive are still delivered before the throw, so a caller that wants the
  partial output can still collect it; it simply has to acknowledge the failure to do so.

### Patch Changes

- 9ac5666: Refresh the model registry seed to 2026-09-03 (65 -> 87 entries, 25 -> 33 deprecated).

  Six weeks of releases and price changes were missing, and the previous pass had seeded
  several numbers it explicitly marked as estimates. Those estimates turned out to be wrong.
  Nothing was deleted: the id set after this change is a strict superset of the id set before
  it, and every newly-deprecated entry keeps its prices for historical cost tracking.

  ## The corrections that were costing money

  | Entry                          | Was                 | Now                   | Effect of the old value                                         |
  | ------------------------------ | ------------------- | --------------------- | --------------------------------------------------------------- |
  | `claude-sonnet-5`              | $3 / $15 / $0.30    | $2 / $10 / $0.20      | Over-priced the mainstream Sonnet model by 50%                  |
  | `claude-fable-5-1`             | _missing_           | $10 / $50 / $0.25     | Prefix-matched onto `claude-fable-5`, billing cache reads at 4x |
  | `claude-3-5-haiku-20241022`    | $1 / $5             | $0.80 / $4 / $0.08    | Haiku 4.5's price on a Haiku 3.5 entry                          |
  | `claude-opus-4-8` context      | 200K / 64K out      | 1M / 128K out         | Understated the window by 5x                                    |
  | `grok-4.5`                     | 1M, $1.25 / $2.50   | 500K, $2 / $6 / $0.30 | Under-billed output 2.4x, overstated context 2x                 |
  | `gemini-3.6-flash`             | $1.20 / $7.50       | $0.75 / $3.75         | Estimate, ~60% high                                             |
  | `gemini-3.5-flash-lite` output | $1.50               | $2.50                 | Estimate, 40% low                                               |
  | `deepseek-v4-flash` / `-pro`   | pre-2026-08-16      | peak rates            | Repriced by DeepSeek 2026-08-16                                 |
  | Mistral `-latest` aliases      | four retired models | current models        | `mistral-small-latest` priced a model retired 2025-11-30        |

  `claude-sonnet-5` is the single highest-value fix: the file had bet on an increase to $3/$15
  on 2026-09-01, and Anthropic's pricing page now states the $2/$10 launch pricing "is now the
  standard price" and that the scheduled increase "will not occur".

  The Mistral alias migration is a live lookup bug rather than a staleness nit. Lookup resolves
  exact, then alias, then longest prefix, so `mistral-small-latest` resolved to a retired
  model's 32000-token window and $0.10/$0.30 prices. All four `-latest` aliases were moved onto
  current models; three are backed by the verbatim `apiNames` arrays in Mistral's docs repo, and
  the fourth (`codestral-latest` -> `codestral-2508`) is an inference flagged as such in the file.

  ## A capability flag that produced HTTP 400s

  `deepseek-v4-flash` and `-pro` carried `vision: true`. DeepSeek's vision guide now states that
  only vision models accept images and that others return a 400, so capability-based routing was
  selecting a model guaranteed to fail on an image request. Both are now `vision: false`, and a
  new `deepseek-v4-flash-vision-exp` entry carries the capability. The old flag was _sourced_ in
  July; the provider changed the rule.

  ## What the schema cannot express

  Five pricing axes are now in live use that `{ inputPer1M, outputPer1M, cachedInputPer1M }`
  cannot represent. Each is recorded as an inline comment next to the affected entry:
  - **Whole-request tier repricing** (xAI): a request whose prompt reaches 200k bills at the
    higher rate for _all_ tokens, so the flat field always under-bills such calls by exactly 2x.
  - **Marginal long-context bands** (OpenAI >272K, Gemini >200k).
  - **Modality-tiered input**: `gemini-embedding-2` spans $0.20 text to $12.00 video.
  - **Peak / off-peak** (DeepSeek, off-peak exactly half). Peak is seeded so cost tracking
    cannot under-report.
  - **Time-boxed pricing**: `gpt-5.6-sol` is promotional "at least through November 21, 2026",
    and the three Gemini Flash entries are at half rate through 2026-12-31.

  ## latency and qualityScore are omitted on all 22 new entries

  No provider publishes either quantity on any page checked. The existing values are
  hand-authored routing heuristics -- `gpt-5.6-sol`'s latency is byte-identical to `gpt-5.1`'s,
  p95 sits at a near-constant 2.2-2.5x p50 file-wide, and no seed or refresh commit mentions
  measuring them. Inheriting a sibling's values was considered and rejected: the existing
  Anthropic ladder is provably inverted against Anthropic's published ordering (the file has
  Fable faster than Opus; Anthropic ranks Fable "Slower" and Opus "Moderate"), so inheritance
  would launder a known defect through a fresh citation. The header now records the omission as
  deliberate so the next refresh does not helpfully fill it in.

  ## Sources

  First-party provider pages only. OpenAI: model pages for gpt-5.6-sol/terra/luna/cyber,
  gpt-5.5/5.4/5.2, the pricing page, changelog and deprecations table. Anthropic: the models
  overview, per-model overview pages for opus-4-8 and fable-5, the pricing page and
  model-deprecations. Google: Gemini API pricing, changelog, deprecations and DeepMind model
  cards. xAI: docs.x.ai model pages, the models table and the May-15 retirement migration guide.
  Mistral: the pricing page, model cards, the vision capability page and the models overview
  legacy table. DeepSeek: pricing, updates and the vision guide. Moonshot: platform.kimi.ai
  pricing and models pages (platform.moonshot.ai now 301-redirects there).

  Numbers with no first-party page behind them were left untouched rather than adjusted from
  memory, and are listed in the pull request.

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-errors@0.2.1

## 0.2.0

### Minor Changes

- 22b9273: Stop `generateObject` spending its whole retry budget re-asking a question that has already
  been answered, and make the retries it does spend worth something.

  `createGenerateObject` treated _every_ failure as retryable. The request was re-sent
  unchanged - same prompt, same tool definition, validation errors never fed back - so a
  request that could not be satisfied failed identically `maxRetries` times and the caller
  paid for the whole budget to learn nothing. The reproduction in #69 is three billed
  provider calls producing three byte-identical error sets and one generic error at the end.

  Three mechanisms replace that, and one case they were all designed around.

  **The case that must not break.** `temperature` defaults to `0.7`, so a retry is a genuine
  second chance: a model that returns `'x'`, then `'y'`, then `30` against `z.number()` is
  sampling, not being deterministic, and it still succeeds in three calls. Nothing here bails
  on a first validation failure. The distinguishing signal is repetition, not failure.

  **Gate A - the request cannot be satisfied as sent.** When the provider returns a value
  that conforms to the JSON Schema it was _actually given_, and a lossy Zod → JSON Schema
  conversion explains why Zod still rejects it, no further attempt can validate. This is the
  #66 case: `z.date()` is sent as `{type:'string',format:'date-time'}`, the model returns an
  ISO string - the correct answer to that question - and no JSON value is both a legal string
  and a JS `Date`. That now costs one call instead of three, and the error names the field
  and the cause instead of reading as a model failure.

  Both halves of the test are required. A conversion warning alone is only a correlation: a
  `z.date()` field that failed because the model returned `null` is an ordinary retryable
  mistake. Conformance alone is worse - `'not-an-email'` conforms to `{type:'string'}`, so a
  conformance-only gate would stop on the first failure of every `.refine()`, `.email()` and
  `.min()`, which is exactly the legitimate retry above.

  The conformance check answers `true`, `false` or `unknown`, and only a confident `true` can
  stop a retry. `allOf`, unrecognised `type`s and missing subschemas all answer `unknown` and
  fall through to the previous behaviour.

  **Gate B - the provider repeated itself.** If two successive attempts return the identical
  payload, resampling is not producing anything new and the remaining attempts will reproduce
  it. The issue's own reproduction now costs two calls instead of three.

  This compares _payloads_, not error sets. Zod issues carry no input value, so `'x'` and
  `'y'` against `z.number()` produce byte-identical error sets while the model is genuinely
  resampling; keying on errors would stop that model on attempt 2 and break the case above.
  Object keys are sorted before comparison, so the same data in a different key order counts
  as the same answer rather than as progress.

  **The repair prompt - making a retry a different question.** The validation errors and the
  rejected arguments are fed back, so attempt 2 asks the model to correct named fields rather
  than re-asking the original question. The correction replaces the previous one rather than
  accumulating, so the prompt grows exactly once and is bounded by `maxRepairPromptChars`
  regardless of `maxRetries`.

  **Four adjacent defects in the same loop are fixed with them.** Every transport error was
  retried, including authentication failures and rejected requests, which fail identically on
  every attempt; `signal` was only passed to the transport, so an abort landing between
  attempts started another one; `maxRetries` was used unchecked as a loop bound, so `0`, `-1`
  and `NaN` made _zero_ provider calls before throwing a generic error while `Infinity`
  looped without bound; and serialising Zod issues used bare `JSON.stringify`, which throws
  on a `bigint` or a cycle.

  ## New options

  All optional and additive. `GenerateObjectOptions` gains:
  - `stopWhenRetryCannotHelp` (default `true`) - set `false` to spend the whole budget
    regardless, restoring the previous call counts exactly.
  - `repairPrompt` (default `true`) - `false` restores the previous identical-request retry;
    a function replaces the built-in wording. A new exported `RepairPromptContext` describes
    what that function receives.
  - `maxRepairPromptChars` (default `2000`).

  ## Released as minor, and what to check

  Additive public API plus observable behaviour changes, so this is not a patch even though
  it is a bug fix. In descending order of blast radius:
  1. **The request on attempts 2 and later changes.** The first request is byte-identical to
     before, so a recorded fixture covering only the success path is unaffected; a fixture
     covering a _retry_ needs the whole sequence re-recorded. `repairPrompt: false` restores
     the old wire exactly.
  2. **Provider call counts on failure drop** from `maxRetries` to 1 (Gate A) or 2 (Gate B).
     Anything asserting "three calls" needs updating.
  3. **The thrown error is now a `ValidationError`** rather than a bare `Error`. It still
     extends `Error`, so `instanceof Error`, `.message` and `toThrow(/.../)` keep working,
     and it adds `isRetryable: false` and structured `validationDetails` so callers need not
     parse the message. `err.constructor === Error` breaks.
  4. **The message text changes** - a headline sentence is prepended before
     `Validation failed: [...]`. The "lossy conversion" sentence from #66 is preserved
     verbatim.
  5. **A cost regression under caching.** The default cache key hashes `messages`, so the
     identical retries this replaces were cache _hits_; an informed retry is a miss. A
     three-attempt failure that previously made one real backend call now makes two. The
     mechanism that makes retrying meaningful is the one that defeats the cache. Gate B caps
     it at two, and `repairPrompt: false` restores the old behaviour for callers who would
     rather keep the hit.

  **Set `repairPrompt: false` when extracting from untrusted content.** The correction
  replays the model's own rejected output into the next user turn, and that output may quote
  text from the document being extracted. The replayed block is fenced, labelled as data,
  sanitised and truncated, which reduces that exposure without eliminating it. This is a new
  surface that did not exist when every retry re-sent the original prompt unchanged.

  `streamObject` is unchanged - it has no retry loop.

- 32415cc: Keep Hugging Face's `repetition_penalty` inside its accepted domain (#87).

  `packages/backend/src/providers/huggingface.ts` mapped IR `frequencyPenalty`
  with `frequencyPenalty ? 1 + frequencyPenalty : undefined`, which had two
  defects on one line -- the same falsy-zero class as #42 (Gemini temperature),
  missed by that fix.
  - **`frequencyPenalty: 0` was dropped.** Zero is falsy, so an explicit `0` --
    a valid neutral value, distinct from "unset", and the value used by the IR's
    own documented example -- became `undefined`.
  - **Negatives left the parameter's domain.** Negatives are truthy, so they
    passed the guard and went through `1 + x`: `-1` produced
    `repetition_penalty: 0` and `-2` produced `-1`.

  The second defect was worse than "inaccurate". `repetition_penalty` is a
  strictly positive _multiplicative_ parameter, and Hugging Face enforces that:
  text-generation-inference rejects the request when
  `repetition_penalty <= 0.0` (`ValidationError::RepetitionPenalty`; its OpenAPI
  schema declares `exclusive_minimum = 0.0`), and `transformers`'
  `RepetitionPenaltyLogitsProcessor` raises `` `penalty` has to be a strictly
positive float ``. So any `frequencyPenalty <= -1` produced a request the
  provider refuses outright, not merely a differently-tuned generation.

  **The mapping.** IR `frequencyPenalty` is _additive_ on `-2..2` with neutral
  at `0`; HF `repetition_penalty` is _multiplicative_ on `(0, inf)` with neutral
  at `1.0`, where `> 1` discourages repetition and `0 < p < 1` _encourages_ it.
  The two agree in sense but not in shape, so the fix is not just a corrected
  guard -- `1 + x` is the wrong shape for the negative half, because it walks
  out of the domain at `x = -1`. The new mapping is piecewise and
  reciprocal-symmetric, so `f(-x) === 1 / f(x)`:

  ```text
    x >= 0  ->  1 + x        in [1, 3]
    x <  0  ->  1 / (1 - x)  in [1/3, 1)
  ```

  It is continuous at `0` (both branches give `1`), monotonically increasing
  across the IR range, and strictly positive everywhere, so it needs no clamp to
  an arbitrary epsilon to stay in domain. Reciprocal is also how `transformers`
  itself inverts this parameter (`self.penalty = 1 / penalty`). Positive
  penalties keep their existing `1 + x` wire values, so no currently-accepted
  request changes behaviour.

  **Why the bumps are what they are.** `backend` is `patch`: no request that
  worked before changes its generation. `frequencyPenalty: 0` now sends an
  explicit `1.0` where it previously omitted the field, but `1.0` is exactly
  TGI's documented default for an absent `repetition_penalty`, so the model sees
  the same thing; positives are unchanged; and the only requests whose outcome
  changes are the negative ones, which previously failed validation at the
  provider. `utils` is `minor` because it gains new public API.

  **The shared helper.** The transform lives in
  `packages/aimatey-utils/src/parameter-normalizer.ts` as
  `normalizeRepetitionPenalty()`, exercised directly by unit tests, rather than
  inline in the adapter. It has exactly one caller today and is not expected to
  gain many -- every other provider takes OpenAI-style additive
  `frequency_penalty` straight through. It is shared anyway because that module
  already exports `normalizePenalty()`, whose linear `-2..2 -> {min, max}` remap
  is an active trap for this parameter: it sends neutral `0` to the midpoint of
  the target range rather than to `1.0`, and any target minimum at or below zero
  reproduces exactly the out-of-domain bug being fixed here. A correctly named,
  documented helper sitting beside it is what stops the next adapter author from
  reaching for the wrong one.

- bb69513: Convert Zod unions, records, dates, literals, nullables and a dozen other types to real JSON
  Schema instead of silently degrading them to `{ type: 'string' }` (#66), and attach an
  `IRWarning` whenever the conversion is still lossy.

  `zodToJsonSchema` handled `ZodObject`, `ZodOptional`, `ZodString`, `ZodNumber`, `ZodBoolean`,
  `ZodArray` and `ZodEnum`. **Everything else fell through to `return { type: 'string' }`** — and
  that JSON Schema _is_ the tool contract sent to the provider. The model was told to return a
  string for a field that had to be a union, record, date or literal; it obliged;
  `validateWithSchema` then rejected the response. Because the conversion is deterministic, every
  `generateObject` retry re-sent the same wrong contract and got the same wrong answer, so a
  correct user schema burned all `maxRetries` provider calls (and the tokens) and threw
  `Validation failed: …` with nothing pointing at the schema. This reaches users through the
  documented `Bridge.generateObject`/`Bridge.streamObject` API.

  Worst case was `z.string().nullable()`: reported as a _required string_, so a model correctly
  returning `null` failed validation with nothing in the schema to explain why.

  Now converted: `union` and `discriminatedUnion` (`anyOf`), `intersection` (`allOf`), `record`
  (`object` + `additionalProperties`), `date` (`string`/`date-time`), `literal` (single-member
  `enum`), `nullable` (`anyOf` with `{ type: 'null' }`), `optional`/`nullish`/`default`/`catch`
  (dropped from `required`, `default` carried through), `tuple` (`prefixItems` +
  `minItems`/`maxItems`), `set`, `map`, `null`, `any`/`unknown` (`{}`), numeric and native enums,
  `readonly`/`branded`/`lazy`/`pipe`/`transform`/`refine` (unwrapped to the type the model must
  actually produce), and nested/recursive objects (cycles terminate instead of overflowing the
  stack).

  `nullable` deliberately stays in `required`: `z.string().nullable()` rejects `undefined`, so the
  key must be present and it is the _value_ that may be null. Only `optional`-like modifiers leave
  `required` — the same split Zod's own `z.toJSONSchema()` makes. Dropping a nullable field from
  `required` would reproduce #66 in the other direction.

  **Lossy conversions are now loud.** Anything with no JSON Schema representation (`bigint`,
  `symbol`, `never`, `z.custom()`, an unrecognized node) converts to `{}` — "any value", which
  claims nothing — plus an `IRWarning` (`category: 'content-type-unsupported'`) naming the type
  and the field path. `date`, `set` and `map` convert to their closest JSON form _and_ warn,
  because Zod will reject what comes back over the wire (`z.date()` does not accept the ISO string
  it asks for — use `z.coerce.date()`). The warnings surface in three places: on
  `ToolDefinition.warnings` (present only when non-empty, so a faithful conversion returns exactly
  the shape it always did), on `IRChatRequest.metadata.warnings` for
  `generateObject`/`streamObject` (the IR channel for semantic drift, so middleware and logs see
  it), and appended to the `Validation failed: …` error, so the failure says the schema is a lossy
  conversion instead of looking like a model error.

  The type discriminator no longer depends on class names. It read
  `_def.typeName || schema.constructor.name`, and **Zod v4 has no `typeName`** — so on the major
  most consumers install, every branch rested on a class _identifier_. A name-mangling minifier
  would not have broken one branch, it would have broken all of them at once and converted every
  field of every schema to `{ type: 'string' }`, silently, in production only. The tag now comes
  from string _data_ Zod stores in `_def` (`typeName` on v3, `type` on v4), with `constructor.name`
  kept only as a last resort. Verified against real zod@3.25.76 and zod@4.4.3, including through an
  esbuild bundle built with `minify` and `keepNames: false`.

  `minor` rather than `patch`: the emitted JSON Schema changes for a dozen type families, and the
  exported types widen with it — `JSONSchema.type` becomes optional (an empty schema is how "any
  value" is spelled), `JSONSchema.enum` widens to `unknown[]`, `anyOf`/`allOf`/`prefixItems`/
  `additionalProperties`/`format`/`default` are added, and `ToolDefinition` gains optional
  `warnings`. Nothing is removed and no signature changes, but that is more than a defect repair.

  Zod v4's native `z.toJSONSchema()` was evaluated and deliberately not used: the declared peer
  range is `zod@^3.0.0 || ^4.0.0` and v3 has no equivalent, the namespace form is unreachable from
  a package that (since #59) holds no reference to `zod` at all, and the v4 instance method emits a
  different contract (`$schema`, `additionalProperties: false`, `$ref`/`$defs`, `oneOf`, and a
  throw on `z.date()`/`z.bigint()`) that would change what every existing caller sends to their
  provider.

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

- 8b89edb: Document two concurrency fixes that changed observable behaviour without a changelog entry,
  and pin both with tests that do not depend on timing (#36, #37).

  The code fixes landed in #45 but carried no changeset, so they were on course to be
  published as silent behaviour changes. Both alter what a caller observes, so both are
  recorded here.

  **`Router` "first success" parallel dispatch no longer settles on the first _failure_
  (#36).** `dispatchParallel({ strategy: 'first' })` awaited `Promise.race()` over per-backend
  promises that are wrapped to always fulfill - carrying `{ success: false, error }` when the
  backend threw - so the race returned whichever backend _settled_ first regardless of
  outcome. A backend that failed fast decided the result, and the dispatch threw
  `ALL_BACKENDS_FAILED` while a slower backend was still in flight and about to succeed.
  `fallbackParallel()` had the same defect through `Promise.race()` over the raw rejecting
  promises. That is the exact inverse of what "first success" promises, and it bit hardest in
  the case the strategy exists for: a fast-failing cheap backend paired with a slower reliable
  one.

  Both now race on fulfilment. `fallbackParallel()` uses `Promise.any()`; `dispatchParallel()`
  uses a `raceFirstSuccess()` helper, because its legs never reject and `Promise.any()` cannot
  see the `success` flag. `ALL_BACKENDS_FAILED` is now raised only once _every_ backend has
  failed, and names all of them rather than just the first to give up.

  What changes for callers: a parallel dispatch that used to fail can now succeed, and one
  that fails takes as long as its slowest backend rather than its fastest. Anything relying on
  a parallel dispatch failing fast will see it wait. `cancelOnFirstSuccess` still aborts the
  losing backends, but only on an actual success - a failure no longer cancels the field.

  **`splitStream()` no longer drops chunks produced before a split starts iterating (#37).**
  Each consumer's resolver defaulted to a no-op function. The eager producer treats a non-null
  resolver as "a consumer is parked waiting", so it handed chunks to that no-op and shifted
  them off the queue before any real consumer had begun. A split that started iterating even
  slightly late silently lost its prefix and then ended cleanly, so the loss looked like a
  short stream rather than an error. The sibling `teeStream()` had it right, defaulting to
  `null`; `splitStream()` now matches.

  The semantics this implies are now stated on the function rather than left to be discovered:
  **a split that subscribes late receives buffered history back to the stream's first chunk.**
  Splits are not live subscriptions. Draining one split fully before touching another is well
  defined and both see identical sequences. The alternative - treating a late first `next()` as
  an error - was rejected because a split exists to fan out to consumers whose start times the
  caller does not control, and there is no subscribe step to hook, only a first `next()`. The
  documented cost is memory: unread chunks are retained per split, so a split that is never
  iterated pins the whole stream.

  A dead `chunks` accumulator that appended every chunk and was never read has been removed
  alongside, so retention now matches what the documentation describes.

  Patch rather than minor in both cases: no API, option or type changed, and each is a bug fix
  restoring the behaviour the existing names and docs already promised.

- 0abfa0b: Fix `ReferenceError: require is not defined` in the ESM build of the structured-output
  utilities, and the misleading "Zod is not installed" error it produced (#59).

  `structured-output.ts` checked whether the optional peer dependency `zod` was available
  by calling `require('zod')`. `require` is not defined in an ES module, and this package
  declares `"type": "module"` — so in the ESM build (what Node picks for `import`, and what
  every bundler resolves) that call threw, the surrounding `catch` swallowed the
  `ReferenceError`, and the fallback error fired instead. The result: `schemaToToolDefinition`,
  `validateWithSchema`, `Bridge#generateObject` and `Bridge#streamObject` all failed with
  "Zod is required for structured output features but is not installed" — **including for
  consumers who had Zod installed and working**. Only the CJS build ever worked. A Vite
  build reproduced it with no warning at all: Rollup passed `require("zod")` straight through
  into the browser bundle, so the first structured-output call threw at runtime in the page.

  The probe is gone rather than rewritten. This module never used the `z` namespace it was
  loading: every entry point is handed a schema the caller built, so the schema _is_ the
  injected Zod instance — the same injectable pattern `@johnhenry/aimatey-mcp` uses for MCP
  clients. What replaces it is a structural check on that argument (Zod v3 and v4 both expose
  `_def`/`parse`/`safeParse`), which behaves identically in ESM, CJS, Node, Deno, Bun and
  every browser.

  Consequences:
  - **No public signature changes and nothing becomes async.** A dynamic `await import('zod')`
    would have worked too, but `schemaToToolDefinition` and `validateWithSchema` are
    synchronous exports, so it would have forced a breaking change on the whole structured-output
    surface for a value that was never used. Hence `patch`, not `minor`/`major`.
  - `@johnhenry/aimatey-utils` now holds **no runtime reference to `zod` at all** (the remaining
    `import` is type-only). Nothing for a bundler to externalize, and no `zod` code in a bundle
    for consumers who never touch structured output. `zod` stays an optional peer dependency.
  - The error message changed. Passing something that is not a Zod schema now says so
    precisely — naming the parameter and what arrived — and still points at `npm install zod`.
    It covers both causes: Zod absent, and Zod present but a plain object/JSON Schema passed by
    mistake. Previously the second case died with `TypeError: Cannot read properties of
undefined (reading 'typeName')`.
  - `generateObject` and `streamObject` now validate the schema **before** the retry loop and
    before any provider call, so a bad schema costs zero requests instead of `maxRetries` of them.

- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [71e5631]
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-errors@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-errors@0.1.1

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

> Previously published as `ai.matey.utils`, last unscoped version `0.5.0`.

## 0.5.0

### Minor Changes

- 5b44733: July 23 2026 provider refresh, plus a real bug fix.

  **Bug fix (Anthropic)**: Claude Opus 4.7+ (including 4.8) and Claude Sonnet 5 return HTTP 400 if
  `temperature`/`top_p`/`top_k` are set to a non-default value. `AnthropicBackendAdapter` now omits
  these params for those models (new exported `supportsSamplingParams()` helper) and surfaces a
  `parameter-unsupported` `IRWarning` instead of forwarding a request that would be rejected.

  **Default model bumps** (all confirmed stale/deprecated against provider docs as of 2026-07-23):
  - OpenAI: `gpt-5-mini` → `gpt-5.6-terra` (the dated `gpt-5-mini-2025-08-07` snapshot is deprecated,
    shuts down 2026-12-11)
  - Anthropic: `claude-sonnet-4-5-20250929` → `claude-sonnet-5` (Anthropic's current default)
  - xAI: `grok-4.3` → `grok-4.5`
  - Moonshot: `moonshot-v1-8k` → `kimi-k3` (2.8T-param flagship, 1,048,576 context, native
    multimodal - `multiModal`/`maxContextTokens` updated accordingly)
  - Gemini: `gemini-2.0-flash-lite` → `gemini-3.6-flash`

  **Aggregator adapter defaults** (OpenRouter, Fireworks, Together AI route to many vendors' models
  rather than owning a single lineage - their defaults were verified directly against each
  platform's live catalog on 2026-07-23, not assumed):
  - OpenRouter: `anthropic/claude-3-haiku` → `anthropic/claude-haiku-4.5` (Claude 3 Haiku is retired
    on Anthropic's own API and EOL on Bedrock 2026-09-10; `anthropic/claude-haiku-4.5` confirmed
    live via OpenRouter's public `/api/v1/models` endpoint, pricing matches Anthropic's own rate
    exactly)
  - Fireworks AI: `accounts/fireworks/models/llama-v3p1-8b-instruct` →
    `accounts/fireworks/models/deepseek-v4-flash` (confirmed listed on fireworks.ai/models);
    `maxContextTokens` raised 128000 → 1000000 to match
  - Together AI: `meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo` → `deepseek-ai/DeepSeek-V4-Pro`
    (confirmed listed on together.ai/models); `maxContextTokens` raised 128000 → 1000000 to match

  **Registry additions** (`aimatey-utils`'s `MODEL_REGISTRY_SEED`): `gpt-5.6-sol/terra/luna`
  (marking the deprecated dated GPT-5/o3 snapshots - `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `o3` -
  `deprecated: true`), `claude-opus-4-8`, `claude-fable-5`, `grok-4.5`, `gemini-3.6-flash`,
  `gemini-3.5-flash-lite`, and a new Moonshot AI section (`kimi-k3`, pricing confirmed via
  OpenRouter's live catalog). Some pricing figures for other brand-new SKUs (Gemini 3.6
  Flash/3.5 Flash-Lite, Grok 4.5, Fable 5, Opus 4.8) are estimates flagged in code comments, not
  independently confirmed - override via `registerModels()` if you have exact numbers.

  **Capability inference** (`aimatey-core`): adds a `moonshot` family (`kimi`/`moonshot` name
  matching) so Kimi K3 and future Moonshot models get sensible capability defaults instead of
  falling through to nothing.

  **Known gaps, not addressed by this refresh** (see the research thread for detail): whether any
  new inference-speed/open-weight/regional LLM providers outside aimatey's current 24 are worth
  adding, and the state of MCP/agent-interop/computer-use/prompt-caching/batch-API standardization
  across providers - both remain open follow-up research, not confirmed non-issues.

## 0.4.2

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

## 0.4.1

### Patch Changes

- New LiteRT-LM backend adapter: run Gemma on-device in the browser via WebGPU
  (`@litert-lm/core`, optional peer). Streaming-native with engine caching per model URL,
  AbortSignal cancellation, and semantic-drift warnings for the Web SDK's dropped features
  (sampler params, tools, non-text content). Registry entries for Gemma-4 E2B/E4B. Also:
  node-llama-cpp is now properly declared as an optional peer dependency of
  aimatey-native.node-llamacpp.

## 0.4.0

### Minor Changes

- d9e1489: July 2026 provider refresh. DeepSeek: V4 generation (`deepseek-v4-flash`/`deepseek-v4-pro`, 1M
  context, 384K output) with image input enabled — the adapter now advertises `multiModal` and
  defaults to `deepseek-v4-flash`; `deepseek-chat`/`deepseek-reasoner` marked deprecated (provider
  retires them 2026-07-24). Registry adds `claude-sonnet-5` (1M context), `gemini-3.5-flash`,
  `gemini-3.1-pro-preview`, `grok-4.3`, `grok-4.20` variants, and `grok-build-0.1`; capability
  inference recognizes the claude-5 and deepseek-v4 families; xAI default model updated off the
  retired `grok-beta`.

## 0.3.0

### Minor Changes

- dae4d01: Embeddings support: `bridge.embed()` / `router.embed()` with batch chunking, dimension
  normalization, and an embed middleware chain; provider implementations for OpenAI, Mistral,
  Gemini, Cohere, Ollama, Together, Fireworks, DeepInfra, NVIDIA, and LM Studio; caching and
  cost-tracking embedding middleware.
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

- b7e2312: Tool-calling helpers (`extractToolCalls`, `createToolResultMessage`, `validateToolArgs`, ...)
  and an agentic loop: `bridge.runTools({ prompt, tools })` executes model-requested tools and
  feeds results back until completion. `bridge.executeIR()` exposes the IR pipeline directly.
- 58ebc03: Streaming tool-call support end-to-end. OpenAI and Anthropic backends now emit `tool_use` IR chunks
  for streamed tool-call deltas (previously dropped with a console warning) and assemble complete
  `ToolUseContent` blocks on the final `done` chunk. The Anthropic backend reports the real
  provider stop reason (previously fabricated, e.g. `max_tokens` streams reported `stop`) and
  captures usage from every `message_delta`. The OpenAI backend folds the trailing
  `stream_options.include_usage` chunk into the done chunk. Frontend adapters re-emit tool deltas in
  native formats (OpenAI index-based `tool_calls` deltas; Anthropic `content_block_start`/
  `input_json_delta` events — the leading text block is now opened lazily so tool-only streams do not
  fabricate an empty text block). `StreamAccumulator` assembles streamed tool calls.

  Note: when tools are streamed, the done chunk's `message.content` is now a structured
  `MessageContent[]` (text + tool_use blocks) rather than a plain string, and finish reasons are now
  truthful (`tool_calls`/`length` where `stop` was previously reported).

### Patch Changes

- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [2912b7d]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
