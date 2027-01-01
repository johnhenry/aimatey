# @johnhenry/aimatey-types

## 0.19.0

### Minor Changes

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

- b2f7e08: **Retries wait as long as the provider asks for** (#660). The `retries` of the bridge, `createRetryMiddleware()` and `createDecisionRetryMiddleware()` did not look at `retry-after`. So after a 429 with `retry-after: 20`, all tries could be over before the provider took requests again.
  - A retry now waits for `retry-after` if that is longer than the usual delay. The number of tries is the same as before, but a call can take longer. To limit `chat()`, set `timeout` of the bridge.
  - A `retry-after` above 60 seconds is ignored by the bridge, and one above `maxDelay` (30 seconds by default) by the middleware. The delay is then as before.
  - When all backends of a router failed, the shortest wait counts, because the retry asks all of them again.
  - An abort now ends the wait of the middleware at once.

- 3b6d948: The examples in the comments and readmes name current models instead of retired ones, such as `claude-3-5-sonnet-20241022` and `gpt-4` (#638). Nothing else changes.

## 0.18.1

### Patch Changes

- c482e81: **`embed()` no longer sends OpenAI's `text-embedding-3-small` to other providers** (#643). What an adapter's own `embed()` sends for a request that names its model does not change, except that NVIDIA's gets the `inputType`. Without a model:
  - `NVIDIABackendAdapter` uses `nvidia/nemotron-3.5-embed-1b`. NVIDIA lists it on its hosted API, but not as a free endpoint. The adapter also understands `inputType` now: `'query'` is sent as NVIDIA's `input_type: 'query'`, every other one as `'passage'`, and `truncate` as `END` or `NONE`. If the request does not say what the text is for, the default model gets `'passage'`, and the response has a warning in `metadata.warnings`.
  - `LMStudioBackendAdapter` throws a `ValidationError`, because the models are those that you loaded. If a request without a model worked for you, name it now.
  - `OmniRouteBackendAdapter` does not change: OmniRoute knows `text-embedding-3-small`, and sends it to OpenAI if you connected it.
  - `DeepSeekBackendAdapter`, `GroqBackendAdapter`, `InceptionBackendAdapter`, `MoonshotBackendAdapter` and `SambaNovaBackendAdapter` throw an `AdapterError` with the code `UNSUPPORTED_FEATURE`. These providers have no embeddings (SambaNova: only SambaStack has them). If a server of your own at `baseURL` has some, `adapter.embed()` works when you name the model. `bridge.embed()` and the router refuse these adapters, as before.

  **A router no longer goes on to the next backend if an embedding request lacks the model that a backend needs.** This concerns LM Studio and Together. With LM Studio first and OpenAI second, a request without a model now fails with the `ValidationError` of LM Studio, and nothing is sent to OpenAI. So texts meant for a local model do not reach a cloud because of a missing setting. If the local backend is down or its circuit is open, the router still uses the next one. To keep texts local, do not add a cloud backend. With Together first, such a request was answered by the next backend until now: name a model that your backends have, or put a backend with a default first. This error does not count for the circuit breaker. All other errors lead to the next backend as before.

  `POST /v1/embeddings` of the HTTP server passes `input_type` on: `"query"` as `inputType: 'query'`, `"passage"` as `'document'`. Before, it was dropped.

  Except for OmniRoute, `estimateEmbedCost()` returns `null` in these cases. Before, it was OpenAI's price. If you extend `OpenAIBackendAdapter` for another provider, override `defaultEmbedModel`, or set `capabilities.embeddings: false`.

## 0.18.0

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

- 4a965fa: `timeout` of a backend now limits chat requests (#437). It was documented for them, but only the list of models used it.

  It limits the whole answer of `execute()`, and a stream until its first event. The request ends with a retryable `PROVIDER_TIMEOUT`, so a `Router` goes to the next backend. Without `timeout`, or with `0`, there is no limit, as before. `embed()` and `decide()` do not use it.

  **If you set `timeout` today**, requests that take longer now fail. Raise it or remove it if you have long answers.
  - `maxRetries` is deprecated. No backend ever used it. Use `createRetryMiddleware()` of `aimatey-middleware`.
  - Cohere and AWS Bedrock send the `start` chunk of a stream when the first data has come, as the other backends do. So a router also goes to the next backend when the connection breaks before that.

- f6fd492: The `timeout` of a `Bridge`, and that of a single call, now work (#613). They were documented, but had no effect.

  It limits the whole call of `chat()` and `executeIR()`: all retries, all backends of a router, and the middleware. For `chatStream()` and `executeIRStream()` it is the time until the first chunk. The call then fails with a retryable `PROVIDER_TIMEOUT`, also when the backend ignores the signal, or when the time passes between two retries: the error of the last try is then its `cause`. `CoreHTTPHandler`, and with it the handlers of `@johnhenry/aimatey-http`, answers a request without a stream with 504. The `timeout` of a call replaces that of the bridge, and `0` is no limit. `embed()` and `decide()` do not use it.

  **If you set `timeout` today**, calls that take longer now fail. Raise it or remove it if you have long answers. Without it there is no limit, as before: the documented default of 30 seconds never worked and is gone, so `getConfig().timeout` is `undefined`.

- 2818071: A model can have a second price for typed decisions, and `gpt-6-luna` has both (#194).
  - `ModelRegistryEntry` has the optional field `decisionPricing`. `estimateDecisionCost()` and `createDecisionCostTrackingMiddleware()` use it; without it, `pricing` is for both. `getDecisionPricingInfo(id)` reads it.
  - `gpt-6-luna` had no price. Chat costs $0.10 for input, $0.50 for output and $0.01 for cached input per 1M tokens; decisions cost the same without a charge for output.
  - A decision that a chat model emulated is booked at the chat price.

### Patch Changes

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

## 0.17.0

### Minor Changes

- e273b37: A client no longer gets the name of the adapter, such as `aws-bedrock-backend`, as the `model` of an answer from Bedrock, Cohere or Replicate, whose APIs do not name the model (#586). It gets the model that was asked for: the one of the request, after a router may have changed it, or the default of the backend. For an ARN of Bedrock it is only the last part, without the number of the account. Clients of the Mistral and Ollama formats got `mistral-small` or `unknown`.

  An ARN as the model of Bedrock is now one segment of the address, with its `/` encoded as the API wants it. An ARN that you encoded yourself stays as it is.

  In the IR it is `provenance.requestedModel`. `provenance.servedModel` stays empty for these, as it says what the provider reported. `resolveModelName()` of `aimatey-types` reads both.

- 246ffc1: Error texts for clients no longer name accounts, users or internal servers of the operator, and errors in a stream reach the log.

  **What clients could see before.** The text of a provider's error went to the client as it was. It can have the number of an AWS account, the name of an IAM user or role, ids of organizations and projects, addresses in a private network, and the last characters of a key. Whole keys were taken out already. This was so in:
  - `ai-matey proxy`, `createChatHandler()` of `aimatey-react-nextjs` and the WebSocket handler, for every error.
  - The HTTP handlers (Node, Express, Fastify, Hono, Koa, Deno), for the statuses 400, 401 and 429 and an unknown model. For 403 and 5xx the client got only the text of the status.
  - All of them, and `handleStreamingRequest()` of `aimatey-http-core`, for an error in a stream that had begun.

  For answers with an error status it was so since `aimatey-backend` 0.7.0, for errors in a stream in all versions. If people that you do not know use your server, the readmes of `aimatey-react-nextjs` and `aimatey-http` say how to show only a fixed sentence.

  **Now**
  - These ids, addresses and rests of keys are masked. Model names, parameters, limits and request ids stay. `maskIdentifiers()` of `aimatey-errors` does it for your own code.
  - The log or `onError` gets the full error, also for one in a stream that has begun, which nothing reported before. `onError` of the HTTP and Next.js handlers is called for these too, so a function that counts requests or errors now counts them as well. What it answers is not used then, and `res.headersSent` is `true`.
  - `handleStreamingRequest()` writes the full error to `console.error`.
  - With `onError` set, `createChatHandler()` gives it an error of `transformChunk` in a stream too, and no longer writes that to the console.
  - An error in a stream has only the codes, the status, the request id and the retry fields as its `details` for the client.
  - `createChatHandler()`: the option `onlyUserMessages` sends only a fixed sentence for the kind of the error, also in a stream. Without it, `userMessage` has that sentence next to `error`.
  - `chatStream()` takes `describeError`, which gives the text for an error in the stream. If you pass its stream to `createStreamingResponse()` or `createSSEResponse()`, add it: without it, the client still gets the full text of the provider.
  - In an id of a Bedrock model with a `%XX` in it, all other special characters are encoded too, not only `/`.
  - Warnings of the Bedrock backend name an ARN only by its last part.

## 0.16.1

### Patch Changes

- 016b544: The Gemini backend and those with OpenAI's format read how much of the prompt came from the provider's cache (#541). As with the Anthropic backend, the numbers are in `usage.details`: `cache_read_input_tokens`, and `cache_creation_input_tokens` where the provider names it. So the clients of the frontends get them too, for example from OpenAI to OpenAI.

  **The cost of such requests changes.** The cost tracking middleware counted cached input as normal input. It now takes `cachedInputCostPer1M` for it, and `cacheWriteCostPer1M` for input written to the cache; without that price it is 1.25 times the normal one for Anthropic (as before, 2 times for an hour) and for OpenAI from GPT-5.6 on, as they document it, and the normal one for all others.

## 0.16.0

### Minor Changes

- 00f4964: Prompt caching of the Anthropic API works through this package (#497). `cache_control` on messages, `system`, tools and the whole request reaches the API, and `system` can be a list of texts. Before, the marks were dropped without a warning.

  **`usage.promptTokens` goes up for requests that use the cache.** It is all input now, also what Claude read from the cache or wrote to it. Before, it was only the `input_tokens` of the API, which leave out both. `usage.details` has `cache_read_input_tokens` and `cache_creation_input_tokens`. `AnthropicFrontendAdapter` gives a client the numbers as the API counts them.

  `createCostTrackingMiddleware()` reads these details: input from the cache has its own price (`cachedInputCostPer1M`, or that of the model registry), and so has input written to it (`cacheWriteCostPer1M`, by default 1.25 times the price of input, or 2 times for a lifetime of an hour).

  The backend adds a `parameter-unsupported` warning when it has to leave out a mark, or to move it.

## 0.15.0

### Minor Changes

- 607e327: Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

  In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

  `@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

  Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

  `Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.

- 85247d7: A bridge now emits `backend:selected` and `backend:failover`, which were declared but never came. They need a `Router` as the backend of the bridge, and come for `chat()` and `chatStream()` with every routing and fallback strategy.
  - `backend:selected` comes once for each attempt, just before it: `{ backend, requestId, timestamp }`.
  - `backend:failover` comes before that when the backend takes over from one that failed, and also has `previousBackend` and `reason`, an `ErrorCode`.
  - They have names and codes only: no request, no error object and no text of an error.
  - A listener for `'*'` now receives these two as well.
  - Without a bridge, pass `{ onBackendEvent }` as the third argument of `router.execute()` or `router.executeStream()` (new type `BackendCallOptions`). Your own backend can ignore this argument. It gets one only when somebody listens.

  `BackendEvent.reason` is now of the type `ErrorCode` instead of `string`.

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

## 0.14.1

### Patch Changes

- ac141ae: `createChatHandler()` for Next.js sends the stream of `MistralFrontendAdapter` as valid SSE. It wrapped each event again as a JSON string and added a second `data: [DONE]`, so `useChat` showed nothing. It now follows `yieldsFramedEvents`, as the HTTP handlers do.

  `yieldsFramedEvents` of `MistralFrontendAdapter` has the type `boolean`, not `true`. A subclass whose `fromIRStream()` yields raw text has to set it to `false`. Otherwise its text is sent as events, now in the Next.js handler too, and a model could write events of its own. The docs say what the flag promises.

## 0.14.0

### Minor Changes

- 99f1b4f: A stream of `MistralFrontendAdapter` behind an HTTP handler is now valid SSE. The adapter yields complete events (`data: {...}` and a blank line), and the handlers wrapped each of them again as a JSON string and added a second `data: [DONE]`. The adapter now says so with `yieldsFramedEvents: true`, a new optional property of `FrontendAdapter`, and the handlers send its events as they are (`createStreamFramer('framed')`). Your own frontend can set it too. Without it, a string is still sent as JSON.

## 0.13.1

### Patch Changes

- 91e1952: The router no longer counts a request without a cost estimate as free (`trackCost: true`).
  - `cost-optimized` chooses among the backends with a known cost first. A backend that has answered requests, but none with a known cost, comes after them. Before, it counted as 0 and got all requests. A backend without requests is still tried first.
  - `totalCost` and `averageCost` of the backend statistics are `undefined`, not 0, when no answered request had a known cost. `averageCost` is the average of the successful requests with a known cost. Before, failed requests and requests without an estimate counted as 0.
  - The metric `ai_matey_backend_cost_usd_total` has no sample for a backend when its cost is unknown or not tracked. Before, it was 0.
  - `estimateCost()` of the Ollama adapter returns 0, not `null`, so a local Ollama still comes first.

## 0.13.0

### Minor Changes

- e3a5016: Streams of eleven more adapters report token usage on the `done` chunk: AI21, Anyscale, Azure OpenAI, Cerebras, Cloudflare, DashScope, DeepInfra, Mistral, Perplexity, Together AI and xAI (#341). Four of them now send a new request parameter, `stream_options: { include_usage: true }`: Azure OpenAI, Cloudflare, DashScope and xAI. Azure OpenAI sends it only with `apiVersion` 2024-09-01-preview or later, because older versions do not have the parameter, and the adapter's default version is older. The `done` chunk of these adapters now comes when the provider ends the stream, not at its finish reason.

  A stream that breaks after the finish reason (connection reset, malformed line, provider error) now ends in `done`, for every adapter that reads an OpenAI-style stream and for Cohere, because the answer is complete and a retry would pay for it again. The new optional field `interrupted` of the `done` chunk says what happened. It still ends in `error` when more of the answer had followed the finish reason, when another choice was not finished, or when the arguments of a tool call are not valid JSON. When more text followed the finish reason and `[DONE]` comes without another one, `done` has `interrupted` too. With the eleven adapters above, a provider that sends the finish reason but never ends the stream is waited for 30 seconds at most, unless more text follows. `[DONE]` ends the stream without waiting for the connection to close. The finish reason `error` no longer counts as a normal end.

  On Bun before 1.3.14, which sends a request again by itself when a reused connection is reset, a stream in which a second response follows the first now ends in `error` instead of doubled text.

## 0.12.0

### Minor Changes

- 83bbe43: `IRMessage` takes an optional `trust` label (`'user' | 'tool' | 'third-party'`, exported as `MessageTrust`) that says where the text came from. The `text` and `code` tool protocols set `trust: 'tool'` on the messages they send back with `role: 'user'`, so middleware can tell tool output from the user's own words. The label is carried only: no adapter sends it to a provider, and prompts do not change. The replay backend ignores it, so existing cassettes still match. The caching middleware's default key covers whole messages, so cached entries for the later steps of a `text` or `code` tool loop miss once after the upgrade (#275).

### Patch Changes

- 459f31b: `new Bridge(frontend, backend, config)` throws a `ValidationError` when `config` is an array (middleware passed there was silently ignored; use `bridge.use`). `BridgeEventData` now lets a listener read `request`, `response` and `error` without narrowing by cast.

## 0.11.0

### Minor Changes

- 274bc8c: `runTools` loop hygiene (#272, #248). Nothing changes for existing callers: every new behavior is opt-in.
  - `stopWhen`: one condition or an array of them, `(state) => boolean | Promise<boolean>`, evaluated after each iteration that ran tools (after `onStepFinish`). `state` is `{ iteration, step, steps, messages, toolCalls, totalUsage, denials }`. When one returns true the run resolves with `status: 'stop-when'` and everything accumulated.
  - `onMaxIterations: 'throw' | 'return'`. `'return'` resolves with `status: 'max-iterations'` and the messages, steps, usage and denials so far instead of rejecting with `MAX_TOOL_ITERATIONS_EXCEEDED`. The default stays `'throw'`: a caller that only reads `result.text` would otherwise get an empty string where it used to get an error, with nothing at compile time to point it out.
  - `onAbort: 'throw' | 'return'`. `'return'` resolves with `status: 'aborted'` and the completed iterations when the abort signal fires; the default still rejects with the abort error. An abort before the first iteration completes rejects either way (there is no response to return).
  - `RunToolsStatus` is now `'completed' | 'stop-when' | 'max-iterations' | 'max-denials' | 'aborted'`, the one field that says how a run ended. Code that switches exhaustively over the old two-member union needs the new cases; the new values only occur when the matching option is set.
  - `clock` and `generateId` replace `Date.now()` and `crypto.randomUUID()` for the request metadata the loop stamps, so runs are reproducible in tests. Defaults unchanged.
  - `ToolCallGateCall` (and `ToolReviewEvent`) carry the run's abort `signal`, and `createDecisionGate` forwards it to the decision call, so aborting a run cancels a decision in flight.
  - #248: a `ToolProtocolOutcome` of kind `'final'` may carry optional `calls` and `results`, which the loop puts in the last step. The `code` protocol now reports the tool calls a snippet made before `final(answer)`; they were missing from `RunToolsStep.toolCalls` / `toolResults`.

  New exported types: `RunToolsState`, `RunToolsStopCondition`, `RunToolsCallRecord`.

## 0.10.0

### Minor Changes

- 2c0700d: `ToolDefinition.outputSchema` (optional). `aimatey-mcp` carries an MCP tool's `outputSchema` onto its definition and, for such tools, returns `structuredContent` as the result value instead of flattened text. The `code` protocol types tool results from `outputSchema` (`Promise<unknown>` when absent).
- 211dc02: `runTools` takes a `protocol` option (`'native'` by default, or a `ToolProtocol` object or a registered name). A protocol shapes the request and reads the reply; the loop keeps argument validation, the gate, `maxIterations`, `parallelToolCalls` and step reporting for every protocol. Adds `ToolProtocol` types, `registerToolProtocol`, and `RunToolsStep.protocol`. No behavior change for existing callers.

## 0.9.0

### Minor Changes

- 2c26308: A streamed request that fails before anything was produced now gets a real HTTP error response instead of a `200` stream that carries an error frame:
  - New `RequestOptions.throwBeforeFirstChunk` for `Bridge.chatStream()`: when the backend throws before its first chunk, or its first chunk is an IR `error` chunk, the call throws that error (code and status kept), as `chat()` does, instead of yielding the frontend's in-band error frame. Off by default, so direct `chatStream()` callers see no change. Failures after the first chunk are error frames either way.
  - The HTTP request handler (Node, Express, Fastify, Koa, Hono, Deno) turns it on and waits for the first chunk before starting the stream, so a rate limit, bad key or unknown model is answered with its status (429, 401, ...) and the API's error body. The official SDKs then raise their typed errors (`RateLimitError` in `openai` and `@anthropic-ai/sdk`, `ApiError` with `status` in `@google/genai`, `ResponseError` with `status_code` in `ollama`).

### Patch Changes

- 2c26308: `Router.dispatchParallel()` now translates the model for each backend it dispatches to (backend-specific mapping, global mapping, patterns, default), as `dispatch()` and streaming already did, instead of sending every backend the caller's model name. The `'custom'` strategy now calls `customAggregator` with every successful leg and returns its answer (it may be async); it fails fast when no aggregator is given, and `allResponses` is filled for `'custom'` as for `'all'`.

## 0.8.0

### Minor Changes

- 338d5a8: Native function calling for the Gemini backend adapter (#214). IR tools map to `tools[].functionDeclarations`, `toolChoice` maps to `toolConfig.functionCallingConfig` (`AUTO` / `ANY` / `NONE`, plus `allowedFunctionNames` for a named tool), `functionCall` parts become `tool_use` blocks (finish reason `tool_calls`), and `tool_result` blocks become `functionResponse` parts with the function name resolved from the earlier `tool_use`. Gemini sends no call ids, so `call_<n>` ids are generated. Streamed calls are assembled into `tool_use` chunks and `done` message blocks like the other adapters. `capabilities.tools` is now `true` and the tool-unsupported warning is gone.

  `ToolUseContent` and the `tool_use` stream chunk gain an optional, backward-compatible `providerMetadata` field. Gemini keeps its `thoughtSignature` at `providerMetadata.gemini.thoughtSignature` and echoes it on the `functionCall` part when the block is sent back; other adapters ignore it.

  Fix: `executeStream` now calls `streamGenerateContent` with `alt=sse`. Without it Gemini returns a JSON array, so no `data:` lines were parsed and streaming yielded no content.

## 0.7.1

### Patch Changes

- ec7f8e8: HTTP failures keep what the provider said. `createErrorFromHttpResponse` now puts the provider's own message (parsed from the response body, credentials redacted) in `error.message` and on the new `error.providerMessage`, keeps the status on the new `error.statusCode` and the redacted body on `error.details.responseBody`, and accepts the response headers so `RateLimitError.retryAfter` (ms) is parsed from `Retry-After`/`retry-after-ms`. 400 stays a non-retryable `ValidationError`, 404/410 about a model is `UNSUPPORTED_MODEL`, 5xx stays retryable. Every backend adapter now rethrows any `AdapterError` unchanged instead of re-wrapping a 401/403/429/400 as a retryable `PROVIDER_ERROR` (retry middleware no longer retries a bad key), and a failed stream's `error` chunk carries `details` (`errorCode`, `retryable`, `statusCode`, `providerMessage`, `retryAfter`) (#193).

## 0.7.0

### Minor Changes

- 291c3a5: Adapters that front another machine can now say what a proxy must do about cancellation, forwarding and capabilities, instead of each author guessing (#121, #124, #127). All additions are optional; **no existing adapter or caller breaks**.
  - `BackendAdapter.cancel?(requestId, reason?)`: ask the far side to stop. Keyed on `IRMetadata.requestId`, so it cancels the whole logical request including a fallback in flight. `AbortSignal` stays the in-process mechanism and the authority for settling the caller; `cancel` is called in addition to it. Documented on `execute`: a proxy must still settle promptly when the signal fires, and a stream cancelled mid-turn ends with a `done` chunk of `finishReason: 'cancelled'` whose `message` carries the partial output, or throws the abort error, never silently.
  - `BackendAdapter.discoverCapabilities?(signal?)` and `AdapterMetadata.capabilitiesResolved?`: `AdapterMetadata.capabilities` is now documented as the **static lower bound** (a placeholder for an adapter whose far side can change); discovery replaces it as the resolved view.
  - Documented contract (no type change): what a proxying adapter may forward, in `docs/IR-FORMAT.md` "Forwarding across a proxy".
  - `RouterConfig.capabilityCacheDuration` now also bounds how long a discovered capability answer is trusted.

- f787563: Adapters can declare where a hop went (#174, follow-up to #130). `localityForBaseURL(url)` (`'same-host'` for loopback, `localhost`, `*.localhost`, `127.0.0.0/8`, `::1` and unix sockets; `'external'` for everything else, including anything unparseable) and `servedByForBaseURL(url)` (`host[:port]` only; never credentials, path or query) are new in `@johnhenry/aimatey-utils`. New optional `IRProvenance.servedBy`: the host the adapter actually called, informational and never a trust signal, separate from `locality` and from `IRMetadata.principal`. `prepareForwardedResponse()` now marks the proxy's own hop `locality: 'external'` (override with the new `ForwardingOptions.locality`).

  Breaking change: the provenance `prepareForwardedResponse()` returns now carries `locality: 'external'` on the proxy hop; a test that compares it with an exact object needs the extra field.

- bb94242: Circuit breaker shape (#173, follow-up to #128).

  **Failure window.** `circuitBreaker.window` (ms; per backend via `register()`, or `RouterConfig.circuitBreakerWindow`) makes the breaker open when `threshold` failures occur _within_ the window, whatever succeeded in between. Left unset it is exactly the old behaviour: `threshold` consecutive failures with no notion of time. A failed half-open probe reopens a windowed breaker immediately.

  **Warm-up tolerance.** New `ErrorCode.MODEL_LOADING` (provider category, retryable): "this backend is warming up". The default `countAsFailure` predicate does not count it toward the breaker (it still shows in `failedRequests`). `circuitBreaker.countAsFailure?: (error) => boolean` replaces the default per backend; it receives the thrown value, or the `{ code, message }` of an in-band stream error chunk, and a throwing predicate counts the failure.

  **Adapter-declared policy.** `AdapterMetadata.circuitBreaker?: { threshold?, timeout?, window?, countAsFailure? }` is the adapter's recommendation, resolved per field as `register()` option > adapter metadata > `RouterConfig`, and reported in `BackendInfo.circuitBreaker.source`. `enabled` is deliberately not adapter-settable. Invalid values throw `INVALID_PARAMETERS` from `register()`/`replace()`/the constructor.

  Breaking changes:
  - `BackendInfo.circuitBreaker` (`EffectiveCircuitBreakerPolicy`) gains `window`, `countAsFailure` and `source`; code that builds one by hand must add them.
  - A backend reporting `MODEL_LOADING` no longer counts toward the breaker. Nothing in the library reported it before, so only adapters that opt in are affected.

  **`unregister(name, { abort: true })`** (#174, option 3 of #117). The router now gives each call its own `AbortController`, linked to the caller's signal (so adapters receive a derived signal rather than the caller's own), and `abort: true` aborts every call in flight on that backend (chat, stream, embed, decide), calls `adapter.cancel?.(requestId, reason)` once for each, and hands the caller an `AbortError` without failing over. Can be combined with `drain`. Without `abort` nothing changes. `cancel()` is sent for revocation only, not for a caller's own abort.

- e853983: Decision IR v2. Mostly additive, with one **breaking change for consumers**:

  **Breaking (consumers).** `probabilities` and `confidence` are now **optional** on `choice` and `score` answers (`IRDecisionAnswer`). OpenRouter's schema marks them optional and an LLM-emulated answer has neither; there is no `confidence: 0` sentinel. Any code that reads `answer.probabilities[...]`, `answer.probabilities.map(...)`, or `answer.confidence` as a number must now handle `undefined`. Code that only _produces_ answers is unaffected.

  **Breaking (implementers of `FrontendAdapter`).** `toIR`, `fromIR` and `fromIRStream` are now optional on `FrontendAdapter` (as `execute`/`fromIR` already are on `BackendAdapter`), so a decision-only frontend can be a real `FrontendAdapter`. Code that calls them through the interface type must check first (`supportsChatFrontend()` in `@johnhenry/aimatey-utils`); `Bridge` already does.

  Additions:
  - `IRDecisionRequest.images?: readonly ImageContent[]`; `IRCapabilities.decisionImages?`.
  - `noul` questions accept `criteria?: { true: string; false: string }`.
  - `reasoning?: string` on all three answer variants.
  - `IRDecisionUsage.outputTokens?` and `cost?` (promoted from `details`).
  - `IRDecisionResponse.id?` and `provider?`.
  - `IRCapabilities.decisionTypes?` (`'choice' | 'score' | 'noul'`) and `decisionLimits?` (`maxQuestions`, `maxChoiceOptions`, `maxScoreLevels`, `maxStateTokens`, `maxImages`).
  - `FrontendAdapter.decisionToIR?` / `decisionFromIR?`, used by `Bridge.decideFrom()`.
  - `WarningCategory` gains `'response-malformed'` (used by `validateDecisionResponse`).

- cee0de7: Tool-call gating types for `runTools`: `ToolCallGate`, `ToolCallGateCall`, `GateDecision`, `ToolReviewEvent`, `RunToolsDenial`, `RunToolsStatus`; `RunToolsOptions` gains `gate`, `onReview` and `maxDenials`, and `RunToolsResult` gains `status` and `denials`.
- c115285: `message` is for developers; `userMessage` is for display (#129).
  - Every error class accepts an optional `userMessage` (end-user-safe text, shown verbatim) and exposes it as `error.userMessage`; `toJSON()` includes it. It is absent unless the thrower supplies one.
  - New `toUserMessage(error)` in `@johnhenry/aimatey-errors`: the error's own `userMessage`, else a fixed default sentence for its `code` (`DEFAULT_USER_MESSAGES`, typed `Record<ErrorCode, string>` so a new code cannot ship without one), else its category's, else `GENERIC_USER_MESSAGE`. Total (accepts anything caught, never throws) and it never returns `error.message`; nothing from the error (message, `details`, `cause`, `provenance`, provider bodies) is interpolated into the defaults.
  - `@johnhenry/aimatey-http-core` error bodies (generic, OpenAI and Anthropic shapes) now carry `userMessage`. `message` is unchanged: the existing 5xx/4xx sanitisation stays, so clients that read it keep working. There is no debug flag to gate it behind, so none was added.

  Breaking changes: none for callers. `BaseErrorOptions` and the `*ErrorOptions` types gain an optional field; a class that implements the `AdapterError` interface from `@johnhenry/aimatey-types` is unaffected because the new member is optional. Adding an `ErrorCode` remains a compile-time change for anyone who switches on it exhaustively; use `toUserMessage` or `error.category` to be insulated.

- 88ce5c7: The IR is documented as JSON, and media content can name a payload by a transport-resolved reference.

  **JSON (#118).** New `JsonValue`, `JsonObject` and `JsonPrimitive` types, and the contract that the IR's free-form bags (`metadata.custom`, `parameters.custom`, tool `input`, warning `details`, `raw`) are JSON-valued, with `undefined` meaning absent everywhere. The bags stay typed `unknown` in this release: tightening them would reject every caller that stores a class instance or an optional `undefined` property. `findNonJsonValues()`, `isJsonSerializable()` and `assertJsonSerializable()` (utils) give a transport one shared answer, with the path of each offender, and are the migration path to typing the bags `JsonValue` at the next major.

  **Blob references (#122) -- breaking for exhaustive consumers.** `ImageContent`, `AudioContent`, `DocumentContent` and `VideoContent` `source` gains a third member, `BlobRefSource` (`{ type: 'ref'; ref: string; mediaType?: string; bytes?: number }`). Code that narrows `source` with `type === 'url' ? ... : source.data` no longer type-checks; handle or reject the `ref` case (`requireResolvedContent()` / `mediaSourceToUrl()` in utils do this in one call). The contract: the transport that minted a handle resolves it before the request reaches a backend; anything that cannot resolve one refuses it with `UNSUPPORTED_FEATURE` -- never drops it, never sends it to a provider, never fetches it. `Bridge` and `Router` enforce it after request middleware (`assertNoUnresolvedBlobRefs()`), `Router` skips a backend that cannot resolve a reference for one that can without counting a failure, the shipped provider adapters refuse a reference handed to them directly, `validateDecisionRequest()` and the System One client reject one in `images`, and a backend that resolves handles itself declares the new `IRCapabilities.blobRefs`.

- 88ce5c7: The `IRChatStream` contract is now written down and enforced: a stream ends with exactly one terminal chunk, the deltas are the text, and a resumed stream continues its numbering.

  **Termination.** An iterator that completed without a `done` or `error` chunk used to look like a finished reply, and `Router` credited it as a success, so the circuit breaker could not open on the failure that most resembles a healthy one. `Bridge` and `Router` now run every backend stream through the new `withTerminationGuard()` (utils), which closes a silent end with an `error` chunk (`code: 'stream-truncated'`, numbered as the next sequence), drops anything after a terminal chunk, and leaves a cancelled request alone.

  **Behaviour change (core).** `Router` now counts a stream that ends without a terminal chunk as a backend failure (it may open the breaker, and a truncation before anything was delivered fails over). A third-party adapter that legitimately ended without `done` must now emit one. `tests/unit/router-streaming-fallback.test.ts` asserted the old behaviour and was updated.

  **Authoritative text.** `StreamContentChunk.accumulated`, when present, MUST equal the running sum of `delta`; `StreamDoneChunk.message`, when present, is authoritative and MUST equal the delta sum (a mismatch is a transport fault, not a model fault); a proxy may drop `accumulated` only from every chunk of a stream. Every shipped backend already satisfied this; `convertChunkMode`'s `transform` option does not, and is documented as such. New in utils: `validateStreamContract()`, `monitorStreamContract()`, `createStreamContractMonitor()`, `getMessageText()`. New in types: `StreamContractViolation`, `StreamContractViolationCode`, and `BridgeConfig.onContractViolation` (opt-in dev/test check; costs nothing when unset).

  **Resumption.** New optional `BaseStreamChunk.resumedFrom?: { sequence: number }` marks the first chunk after an interrupted stream was resumed; its `sequence` must be `resumedFrom.sequence + 1`. Additive. It is not a resume key (a per-stream id is a separate design, shared with cancellation, and is not decided here).

  Documented in `docs/IR-FORMAT.md` and the docs-site IR page.

- d28c9a8: `IRProvenance.locality` and `resolveEgress()` (#130): a per-hop record of the link a hop crossed (`'in-process' | 'same-host' | 'external'`), so a UI can answer "did this reply leave the device?" on a chain like `phone -> desktop -> llama-cpp`.

  Set by the adapter that performed the hop, never inferred (the Bridge and Router do not stamp it). Absent means unknown and is treated as `'external'`: `resolveEgress(provenance)` returns the widest link across the chain, `{ locality, declared }`, failing closed for any undeclared hop. There is deliberately no `'same-owner'` member: that is an application trust assertion an adapter cannot originate. `IRMetadata.principal` is documented as relative to the hop that set it and never forwarded across `upstream`.

  Additive; no breaking changes. Existing adapters are unaffected and read as `'external'` until they declare a locality.

- e501444: Router: `unregister()` in-flight semantics (#117) and per-backend circuit-breaker policy (#128).

  **`unregister(name, { drain })`.** `unregister()` is not cancellation. A call already handed to the backend runs to its natural end (`execute()` resolves, a stream keeps yielding); no new request is routed to the name; the recovery timer is cancelled. The router now counts calls per backend (`BackendInfo.inFlight`), and `{ drain: true | timeoutMs }` returns a `Promise<UnregisterResult>` (`{ drained, inFlight }`) that settles when they finish. The backend is still removed synchronously. Without `drain` the signature and chaining are unchanged. To stop delivery (revocation), abort with the call's `AbortSignal`; only the transport can guarantee that.

  **`register(name, adapter, { circuitBreaker: { enabled?, threshold?, timeout? } })`.** Per-backend overrides of `enableCircuitBreaker` / `circuitBreakerThreshold` / `circuitBreakerTimeout`, which are now documented as defaults. Overrides survive `replace()` and `clone()`; `getBackendInfo()` reports the effective policy as `BackendInfo.circuitBreaker`. Invalid values (non-integer or non-positive threshold, negative timeout) throw `INVALID_PARAMETERS` before the backend is registered.

  Breaking changes:
  - **Late outcomes of an unregistered backend are no longer accounted.** Previously an in-flight call wrote its counters, latency and breaker verdict onto the detached state, where nothing could read them; a late failure could also open the breaker of a _different_ backend registered under the same name afterwards. It now does neither.
  - **`openCircuitBreaker(name, timeoutMs)` honours `timeoutMs` in full.** It used to rest for `min(timeoutMs, circuitBreakerTimeout)` because the elapsed-time check read only the router-wide timeout. A longer `timeoutMs` is no longer capped.
  - **`BackendInfo` has two new required fields** (`circuitBreaker`, `inFlight`). Code that constructs a `BackendInfo` by hand, or implements the `Router` interface, must add them; `Router.register` and `Router.unregister` gain the overloads above.

### Patch Changes

- 3a3c98b: Document `IRDecisionAnswer.confidence` precisely: distribution concentration `1 - H(p) / ln(n)`, not winning-option probability or accuracy; providers may report their own. Comment-only change.
- ce029c0: `DecisionOptions` (and so `DecideBatchOptions`) gains `images`, the images to consider alongside `state`.
- 5936850: Add `IRCapabilities.decisionsEmulated` (the backend answers `decide()` with a chat model through structured output, so answers have no calibrated probabilities) and `IRCapabilities.decisionsEmulatedTypes` (question types answered by emulation rather than natively, e.g. Tev1's `noul` and `score`).
- 07d9bc7: Add `IRCapabilities.decisionLimits.maxConcurrency` (how many decision requests a backend can usefully run at once) and the `'request-advisory'` warning category (a valid request likely to answer poorly, e.g. polar-word choice keys).
- af22382: Add the `capability-emulated` warning category: a backend or wrapper stood in for a capability the provider lacks (an LLM answering a typed decision), so the request was served but the answer lacks what a native backend provides.

## 0.6.0

### Minor Changes

- 22dc8ca: Add a typed-decision capability, sibling to chat and embeddings, plus a backend/frontend adapter pair for TypeSafe's Jev.

  A typed-decision request ("System One" models: TypeSafe's Jev, ConvAI's Laya) sends a state and a set of typed questions (`choice`/`score`/`noul`) and gets back typed answers with calibrated probabilities in a single forward pass -- no generated text, nothing to parse. This is not a chat variant: it has its own IR (`IRDecisionRequest`/`IRDecisionResponse` in `decisions.ts`, mirroring `embeddings.ts`), its own `Bridge.decide()`/`useDecision()` entry point, and its own capability flags (`IRCapabilities.decisions`/`decisionModels`).

  **Breaking-adjacent, but backward compatible for every existing implementer:** `BackendAdapter.fromIR`/`toIR`/`execute`/`executeStream` are now optional. A decision-only backend (like the new `TypeSafeBackendAdapter`) implements only `metadata` and `decide()` -- it is not forced to fake a chat capability it doesn't have. Every existing chat backend still implements all four; nothing changes for it. `Bridge`/`Router`/the SDK wrappers (`packages/wrapper`) and the CLI's `ollama run`/proxy server now check for chat support up front and throw a clear `UNSUPPORTED_FEATURE` error if a decision-only backend is used somewhere that requires chat, instead of a raw "not a function" crash.

  New: `TypeSafeBackendAdapter` (`packages/backend/src/providers/typesafe.ts`) calling Jev's real `/systemone` API, and `TypeSafeFrontendAdapter` (`packages/frontend/src/adapters/typesafe.ts`) translating `@typesafe-ai/sdk`-shaped `systemOne()` calls into the Decision IR -- deliberately not an implementation of the (chat-typed) `FrontendAdapter` interface, since a decision request isn't a chat request in a costume.

### Patch Changes

- 7cc27f9: Add `LayaFrontendAdapter`, translating `Router.predict()`/`Agent.system_one()`-shaped calls (ConvAI's Laya, a self-hosted typed-decision model) into the Decision IR.

  Frontend only, deliberately: Laya has no hosted API today -- confirmed, not assumed (no web-framework dependency in its `pyproject.toml`, and its only running instance is a quota-limited `ZeroGPU` demo Space, not something to build a production backend against). `LayaBackendAdapter` needs a new, separately-hosted Python wrapper service that doesn't exist yet; see `laya.ts`'s module comment for the exact contract that service should expose so the eventual backend adapter can be as thin as `TypeSafeBackendAdapter` is today.

  Along the way: `IRDecisionAnswer`'s `noul` variant gained an optional `confidence` field. Laya reports one (`max(p, 1-p)`); Jev's wire format doesn't -- it's optional rather than absent so a provider that has it isn't forced to throw it away, and `LayaFrontendAdapter` derives it when the upstream response doesn't supply one.

## 0.5.0

### Minor Changes

- c26ae12: Make `Router.isBackendAvailable()` public (#134).

  `isBackendAvailable(name)` was `private` while `isCircuitBreakerOpen(name)` was public, so a
  caller wanting to pre-flight "will this actually go where I asked?" could see the circuit half
  of the predicate but not the health half, and had to approximate the rest:

  ```ts
  // what was reachable                    // what routing actually asks
  !router.isCircuitBreakerOpen(name)       state.isHealthy && state.circuitBreakerState !== 'open'
  ```

  A backend that failed its last health check is unhealthy and will not be routed to even though
  its circuit is closed, so the approximation is wrong in exactly the case a caller cares about.

  The method is now public on the `Router` class and declared on the `Router` interface in
  `@johnhenry/aimatey-types`. Behaviour is unchanged — this only widens visibility.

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

## 0.4.0

### Minor Changes

- f8266bf: Let `IRProvenance` nest, so an adapter that fronts another Router can say what actually
  served the request (#110).

  ## One hop was all it could name

  `IRProvenance` was four flat optional fields -- `frontend`, `backend`, `middleware[]`,
  `router` -- with no slot holding another `IRProvenance`. That is enough for a request that
  begins and ends in one process, and not enough for one that crosses a device boundary.

  When a `BackendAdapter` fronts another aimatey instance -- a tunnel, a gateway, a
  self-hosted relay, two Bridges composed in one app, a test double wrapping a real `Router`
  -- the far side runs its _own_ Router and picks its _own_ backend. For
  `phone -> desktop -> llama-cpp` the phone had two things it could say, and both were wrong:

  | what the phone reports | what is lost                                                 |
  | ---------------------- | ------------------------------------------------------------ |
  | `backend: 'tunnel'`    | `llama-cpp` -- the model that actually ran                   |
  | `backend: 'llama-cpp'` | that another _device_ ran it -- a false claim about this one |

  The second is not merely lossy, it is untrue, and nothing in the type distinguished it from
  a phone that genuinely ran llama-cpp locally.

  ## Why the ambiguity matters

  Provenance is a privacy surface, not telemetry. A UI whose claim is that you are told when
  a reply came from somewhere other than your own device renders a chip from exactly this
  field. "Your own desktop" and "a third-party API" must not render the same -- and a field
  that cannot separate them makes an honest chip impossible to build, however careful the UI
  code is.

  ## What changed
  - **`IRProvenance.upstream?: IRProvenance`** -- provenance reported by the next hop, set
    only when `backend` is itself a proxy. The chain nests to whatever depth the request
    actually travelled.
  - **`withUpstreamProvenance(local, upstream)`**, exported from `@johnhenry/aimatey-types`
    -- attaches a far side beneath a proxy's own hop. It lives in the types package because
    `@johnhenry/aimatey-backend` depends on types and _not_ on core, so a proxying adapter
    can reach it.

  The helper exists to prevent the one-line version of the bug:

  ```ts
  // WRONG -- the far side's backend silently becomes this process's backend.
  metadata: { ...farResponse.metadata }

  // RIGHT -- this adapter names itself, and the far side nests beneath it.
  provenance: withUpstreamProvenance(
    { backend: this.metadata.name },
    farResponse.metadata.provenance
  )
  ```

  An `upstream` that is `undefined`, `{}`, or all-undefined is dropped rather than recorded.
  Adapters that report no provenance conventionally return `{}` rather than `undefined`, and
  an empty link would claim a hop exists while saying nothing about it -- stopping any
  consumer that walks the chain looking for the far end.

  ## The Bridge needed no behaviour change, which is worth stating explicitly

  `enrichResponse()` -> `resolveProvenance()` builds its result with `{ ...provenance, ... }`,
  so an `upstream` written by the backend is already carried through untouched; the bridge
  stamps its own `frontend` over the near hop and overwrites nothing beneath it. The change
  there is a doc comment recording that the spread is load-bearing, plus tests that fail if
  it stops being. A survey of every provenance reader in the monorepo found none that
  rebuilds the object field-by-field, which is the pattern that would have dropped the chain.

  The bridge could not build the chain itself in any case -- only the proxying adapter knows
  it forwarded.

  ## Compatibility

  Purely additive. `upstream` is optional, so every existing value stays valid and every
  existing reader keeps compiling. The four flat fields keep describing the **nearest** hop,
  which is already what their readers mean: `Bridge`'s `backendUsage` counter and its
  circuit-breaker narrowing both key off `provenance.backend` to decide which adapter to stop
  calling, and crediting or blaming a far-side backend this process cannot reach would be
  wrong. A consumer that wants the far end walks `upstream` to the last link.

  The IR stays plain JSON -- `ir.ts` still contains no `AbortSignal`, `Date`, `Map`, `Blob` or
  function type -- so a nested chain survives the wire that a proxy has to cross to produce
  one.

- 07842f9: Make `apiKey` optional on `BackendAdapterConfig`, and required on the adapters that use one (#104).

  ## A required credential with no consumer

  `BackendAdapterConfig.apiKey` was `readonly apiKey: string` -- required. AWS Bedrock
  authenticates with SigV4 from `awsAccessKeyId` / `awsSecretAccessKey` and reads
  `config.apiKey` **zero times**, so every Bedrock user had to invent a dummy string to satisfy
  a field the adapter ignores. Nothing in the type said it was inert, and a required credential
  field invites a caller to put a _real_ secret in it, on the reasonable assumption that it is
  required for a reason.

  ## The survey said Bedrock is not a special case

  The issue offered a contained fix (narrow `apiKey` to `never` on `AWSBedrockConfig`) and a
  real one (make it optional at the base), and said the choice depended on whether other
  adapters had the same shape. Grepping every adapter:

  **Never read `config.apiKey`, yet required one:**

  | adapter                    | config                                                  |
  | -------------------------- | ------------------------------------------------------- |
  | `AWSBedrockBackendAdapter` | `AWSBedrockConfig extends BackendAdapterConfig`         |
  | `OllamaBackendAdapter`     | takes `BackendAdapterConfig` directly                   |
  | model-runner backend       | `ModelRunnerBackendConfig extends BackendAdapterConfig` |

  **Read it only to paper over its inertness:**
  - `lmstudio.ts:68` -- `apiKey: config.apiKey || 'not-needed'`
  - `omniroute.ts:48` -- `apiKey: config.apiKey || 'not-needed'`

  **And a workaround already in the tree:**
  - `NodeLlamaCppConfig extends Partial<BackendAdapterConfig>` -- weakening _every_ field just
    to escape this one.

  Both of the local adapters also had `config: BackendAdapterConfig = {} as BackendAdapterConfig`
  in their factories: a cast that existed only because `{}` was not assignable.

  Three adapters ignoring it, two substituting a placeholder, and one resorting to `Partial<>`
  is not a Bedrock special case. Option 1.

  ## What changed
  - `BackendAdapterConfig.apiKey` is now `readonly apiKey?: string`.
  - New `ApiKeyBackendAdapterConfig = BackendAdapterConfig & { readonly apiKey: string }`,
    exported from `@johnhenry/aimatey-types`.
  - The 26 adapters that genuinely authenticate with a key now take
    `ApiKeyBackendAdapterConfig`, so they still refuse to be constructed without one. This is
    **not** a blanket weakening.
  - Bedrock, Ollama and the model runner keep the base config and no longer demand a key.
  - LM Studio and OmniRoute keep the base config on their _constructors_ -- a caller need not
    supply a key -- and annotate the config they hand to the OpenAI parent as the narrowed type,
    since they fill in `'not-needed'` themselves.
  - DeepSeek requires a key: it is a cloud provider documented as needing `DEEPSEEK_API_KEY`
    and inherits the actual read from `OpenAIBackendAdapter`.

  ## Compatibility

  Passing `apiKey` where it is no longer required is still valid, so existing callers -- including
  everyone currently passing a dummy string to Bedrock -- keep compiling. What changes is that
  `BackendAdapterConfig` is now assignable from objects without `apiKey`, so code that _reads_
  `config.apiKey` off the base type sees `string | undefined` and must narrow. That is the
  breaking edge, and on 0.x it makes this `minor`.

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

## 0.3.0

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

- 681fa2d: Remove the dead `MiddlewareOptions` and `MiddlewareWithMetadata` types (#63).

  Both were exported from `@johnhenry/aimatey-types` and referenced by nothing -
  two declarations, zero uses. All 16 factories in `@johnhenry/aimatey-middleware`
  return plain `Middleware` functions, and no registration path ever accepted a
  metadata wrapper, so neither type was usable even in principle.

  `MiddlewareOptions.supportsStreaming` was the reason to delete rather than keep.
  It read like the switch controlling whether a middleware ran on streaming
  requests - exactly the question #46 was about - while being inert, so it cost
  every reader the time to work out that it did nothing. It was also opt-**in**: a
  middleware would default to _not_ running on streams, which is the bug #46
  fixed, not a design anyone would want now. #50 added a doc comment saying the
  flag was decorative, which patched over the problem rather than resolving it.

  Nothing in the repository referenced either type; the `MiddlewareWithMetadata`
  builder they imply survives only in `specs/001-universal-ai-adapter/contracts/`,
  which declares its own copies and is unaffected. Removing an exported type is
  breaking in the strictest sense, hence `minor` (the breaking-change bump on a 0.x
  package) rather than `patch`.

  The `Middleware` / `StreamingMiddleware` function types and
  `bridge.use()` / `bridge.useStreaming()` are unchanged and remain the whole
  registration surface. `packages/aimatey-types/src/middleware.ts` now carries a
  note in place of the removed block, explaining why there is no metadata wrapper.

- eb8580b: Name middleware, so a failure says which one failed.

  `MiddlewareError.middlewareName` existed, was typed and documented, and never
  held a middleware name. The four sites that set it hardcoded the literal
  `'unknown'`; the two that actually wrap a middleware failure omitted it. A
  stack of eight middleware reported `Middleware execution failed: <message>`
  with no indication of which one broke - the one piece of provenance the wrapper
  exists to add was always either absent or a placeholder.

  The blocker was that `MiddlewareStack` entries carried no name, so naming
  middleware was the prerequisite.

  `use()` and `useStreaming()` - on both `MiddlewareStack` and `Bridge` - now
  take an optional second argument:

  ```ts
  bridge.use(createRetryMiddleware({ maxAttempts: 3 }), { name: 'retry' });
  ```

  and a failure reads:

  ```
  Middleware "retry" failed: connection reset
  ```

  The name is resolved at registration, in order:
  1. `options.name`;
  2. the function's own `.name` - free for `function rateLimit()` and for
     `const rateLimit = async (ctx, next) => ...`, and skipped when it carries no
     information (`middleware`, `handler`, `fn`, …);
  3. the registration position, `middleware[3]`.

  The position is the index across _both_ `use()` and `useStreaming()`, so the
  same middleware is named identically on the streaming and the non-streaming
  path. It is never `'unknown'`: a position is less useful than a name and far
  more useful than nothing. The four lock-guard errors now name the middleware
  being added or removed instead of claiming `'unknown'`, and report no name at
  all when the function is anonymous.

  Every middleware factory in `@johnhenry/aimatey-middleware` ends in
  `return async (context, next) => {…}`, which produces an anonymous function -
  so pass `{ name }` for anything built by one, or it can only be identified by
  position.

  **API addition, fully backward compatible.** The new parameter is optional;
  every existing `use(middleware)` and `useStreaming(middleware)` call keeps
  working unchanged, and `remove()`/`getMiddleware()` identity is unaffected.
  The only observable change is the wording of the failure message, which gained
  the middleware's name.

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

- 30629d4: Fix `MiddlewareContext.backend` and `.backendName` being documented but never populated.

  Both fields were declared and documented - "backend that will process (or processed) the
  request, available after routing decision" - and were `undefined` on every path, for every
  backend type. The bridge simply never set them.

  The cost is bigger than a missing field: **a middleware could not execute a turn of its
  own**, which rules out the whole class of middleware that needs a second pass - an agentic
  tool loop, retry with a modified request, failover. Middleware written against the
  documented type reads `context.backend` and guards with `if (!backend) …`; through a real
  `Bridge` that guard always fired. One consumer hit exactly this: the tool ran, the model
  never saw the result, and stripping the tool-call syntax left the user with an empty reply.
  Unit tests passed because a hand-built context had `backend` set, which is what the type
  invites. Middleware that merely _branches_ on `backendName` was hit more quietly - it took
  its fallback path every time, with no error.

  `Bridge` now populates both fields on all four paths (`chat`, `chatStream`, `executeIR`,
  `executeIRStream`), through new optional `backend` parameters on `createMiddlewareContext`
  and `createStreamingMiddlewareContext`.

  **Which backend they name.** The fields are seeded before the chain runs and narrowed once
  the routing decision resolves:
  - Before dispatch they are whatever the bridge is about to call. For a router-backed bridge
    that is the router, because the provider genuinely has not been chosen yet - and it is
    the useful value there, since executing through the router routes an extra turn the same
    way the original request was routed.
  - After a response comes back they are narrowed to the backend that actually served it,
    read from the response provenance the backend reports, with `backend` resolved through
    the router's registry so `backendName` always equals `backend.metadata.name`. On the
    streaming path the narrowing happens off the `start` chunk, early enough that the
    response phase of every middleware sees it.

  That is what "available after routing decision" describes, and it means a follow-up turn
  taken after `next()` goes to the backend that just answered - usually what a follow-up
  wants. To re-route deliberately, execute through `bridge.getRouter()` instead. Narrowing is
  driven from the bridge's innermost dispatch, so a middleware that calls `next()` more than
  once sees the value for its most recent dispatch rather than a stale one.

  Predicting the selected backend _before_ dispatch was considered and rejected: `Router`
  has no access to the middleware context (`BackendAdapter.execute()` takes only a request),
  and calling `Router.selectBackend()` up front would advance round-robin and re-roll random
  selection, so the context could name a backend other than the one that answered. Naming
  the router until the answer is known is honest; guessing is not.

  `backend` and `backendName` are no longer `readonly` on `MiddlewareContext`, since they are
  refined in place as the decision resolves. Dropping `readonly` does not affect assignability,
  so no existing implementation of the interface breaks.

  `createFailoverMiddleware()` in `@johnhenry/aimatey-patterns` is **not** affected: it takes
  its fallback adapters through `FailoverConfig.fallbacks` and never reads `context.backend`.
  It was already working, and keeps working.

- 582a4e5: Router: `clone()` keeps translation mappings, stats and circuit-breaker state (#58)

  `Router.clone()` copied `modelMapping`, `modelPatterns` and `fallbackChain` but
  not `modelTranslationMapping` or `backendTranslationMappings` — exactly the
  configuration that makes cross-provider fallback produce a valid request. A
  cloned router would fall back to a backend and send it a model name it had
  never heard of. Both are now copied, as independent maps.

  `clone()` also re-`register`ed each adapter, so every backend started fresh:
  request counts, latency samples and `totalCost` zeroed, and any **open circuit
  breaker silently closed**. Since `clone({ … })` reads like "same router,
  different config", cloning to change one option quietly re-armed a backend the
  breaker had just taken out of rotation.

  A clone is now documented, and implemented, as _this router with different
  settings_. It inherits:
  - **Routing configuration** — backend registrations in the same order, sharing
    the same adapter instances, plus the fallback chain, model mappings, model
    patterns, and the global and per-backend model translation mappings.
  - **Routing state** — the round-robin cursor, so a clone continues the rotation
    rather than restarting it.
  - **Accounting** — router-level and per-backend request counts, latency samples
    and `totalCost`, on the same reasoning as `replace()`: a cumulative record of
    traffic really sent and money really spent, which a configuration change does
    not un-spend.
  - **Health verdict** — `isHealthy`, `lastHealthCheck`, `consecutiveFailures`
    and the circuit-breaker state.

  That last point is where `clone()` deliberately differs from `replace()`, which
  _resets_ the health verdict. Both follow the same underlying rule: a health
  verdict survives exactly as long as the thing it judged. `replace()` swaps in a
  different adapter, so the verdict is stale by construction. `clone()` carries
  the _same adapter instances_ across, so an open circuit is still an accurate
  statement about them — and silently re-arming a backend the breaker had just
  removed, merely because the caller cloned to change an unrelated setting, is
  the more dangerous default.

  One exception: a clone that turns the circuit breaker **off** starts with every
  circuit closed. Nothing in such a router calls the breaker, so an inherited open
  circuit would never move back to half-open and the backend would be unroutable
  forever.

  Callers who want a genuinely fresh slate can follow the clone with
  `resetStats()` and `resetCircuitBreaker()`.

  Tests: `tests/unit/router-clone.test.ts` (16 cases).

## 0.2.0

### Minor Changes

- 213b23e: Make a registered router backend reconfigurable: add `Router.replace()` and stop `unregister()`
  from refusing the default or the last backend.

  There was previously no way to change a backend's configuration once it was registered. The common
  case is a rotated API key: `register()` rejected a name that already existed, and `unregister()`
  refused to remove the default backend or the last remaining one, so both doors were closed at once.
  A single-backend router — the most common shape — was stuck with whatever adapter it was built with.

  **New: `Router.replace(name, adapter)`** (added to the `Router` interface in
  `@johnhenry/aimatey-types` and implemented in `@johnhenry/aimatey-core`)

  ```ts
  router.replace('openai', new OpenAIBackendAdapter({ apiKey: rotatedKey }));
  ```

  Swaps the adapter behind an existing name and keeps everything that refers to that backend _by
  name_: registration order, the fallback chain, model mappings, model patterns, and
  backend-specific translation mappings. An unregister/register round trip loses all of that, which
  is why it is not a substitute.

  `register()` deliberately stays strict rather than becoming an upsert — a duplicate name is almost
  always a double-initialization bug, and silently swapping the adapter would hide it. `replace()`
  correspondingly throws `ROUTING_FAILED` for a name that is _not_ registered; callers who want
  upsert semantics can write `router.has(n) ? router.replace(n, a) : router.register(n, a)`.

  State handling across a `replace()` is split deliberately:
  - **Carried over** — `totalRequests`, `successfulRequests`, `failedRequests`, `latencies`,
    `totalCost`. These are a cumulative accounting record of traffic sent to this logical backend.
    Zeroing `totalCost` on a credential change would silently corrupt spend tracking.
  - **Reset** — `isHealthy`, `circuitBreakerState`, `consecutiveFailures`, `circuitOpenedAt`,
    `lastHealthCheck`. These are a live judgement about a configuration that no longer exists.
    Keeping them would defeat the motivating use case: an expired key trips the circuit breaker, and
    a breaker left open would keep refusing the _new_, working key until `circuitBreakerTimeout`
    elapsed — or fail every request outright if this is the only backend.

  Follow `replace()` with `resetStats()` for a fully clean slate.

  **Changed: `Router.unregister()`**
  - The "cannot unregister last backend" guard is gone. Zero backends is a legitimate transient state
    — it is also the state of a freshly constructed `new Router()`, so the guard was not upholding an
    invariant that otherwise held. An app whose only provider was just disconnected is in exactly that
    state, and it now surfaces as a routing error on the next request rather than as a failure to
    remove the backend.
  - Unregistering the backend named by `config.defaultBackend` no longer throws. `defaultBackend` is
    cleared instead, and a `routing-config-changed` warning is emitted through
    `RouterConfig.onWarning` so the change is not silent.
  - Unregistering now also prunes every routing rule that named the removed backend: fallback-chain
    entries, model mappings, model patterns, and its backend-specific translation mapping. These were
    previously left dangling, violating the invariant that each `setFallbackChain` /
    `setModelMapping` / `setModelPatterns` / `setBackendTranslationMapping` call validates — and a
    later `register()` of a _different_ adapter under the same name silently inherited the removed
    backend's routing rules and translation mappings.
  - Unregistering a name that is not registered still throws `ROUTING_FAILED`.

  **Also new:** the `routing-config-changed` `WarningCategory` in `@johnhenry/aimatey-types`, for
  warnings about the router rewriting its own configuration (there is no request to attach these to,
  so `onWarning` is the only channel).

  Compatibility: removing a thrown error is not a breaking change for correct callers, but code that
  relied on `unregister()` throwing for the default or last backend will now see it succeed. Adding
  `replace()` to the `Router` interface is a breaking change only for third-party classes that
  `implement Router` directly.

### Patch Changes

- 6e79fa1: Fix `RequestOptions.backend` being silently ignored, so a request that explicitly asks for
  one provider is no longer served by another.

  `Router` reads its explicit-routing decision from `request.metadata.custom.backend`, but
  `Bridge.enrichRequest()` only ever merged `options.metadata` into that object - it never
  read `options.backend`. The documented per-request override was therefore inert on every
  path (`chat`, `chatStream`, `executeIR`, `executeIRStream`), while the undocumented
  `metadata.custom.backend` was the only mechanism that actually worked. A request asking
  for `{ backend: 'expensive' }` was answered by the router's `defaultBackend` with no error
  and no warning.

  `enrichRequest()` now folds `options.backend` into `metadata.custom.backend`. It is
  applied after `options.metadata`, so the typed, first-class option is authoritative over
  both a `metadata.custom.backend` already on the request and an untyped `backend` key
  passed through `options.metadata`. Omitting `options.backend` leaves an existing
  `metadata.custom.backend` untouched, so the pre-existing channel keeps working.

  **Unregistered backend names now fail fast.** `Router.selectBackend()` treats an
  unavailable preference as "fall through to strategy selection", which means a typo like
  `{ backend: 'antropic' }` also routed elsewhere in silence. For an explicit override that
  is the wrong behaviour, so the bridge now rejects a name the router has never had
  registered with an `AdapterError` carrying `ErrorCode.ROUTING_FAILED`, before any work is
  done. This is scoped deliberately:
  - Only _unregistered_ names are rejected. A backend that is registered but currently
    unhealthy or has an open circuit breaker is still handled by the router's fallback -
    that is what fallback is for.
  - Only the `options.backend` channel is affected. It was previously inert, so nothing can
    depend on its old behaviour. The lenient `metadata.custom.backend` channel is unchanged,
    to avoid breaking callers that rely on it under a non-`explicit` routing strategy.
  - On a bridge whose backend is a single adapter rather than a router there is no routing
    to override, so the option stays inert rather than throwing.

  Also documents the contract on `RequestOptions.backend`, and adds the previously
  undocumented `options` parameter of `chat()` / `chatStream()` to the Bridge API reference.

- 0ac4957: Fix middleware being silently skipped on every streaming request.

  `MiddlewareStack` kept two separate registries - `middleware` and
  `streamingMiddleware` - and `executeStream()` early-returned the backend stream
  whenever `streamingMiddleware` was empty. `Bridge.use()` only ever wrote to
  `middleware`, and `MiddlewareStack` was `private` on the Bridge, so
  `streamingMiddleware` was _always_ empty through the public API. Every
  middleware registered with `bridge.use()` - retry, caching, logging, telemetry,
  cost tracking, validation, security - ran for `chat()` and did nothing at all
  for `chatStream()`, while `getMiddleware()` kept reporting it as registered. For
  a chat app, where streaming is the normal path, that meant PII redaction and
  prompt-injection detection quietly never ran.

  **`bridge.use()` now runs on both paths.** The stack keeps one ordered
  registry and adapts each `Middleware` onto the stream via a new exported
  `adaptMiddlewareToStreaming()`, preserving the onion shape:
  - the request phase (before `await next()`) runs before the backend is called;
  - chunks pass straight through - no buffering, no added latency;
  - the response phase (after `await next()`) runs once the stream has been
    consumed, against a real `IRChatResponse` assembled from the delivered chunks,
    so logging, telemetry, cost tracking, caching and conversation history see
    genuine content, usage and finish reason rather than a stub.

  **Request rewrites now reach the backend.** `Bridge` called the backend with the
  request it had captured before the chain ran, so a middleware that reassigned
  `context.request` - `createValidationMiddleware`'s PII redaction and
  sanitization, `createTransformMiddleware`, `createSecurityMiddleware`,
  `createConversationHistoryMiddleware` - had its rewrite thrown away on _both_
  paths. `chat()`, `chatStream()`, `executeIR()` and `executeIRStream()` now read
  `context.request` when they call the backend.

  **New: `bridge.useStreaming(mw)`** for stream-native middleware that transforms
  chunks directly, plus `removeStreamingMiddleware()` and
  `getStreamingMiddleware()`. `createStreamingCostTrackingMiddleware()` -
  previously unreachable through `Bridge` at all - can now be registered.
  `use()` and `useStreaming()` registrations interleave in registration order.

  **Documented limitations of the adapted path** (a middleware that needs the
  assembled response cannot behave identically on a stream, and this does not
  pretend otherwise):
  - The chunks have already reached the consumer when the response phase runs, so
    **modifications a middleware makes to the assembled response are dropped**.
    The response is explicitly marked: `metadata.custom.assembledFromStream` is
    `true` and an `info`-severity `capability-unsupported` `IRWarning` states the
    drift. Use `useStreaming()` to change what the consumer sees.
  - Errors thrown _after_ `next()` surface while the consumer iterates the stream,
    not from the `chatStream()` call. Errors thrown _before_ `next()` propagate
    from `chatStream()` exactly as they do from `chat()`.
  - A middleware that short-circuits without calling `next()` (a cache hit) has
    its response replayed as a synthetic stream, with a `capability-unsupported`
    warning on the start chunk noting the chunk boundaries are synthetic.
  - A partially delivered stream cannot be restarted: a second `next()` call
    throws a `MiddlewareError` rather than silently advancing the chain.
  - A consumer that abandons the stream still runs the response phase, with a
    partial response whose `finishReason` is `cancelled`.

  `MiddlewareOptions.supportsStreaming` was left unused. It belongs to a
  `MiddlewareWithMetadata` builder that does not exist anywhere in the repo, and
  it is an opt-_in_ boolean - which would mean middleware defaults to being
  skipped on streams, the very bug being fixed. The opt-in that is actually
  needed is the opposite one, chunk-level control, and the `StreamingMiddleware`
  type plus `useStreaming()` already express it. The field's doc comment now says
  so.

  (#46)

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

> Previously published as `ai.matey.types`, last unscoped version `0.5.1`.

## 0.5.1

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

## 0.5.0

### Minor Changes

- b69566f: Add `responseFormat` to the IR request for per-provider structured/schema-constrained
  output. `IRChatRequest.responseFormat` (`{ type: 'json_schema', schema, strict? }`) reuses
  the existing `JSONSchema` type. OpenAI, Anthropic, Gemini, and their OpenAI-compatible
  inheritors (Groq, DeepSeek, Inception, Moonshot, NVIDIA, LM Studio, SambaNova) map it to
  their native structured-output mechanism; all other backends emulate it via prompt
  injection and best-effort JSON extraction. `IRCapabilities.structuredOutput` and
  `response.metadata.custom.responseFormatEnforced` let callers tell which path was used.
  (#16)

## 0.4.0

### Minor Changes

- 7b80cb3: Multimodal attachment content types in the IR: `AudioContent`, `DocumentContent`, and
  `VideoContent` join the `MessageContent` union, with provider mappings for OpenAI
  (`input_audio` for base64 audio; text fallbacks elsewhere), Anthropic (native `document`
  blocks), and Gemini (`inline_data`/`file_data` parts). The Chrome AI backend now supports the
  Chrome 138+ API surface (`create()`/`availability()`/`params()`) alongside the legacy Chrome
  129-137 methods (`createTextSession()`/`capabilities()`), detected at runtime. (#10)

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

- 78731bb: Router emits `model-substituted` warnings (metadata + new `RouterConfig.onWarning` callback) when
  hybrid translation falls back to a backend default model. http.core gains a framework-agnostic
  `GenericRateLimiter`; `RouteMatcher.match()` accepts any structurally-compatible request.
- b7e2312: Tool-calling helpers (`extractToolCalls`, `createToolResultMessage`, `validateToolArgs`, ...)
  and an agentic loop: `bridge.runTools({ prompt, tools })` executes model-requested tools and
  feeds results back until completion. `bridge.executeIR()` exposes the IR pipeline directly.

### Patch Changes

- e7df1d0: Remove vestigial `aimatey-backend` runtime dependency from `aimatey-frontend` (frontend adapters
  never imported it). Document `StreamToolUseChunk` delta semantics and add an optional `index` field
  identifying the tool call's position within the assistant message.
