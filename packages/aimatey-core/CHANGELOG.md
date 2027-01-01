# @johnhenry/aimatey-core

## 0.19.0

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

- 3b6d948: The examples in the comments and readmes name current models instead of retired ones, such as `claude-3-5-sonnet-20241022` and `gpt-4` (#638). Nothing else changes.
- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [9616f7c]
- Updated dependencies [694c2d3]
- Updated dependencies [642857c]
  - @johnhenry/aimatey-utils@0.18.0
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-errors@0.8.1

## 0.18.0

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

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1

## 0.17.0

### Minor Changes

- 61353bf: `Router`: a plain `TimeoutError` of a backend, as `AbortSignal.timeout()` makes it, is now a retryable `PROVIDER_TIMEOUT`, as in `Bridge` (#626).

  This is for backends of your own that throw such an error; those of this library already made a `PROVIDER_TIMEOUT`. A retry middleware now tries again, and the HTTP handlers answer with 504. If you call a `Router` directly and look for `error.name === 'TimeoutError'`, look for `error.code === 'PROVIDER_TIMEOUT'` instead. The end of a signal that you pass yourself, and what `countAsFailure` gets, do not change.

### Patch Changes

- 6edca15: `parseRetryAfter()` ignores a number that is too large, which was `Infinity`. The `PROVIDER_TIMEOUT` that `Bridge` and `Router` make of a plain `TimeoutError` keeps that error as its `cause`.
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.16.0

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

- f6fd492: The `timeout` of a `Bridge`, and that of a single call, now work (#613). They were documented, but had no effect.

  It limits the whole call of `chat()` and `executeIR()`: all retries, all backends of a router, and the middleware. For `chatStream()` and `executeIRStream()` it is the time until the first chunk. The call then fails with a retryable `PROVIDER_TIMEOUT`, also when the backend ignores the signal, or when the time passes between two retries: the error of the last try is then its `cause`. `CoreHTTPHandler`, and with it the handlers of `@johnhenry/aimatey-http`, answers a request without a stream with 504. The `timeout` of a call replaces that of the bridge, and `0` is no limit. `embed()` and `decide()` do not use it.

  **If you set `timeout` today**, calls that take longer now fail. Raise it or remove it if you have long answers. Without it there is no limit, as before: the documented default of 30 seconds never worked and is gone, so `getConfig().timeout` is `undefined`.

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

- 6854b74: An answer with the finish reason `error` is a failure for the `Router`, as it already was in a stream (#383).
  - `chat()` and `execute()` go to the next backend, and the circuit breaker counts a failure. Before, the caller got the unfinished answer and the breaker counted a success.
  - If no backend answers in full, the caller still gets the last such answer, with its text so far. So with one backend, or with `fallbackStrategy: 'none'`, only the statistics and the breaker change.
  - `dispatchParallel()` takes another answer when there is one. When all fail, its error has the answers in `backendErrors[i].irState.response`.
  - An answer with `cancelled` is not a failure.

  The provider may charge for the unfinished answer and for that of the next backend. To keep the old behavior, set `fallbackStrategy: 'none'`.

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.15.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.14.2

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0

## 0.14.1

### Patch Changes

- e6c380d: A `bridge.chat()` that the caller cancels no longer counts as a failure in `getStats()` of the bridge and of the router (#565). It counts as successful, as a cancelled stream does. The circuit breaker already left cancelled requests out. The promise still rejects, and the bridge still sends `REQUEST_ERROR`. A deadline, `AbortSignal.timeout()`, counts as a failure as before, now also in the totals of the router for a stream.
- 3e151fc: `runTools()`, and `Chat` with `autoExecuteTools`, name the toolset of a call in its result, as Anthropic asks for with its computer and browser tools (#564). For a loop of your own, `createToolResultMessage(results, extractToolCalls(response))` does the same.
- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0

## 0.14.0

### Minor Changes

- 87117e4: Two more failures of a stream give `stream:error` and count as failed requests (#542). Both counted as a success, with `stream:complete`:
  - A backend, or a middleware for streams, that throws after the first text, with the OpenAI, Anthropic, Mistral and Ollama frontends.
  - A deadline that passes, `signal: AbortSignal.timeout(ms)`. The client now gets the error of the stream too, where the stream just ended before. A request that the caller cancels is still no failure.

  A `baseURL` that is no URL is `retryable: false` in the error of a stream.

### Patch Changes

- 56ea99e: `MistralFrontendAdapter` takes a message whose `content` is `null` or missing as one without text, like `OpenAIFrontendAdapter`; the provider then decides (#543). A part of `content` that is no object, and an `image_url` or `document_url` without a URL, throw an `AdapterConversionError` that names the field. With `aimatey proxy --format mistral` that is a 400; all of these were a 500.

  When a backend throws a text and no `Error`, the bridge no longer says that a middleware failed.

- a29310a: A stream whose deadline (`signal: AbortSignal.timeout(ms)`) passes always ends with an error for the client, also when the backend just ends or goes on. A timeout that a backend throws as it is counts as `PROVIDER_TIMEOUT` in `stream:error` and in the statistics.

  The cost tracking middleware does not take `gpt-35-turbo`, Azure's name for GPT-3.5, for a new model.

- Updated dependencies [016b544]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-utils@0.12.1

## 0.13.0

### Minor Changes

- 28d1ba4: The numbers of the prompt cache reach clients in the other formats, in answers and at the end of streams (#524): OpenAI's `usage.prompt_tokens_details` has `cached_tokens` and `cache_write_tokens`, Mistral's has `cached_tokens`, and Gemini's `usageMetadata` has `cachedContentTokenCount`. They are there only when the backend gave such numbers, as the Anthropic one does.

  `totalUsage` of `createChat()` and of `runTools()` adds them up in `details`. The new `addUsage()` and `cachedTokens()` in aimatey-utils do this. `chat.totalUsage` is now a new object after each request; one that you kept no longer changes.

- e62fbd1: A bridge notices when a stream fails with an `error` chunk, which is how backends report it (#537).
  - It emits `stream:error`, with the error, and not `stream:complete`. `getStats()` counts the request as failed, with its code in `errorBreakdown`. Before, it was a success, unless the frontend threw the error. **Your count of failed requests can go up.**
  - Middleware from `use()` gets the error from `next()`, also when the stream breaks after its first text. Before, it got the part as an answer with `finishReason: 'stop'`, and the caching middleware stored it.

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.12.1

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.12.0

### Minor Changes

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

### Patch Changes

- 607e327: Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

  In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

  `@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

  Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

  `Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.11.2

### Patch Changes

- 92e3594: With `fallbackStrategy: 'custom'`, `Router.execute()` translates the model for the backend that `customFallback` returns, as `executeStream()` and the other strategies do (#474). Before, that backend got the model name of the first one. With `modelTranslation: { strategy: 'none' }` the name is still passed on as it is.

## 0.11.1

### Patch Changes

- 6e4d614: `Router` with `fallbackStrategy: 'parallel'`: when every backend fails, the error now also has the failure of the first backend, in `backendErrors`, in `attemptedBackends` and as `cause`. Before, a first backend with a retryable error and a fallback with a permanent one gave an error that said a retry cannot help. When a fallback is cut off, by the caller's abort signal or by `unregister(name, { abort: true })`, the request ends with that abort error and is not retried.

  If you use the retry middleware in front of a router, expect more calls to the backends than before: since the fix for #420, a retryable error is also retried for a router with a single backend, and `throwBeforeFirstChunk` reports `isRetryable: true` for such an error, with a router and without one.

- fd42029: A retryable error of a backend stays retryable behind a `Router`. The retry middleware did not retry it for streams, or with only one backend: the router's error chunk and its "All fallback backends failed" error did not say that a retry can help. The `RouterError` now also has the error of the backend as `cause` and in `backendErrors` (#420).
- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.11.0

### Minor Changes

- 91e1952: The router no longer counts a request without a cost estimate as free (`trackCost: true`).
  - `cost-optimized` chooses among the backends with a known cost first. A backend that has answered requests, but none with a known cost, comes after them. Before, it counted as 0 and got all requests. A backend without requests is still tried first.
  - `totalCost` and `averageCost` of the backend statistics are `undefined`, not 0, when no answered request had a known cost. `averageCost` is the average of the successful requests with a known cost. Before, failed requests and requests without an estimate counted as 0.
  - The metric `ai_matey_backend_cost_usd_total` has no sample for a backend when its cost is unknown or not tracked. Before, it was 0.
  - `estimateCost()` of the Ollama adapter returns 0, not `null`, so a local Ollama still comes first.

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-types@0.13.1

## 0.10.1

### Patch Changes

- 2d5e955: The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

  New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.

- Updated dependencies [2d5e955]
  - @johnhenry/aimatey-utils@0.8.1

## 0.10.0

### Minor Changes

- c6ac2ed: A client that leaves is not counted as a failure of the backend (#358). When the caller cancels a request with its own `AbortSignal`, the `Router` no longer counts a failure toward the circuit breaker and no longer tries another backend, for `execute()`, `executeStream()`, `embed()` and `decide()`. In the backend statistics it is a request without fault, as an abandoned stream already was. The `Bridge` does not repeat a cancelled request with `retries` either, and stops waiting for the next try.
  - Timeouts and connections closed by the provider still count as failures. So does a cancel whose reason is named `TimeoutError`, such as a deadline that the caller set with `AbortSignal.timeout()`; use `AbortSignal.any([client, AbortSignal.timeout(ms)])` to combine the two. Every other cancel does not count. No other backend is tried after a deadline, because the signal stays aborted.
  - `dispatchParallel()`: a backend that is cancelled because another one answered first is not counted as a failure either. One that exceeds `timeout` still is, and its signal now has a `TimeoutError` as the reason.

### Patch Changes

- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.9.1

### Patch Changes

- 459f31b: `new Bridge(frontend, backend, config)` throws a `ValidationError` when `config` is an array (middleware passed there was silently ignored; use `bridge.use`). `BridgeEventData` now lets a listener read `request`, `response` and `error` without narrowing by cast.
- 459f31b: Retry middleware now retries a streaming request that fails before delivering content (the stream throws, or sends an `error` chunk); calling `next()` again no longer throws in that case. Once content has been delivered it does not attempt a retry. A stream that fails this early now rejects `next()` for every middleware, including when the failure is an `error` chunk.
- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4

## 0.9.0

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

### Patch Changes

- 3945d75: `generateObject` and `streamObject` accept `messages` as an alternative to `prompt`, so instructions and untrusted content can stay in separate messages (and multi-part content can be sent). Pass exactly one of the two: both or neither is a type error and a `ValidationError` (`INVALID_REQUEST`) at runtime, as are an empty `messages` array and a non-string `prompt`. `prompt` behaves as before.

  With `messages`, the caller's messages are sent in order and never rewritten; the schema still travels as a forced tool call, so a caller's own `system` message is untouched. The retry correction is sent as one extra `user` message after the caller's (with `prompt` it is still appended to the prompt text). `RepairPromptContext` gains `messages`; its `prompt` is the last user message's text when the call was made with `messages`.

  `GenerateObjectOptions` and `StreamObjectOptions` are now type aliases (base options intersected with `ObjectGenerationInput`) rather than interfaces, so they can no longer be the target of `interface X extends ...`; use the new `GenerateObjectBaseOptions` / `StreamObjectBaseOptions` for that. `bridge.generateObject()` / `bridge.streamObject()` pick the change up through `@johnhenry/aimatey-utils`.

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.8.0

### Minor Changes

- 211dc02: `runTools` takes a `protocol` option (`'native'` by default, or a `ToolProtocol` object or a registered name). A protocol shapes the request and reads the reply; the loop keeps argument validation, the gate, `maxIterations`, `parallelToolCalls` and step reporting for every protocol. Adds `ToolProtocol` types, `registerToolProtocol`, and `RunToolsStep.protocol`. No behavior change for existing callers.

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.7.0

### Minor Changes

- 2c26308: A streamed request that fails before anything was produced now gets a real HTTP error response instead of a `200` stream that carries an error frame:
  - New `RequestOptions.throwBeforeFirstChunk` for `Bridge.chatStream()`: when the backend throws before its first chunk, or its first chunk is an IR `error` chunk, the call throws that error (code and status kept), as `chat()` does, instead of yielding the frontend's in-band error frame. Off by default, so direct `chatStream()` callers see no change. Failures after the first chunk are error frames either way.
  - The HTTP request handler (Node, Express, Fastify, Koa, Hono, Deno) turns it on and waits for the first chunk before starting the stream, so a rate limit, bad key or unknown model is answered with its status (429, 401, ...) and the API's error body. The official SDKs then raise their typed errors (`RateLimitError` in `openai` and `@anthropic-ai/sdk`, `ApiError` with `status` in `@google/genai`, `ResponseError` with `status_code` in `ollama`).

### Patch Changes

- 2c26308: `Router.dispatchParallel()` now translates the model for each backend it dispatches to (backend-specific mapping, global mapping, patterns, default), as `dispatch()` and streaming already did, instead of sending every backend the caller's model name. The `'custom'` strategy now calls `customAggregator` with every successful leg and returns its answer (it may be async); it fails fast when no aggregator is given, and `allResponses` is filled for `'custom'` as for `'all'`.
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.6.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-utils@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.6.0

### Minor Changes

- 291c3a5: `Bridge` now calls `BackendAdapter.cancel(requestId)` when the request's `AbortSignal` aborts during `chat`, `chatStream`, `executeIR` or `executeIRStream` (#121). `Router.embed()` and `Router.decide()` judge a backend by `discoverCapabilities()` when it has one, cached per adapter for `capabilityCacheDuration`, refreshed by a passing `checkHealth()`, falling back to static `metadata.capabilities` when discovery fails (#127). Adapters without either method behave exactly as before.
- bb94242: Circuit breaker shape (#173, follow-up to #128).

  **Failure window.** `circuitBreaker.window` (ms; per backend via `register()`, or `RouterConfig.circuitBreakerWindow`) makes the breaker open when `threshold` failures occur _within_ the window, whatever succeeded in between. Left unset it is exactly the old behaviour: `threshold` consecutive failures with no notion of time. A failed half-open probe reopens a windowed breaker immediately.

  **Warm-up tolerance.** New `ErrorCode.MODEL_LOADING` (provider category, retryable): "this backend is warming up". The default `countAsFailure` predicate does not count it toward the breaker (it still shows in `failedRequests`). `circuitBreaker.countAsFailure?: (error) => boolean` replaces the default per backend; it receives the thrown value, or the `{ code, message }` of an in-band stream error chunk, and a throwing predicate counts the failure.

  **Adapter-declared policy.** `AdapterMetadata.circuitBreaker?: { threshold?, timeout?, window?, countAsFailure? }` is the adapter's recommendation, resolved per field as `register()` option > adapter metadata > `RouterConfig`, and reported in `BackendInfo.circuitBreaker.source`. `enabled` is deliberately not adapter-settable. Invalid values throw `INVALID_PARAMETERS` from `register()`/`replace()`/the constructor.

  Breaking changes:
  - `BackendInfo.circuitBreaker` (`EffectiveCircuitBreakerPolicy`) gains `window`, `countAsFailure` and `source`; code that builds one by hand must add them.
  - A backend reporting `MODEL_LOADING` no longer counts toward the breaker. Nothing in the library reported it before, so only adapters that opt in are affected.

  **`unregister(name, { abort: true })`** (#174, option 3 of #117). The router now gives each call its own `AbortController`, linked to the caller's signal (so adapters receive a derived signal rather than the caller's own), and `abort: true` aborts every call in flight on that backend (chat, stream, embed, decide), calls `adapter.cancel?.(requestId, reason)` once for each, and hands the caller an `AbortError` without failing over. Can be combined with `drain`. Without `abort` nothing changes. `cancel()` is sent for revocation only, not for a caller's own abort.

- ce029c0: `Bridge.decide()` and `decideBatch()` accept `options.images` and put them on the `IRDecisionRequest`; a backend without `decisionImages` still rejects them at validation. The decision wrappers (`createTypeSafeClient`, `createDecide`, `createDecisionModel`) no longer refuse image requests when the Bridge's frontend differs from the wrapper's, and the `decide` CLI passes `--image` through the option instead of a middleware.
- e853983: Add `Bridge.decideFrom(request, options?)`, the decision counterpart of `chat()`: it runs `frontend.decisionToIR()`, the decision middleware, `backend.decide()` and `frontend.decisionFromIR()`, so a TypeSafe- or Laya-shaped call returns the same shape. It throws `UNSUPPORTED_FEATURE` if the frontend lacks the decision hooks or the backend cannot decide. `Bridge.decide()` is unchanged (IR in, IR out). `chat()` and `chatStream()` now throw `UNSUPPORTED_FEATURE` for a frontend with no chat conversion instead of calling an absent method.
- 07d9bc7: Decisions phase 3a. `Router.decide(request, signal?)` mirrors `embed()`: decision-capable backends tried in fallback-chain order with circuit breaking, per-backend latency/cost stats and `fallbackStrategy` handling; a backend whose `decisionTypes`, `decisionLimits` or `decisionImages` cannot serve the request is skipped (reported through `onWarning`) rather than failed, and `parameters.model` deprioritizes backends whose `decisionModels` lack it. A `Router` now satisfies `supportsDecisions`, so `new Bridge(frontend, router).decide()` works. `Bridge.decideBatch(states, questions, { concurrency, onProgress, onError })` answers many states in input order with bounded concurrency (default: the backend's `decisionLimits.maxConcurrency`, else 4). `Bridge.decide()`/`decideFrom()` now run `validateDecisionRequest` before the middleware chain (throwing `ValidationError`) and `validateDecisionResponse` on the result, merging both sets of warnings into `metadata.warnings`. Chat routing (`selectBackend`, chat fallbacks) no longer picks backends with no chat support, so decision-only backends are never selected for chat.
- cee0de7: `Bridge.runTools` gains tool-call gating: a `gate` option (`{ action: 'allow' | 'deny' | 'review' }` per call), `onReview` for human-in-the-loop approval and `maxDenials` to end the loop with `status: 'max-denials'`. The result now carries `status` and `denials`. New `createDecisionGate(backend, config?)` approves, denies or flags tool calls from a decision model's P(true) (default thresholds 0.8 / 0.3, with the decision response attached for auditing), and `createDecisionTool(backend, questions)` exposes a decision model to a chat agent as a `ToolDefinition`.
- 88ce5c7: The IR is documented as JSON, and media content can name a payload by a transport-resolved reference.

  **JSON (#118).** New `JsonValue`, `JsonObject` and `JsonPrimitive` types, and the contract that the IR's free-form bags (`metadata.custom`, `parameters.custom`, tool `input`, warning `details`, `raw`) are JSON-valued, with `undefined` meaning absent everywhere. The bags stay typed `unknown` in this release: tightening them would reject every caller that stores a class instance or an optional `undefined` property. `findNonJsonValues()`, `isJsonSerializable()` and `assertJsonSerializable()` (utils) give a transport one shared answer, with the path of each offender, and are the migration path to typing the bags `JsonValue` at the next major.

  **Blob references (#122) -- breaking for exhaustive consumers.** `ImageContent`, `AudioContent`, `DocumentContent` and `VideoContent` `source` gains a third member, `BlobRefSource` (`{ type: 'ref'; ref: string; mediaType?: string; bytes?: number }`). Code that narrows `source` with `type === 'url' ? ... : source.data` no longer type-checks; handle or reject the `ref` case (`requireResolvedContent()` / `mediaSourceToUrl()` in utils do this in one call). The contract: the transport that minted a handle resolves it before the request reaches a backend; anything that cannot resolve one refuses it with `UNSUPPORTED_FEATURE` -- never drops it, never sends it to a provider, never fetches it. `Bridge` and `Router` enforce it after request middleware (`assertNoUnresolvedBlobRefs()`), `Router` skips a backend that cannot resolve a reference for one that can without counting a failure, the shipped provider adapters refuse a reference handed to them directly, `validateDecisionRequest()` and the System One client reject one in `images`, and a backend that resolves handles itself declares the new `IRCapabilities.blobRefs`.

- 88ce5c7: The `IRChatStream` contract is now written down and enforced: a stream ends with exactly one terminal chunk, the deltas are the text, and a resumed stream continues its numbering.

  **Termination.** An iterator that completed without a `done` or `error` chunk used to look like a finished reply, and `Router` credited it as a success, so the circuit breaker could not open on the failure that most resembles a healthy one. `Bridge` and `Router` now run every backend stream through the new `withTerminationGuard()` (utils), which closes a silent end with an `error` chunk (`code: 'stream-truncated'`, numbered as the next sequence), drops anything after a terminal chunk, and leaves a cancelled request alone.

  **Behaviour change (core).** `Router` now counts a stream that ends without a terminal chunk as a backend failure (it may open the breaker, and a truncation before anything was delivered fails over). A third-party adapter that legitimately ended without `done` must now emit one. `tests/unit/router-streaming-fallback.test.ts` asserted the old behaviour and was updated.

  **Authoritative text.** `StreamContentChunk.accumulated`, when present, MUST equal the running sum of `delta`; `StreamDoneChunk.message`, when present, is authoritative and MUST equal the delta sum (a mismatch is a transport fault, not a model fault); a proxy may drop `accumulated` only from every chunk of a stream. Every shipped backend already satisfied this; `convertChunkMode`'s `transform` option does not, and is documented as such. New in utils: `validateStreamContract()`, `monitorStreamContract()`, `createStreamContractMonitor()`, `getMessageText()`. New in types: `StreamContractViolation`, `StreamContractViolationCode`, and `BridgeConfig.onContractViolation` (opt-in dev/test check; costs nothing when unset).

  **Resumption.** New optional `BaseStreamChunk.resumedFrom?: { sequence: number }` marks the first chunk after an interrupted stream was resumed; its `sequence` must be `resumedFrom.sequence + 1`. Additive. It is not a resume key (a per-stream id is a separate design, shared with cancellation, and is not decided here).

  Documented in `docs/IR-FORMAT.md` and the docs-site IR page.

- e501444: Router: `unregister()` in-flight semantics (#117) and per-backend circuit-breaker policy (#128).

  **`unregister(name, { drain })`.** `unregister()` is not cancellation. A call already handed to the backend runs to its natural end (`execute()` resolves, a stream keeps yielding); no new request is routed to the name; the recovery timer is cancelled. The router now counts calls per backend (`BackendInfo.inFlight`), and `{ drain: true | timeoutMs }` returns a `Promise<UnregisterResult>` (`{ drained, inFlight }`) that settles when they finish. The backend is still removed synchronously. Without `drain` the signature and chaining are unchanged. To stop delivery (revocation), abort with the call's `AbortSignal`; only the transport can guarantee that.

  **`register(name, adapter, { circuitBreaker: { enabled?, threshold?, timeout? } })`.** Per-backend overrides of `enableCircuitBreaker` / `circuitBreakerThreshold` / `circuitBreakerTimeout`, which are now documented as defaults. Overrides survive `replace()` and `clone()`; `getBackendInfo()` reports the effective policy as `BackendInfo.circuitBreaker`. Invalid values (non-integer or non-positive threshold, negative timeout) throw `INVALID_PARAMETERS` before the backend is registered.

  Breaking changes:
  - **Late outcomes of an unregistered backend are no longer accounted.** Previously an in-flight call wrote its counters, latency and breaker verdict onto the detached state, where nothing could read them; a late failure could also open the breaker of a _different_ backend registered under the same name afterwards. It now does neither.
  - **`openCircuitBreaker(name, timeoutMs)` honours `timeoutMs` in full.** It used to rest for `min(timeoutMs, circuitBreakerTimeout)` because the elapsed-time check read only the router-wide timeout. A longer `timeoutMs` is no longer capped.
  - **`BackendInfo` has two new required fields** (`circuitBreaker`, `inFlight`). Code that constructs a `BackendInfo` by hand, or implements the `Router` interface, must add them; `Router.register` and `Router.unregister` gain the overloads above.

### Patch Changes

- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [b74fe24]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [59f7fbe]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-utils@0.6.0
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
  - @johnhenry/aimatey-utils@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.4.0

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

### Patch Changes

- 9f1e9e5: Cancel a circuit breaker's pending half-open transition when the breaker it belongs to goes away.

  `Router.openCircuitBreaker()` schedules the `open -> half-open` transition with a `setTimeout`
  and then dropped the handle on the floor. Nothing held it, so nothing could cancel it, and the
  timer outlived both the open it was scheduled for and, in one case, the backend it named.

  ## A rest period could be cut short by a timer from an earlier one

  The scheduled callback carries no record of which open it belongs to. It half-opens whatever
  open the breaker happens to be in when it arrives:

  ```ts
  router.openCircuitBreaker('peer'); // t=0    rest until t=30s
  router.openCircuitBreaker('peer'); // t=20s  rest until t=50s
  // t=30s  the t=0 timer fires -> half-open
  ```

  The second rest period was configured for 30 seconds and lasted 10. A half-open breaker is not
  refused by `checkCircuitBreaker`, so a trial request reaches a backend 20 seconds before the
  caller said it should — on a backend that is, by the router's own accounting, still failing.

  The same shape reaches the two lifecycle methods that close a breaker as part of their contract:
  - `closeCircuitBreaker()` / `resetCircuitBreaker()` left the transition armed, so a breaker
    closed by hand and later reopened inherited the old timer.
  - `replace()` documents that it resets the health verdict precisely so a breaker tripped by an
    expired credential cannot keep refusing the new, working one. It reset the verdict and left
    the old verdict's timer running — so if the replacement backend then failed too, its rest
    period was the one cut short.

  ## A transition could outlive its backend

  `unregister()` deleted the map entry and left the timer armed. Until it expired, the callback
  held the removed `BackendState` — and through it the adapter — keeping both reachable after the
  router had dropped them, and keeping the host's event loop alive on a backend that no longer
  exists. For a caller unregistering a backend in order to revoke it, the last reference to the
  revoked adapter survived the revocation by up to `circuitBreakerTimeout`.

  ## The rule

  A breaker that stops being the open breaker a timer was scheduled for cancels that timer:
  `openCircuitBreaker` (cancels the earlier one before arming its own), `closeCircuitBreaker`,
  `resetCircuitBreaker`, `replace` and `unregister`.

  No signature, type or configuration changes. The normal path is unchanged: a breaker left alone
  still half-opens exactly `circuitBreakerTimeout` after it opened.

- c26ae12: Honour `fallbackStrategy: 'none'` at selection time, not only after a failure (#134).

  ## The defect

  `FallbackStrategy.NONE` is documented as "No fallback - fail immediately if primary backend
  fails". A caller pairing it with `routingStrategy: 'explicit'` is asking for one thing: **this
  backend, or nothing.** The Router did not deliver that.

  `fallbackStrategy` was consulted on every _post-failure_ path — `execute()`'s catch,
  `executeEmbed()`, `executeFallback()`, `nextStreamFallbackBackend()` — but never inside
  `selectBackend()`. So an open circuit took a different route entirely:

  ```
  isBackendAvailable('primary')  ->  false   (circuitBreakerState === 'open')
  routeExplicit('primary')       ->  null
  // ...falls through to:
  // Final fallback: first available backend
  if (!selectedBackend) {
    selectedBackend = this.getAvailableBackends()[0] ?? null;   // <- unguarded
  }
  ```

  Nothing guarded that branch — not `routingStrategy: 'explicit'`, not `fallbackStrategy:
'none'`. Which backend answered was **registration order**. The request never "failed", so no
  failure path ever ran, and the caller was told nothing: `execute()` returned a normal response
  and `executeStream()` produced an ordinary `[content, done]` stream.

  The distinction the code was drawing is _failure_ vs _unavailability_, and the option only
  covered the first. From the caller's side both are fallback — the request went somewhere they
  did not name. Reported from a privacy-first on-device app, where a turn targeted at a local
  model was answered by a cloud provider once the local backend's breaker opened.

  ## The fix

  A named preference that cannot be honoured is a **substitution**, and `'none'` is the opt-out
  from substitution:

  ```ts
  const refusesSubstitution =
    this.config.fallbackStrategy === 'none' && preferredBackend !== undefined;

  if (!selectedBackend && !refusesSubstitution) {
    /* first available */
  }
  ```

  `selectedBackend` stays null and the existing `NO_BACKEND_AVAILABLE` throw fires — which is
  what "fail immediately" already promised. `executeStream()` surfaces it as an error chunk, its
  established shape for a failure it cannot fail over.

  The guard is limited to a **named** preference. When the caller named nothing there is no
  substitution to refuse: that branch is simply how a router without a `defaultBackend` resolves
  at all, and suppressing it there would leave a single-backend `'none'` router unable to route
  anything — a much larger break than the bug.

  ## Not changed

  Every other `fallbackStrategy` is untouched: with the default `'sequential'` an open circuit
  still substitutes at selection time, exactly as before.

  `routingStrategy: 'explicit'` still permits the substitution on its own. It reads like a
  contradiction, but `routingStrategy` **defaults** to `'explicit'`, so guarding on it would
  silently re-aim every router that never configured routing at all, and would reroute those
  requests through the post-failure fallback machinery — changing `totalFallbacks` accounting for
  successful requests. `fallbackStrategy: 'none'` is the documented opt-out and is what #134 is
  about.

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

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-utils@0.4.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.3.1

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [9ac5666]
- Updated dependencies [2ef419e]
- Updated dependencies [5596299]
- Updated dependencies [5596299]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-utils@0.3.0
  - @johnhenry/aimatey-errors@0.2.1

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

- f8d20bf: Stop middleware from reclassifying the errors it carries.

  `MiddlewareStack` re-labelled _every_ failure that passed through a middleware
  as a `MiddlewareError`, and `MiddlewareError` hard-coded `isRetryable: false`.
  A retryable `NetworkError` raised by the backend therefore reached the retry
  middleware already reclassified as permanent, and `createRetryMiddleware`
  stopped retrying as soon as any middleware was registered after it:

  ```ts
  bridge.use(createRetryMiddleware({ maxAttempts: 3 }));
  bridge.use(someOtherMiddleware); // <- retry now gives up after one attempt
  ```

  Retry configuration looked applied and was not; whether it worked depended
  purely on registration order. The same loss of classification reached
  everything downstream - `Bridge`'s own `config.retries` loop, `Router`'s
  `customFallback`, the HTTP status mapping (a backend `NetworkError` answered
  `500` instead of `502`), and any application-level retry, all of which were
  told a transient network failure was permanent.

  Two changes:
  - **`MiddlewareStack` (`@johnhenry/aimatey-core`)** now wraps only what a
    middleware raised _itself_ and left unclassified. An `AdapterError` already
    carries a code, a category and a retryability, so it propagates untouched;
    so does anything the final handler raised, which is a backend failure rather
    than a middleware failure. `MiddlewareError` is an `AdapterError`, so it is
    still re-thrown as-is.
  - **`MiddlewareError` (`@johnhenry/aimatey-errors`)** built around a `cause`
    now reports the cause's retryability instead of asserting `false`. Without a
    cause, or with a cause that carries no classification, it stays
    non-retryable.

  This also removes a divergence that had nothing to do with retry: with an empty
  stack a backend failure propagated raw, and registering a single middleware
  turned the same failure into a `MiddlewareError`. The error a caller sees no
  longer depends on how many middleware are registered.

  **Behaviour change for `@johnhenry/aimatey-core`.** Code that catches
  `MiddlewareError` to handle _backend_ failures behind a middleware chain now
  sees the original error class - `NetworkError`, `RateLimitError`,
  `ProviderError` - as it already did with no middleware registered. Catch
  `AdapterError` (the common base) or switch on `error.code` instead.
  `MiddlewareError` still means what its name says: a middleware itself failed.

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

### Patch Changes

- 48c5c26: Fix `Bridge.getStats().backendUsage` attributing every success to the wrapper, and delete
  the `on()`/`once()` docs that denied events are emitted.

  **`backendUsage` now names the backend that actually served each request.** It was derived
  at read time as `{ [this.backend.metadata.name]: this._successfulRequests }`. `this.backend`
  is whatever the bridge was constructed with, so on a router-backed bridge that is the
  _router_: four requests round-robined across two registered backends reported
  `{ router: 4 }` instead of `{ cheap: 2, expensive: 2 }`. Per-backend usage - the only thing
  the field exists to report - was unobservable, and the workaround was to tally provenance
  by hand outside the bridge, which is what the round-robin example in the docs does.

  The count is now accumulated as requests succeed, keyed by the backend named in the
  response's resolved `provenance.backend`. That is the value #57 made report the adapter
  that answered rather than the bridge's wrapper, so this fix consumes that precedence rule
  rather than restating it: whatever the chain reported wins, and the bridge's own backend
  name is the fallback only when the adapter reported none. A router-backed bridge starts
  telling the truth; a single-backend bridge reports exactly what it always did.

  **The streaming path is fixed with it.** `chatStream()` increments the same success counter
  `chat()` does, so it was already contributing to `backendUsage` - all of it filed under the
  wrapper. Leaving it alone would have dropped streamed requests from the breakdown entirely.
  It now reports the backend named on the stream's enriched `start` chunk, read before the
  frontend conversion that discards IR metadata, so the two paths agree about who served a
  request and the per-backend counts sum to `successfulRequests`.

  `resetStats()` clears the breakdown along with the other counters.

  Two consequences worth stating. A backend that has served nothing since the last reset now
  has no key at all, where a fresh single-backend bridge previously reported its one backend
  with a count of `0`; a zero for a backend that never ran is the same class of falsehood
  being fixed here. And `backendUsage` now agrees with `provenance.backend` for an adapter
  whose reported name differs from its registered one, rather than with the bridge's
  configured name. Semantics are otherwise unchanged: it still counts successes only, so a
  failed request remains in `failedRequests` and `errorBreakdown`.

  **`on()` and `once()` no longer claim events are unimplemented.** Both carried
  "Event emission is not yet implemented. Listeners are stored for future use when event
  emission is added." Emission has been implemented for some time - `emit()` is called from
  seven sites. The note told anyone reading the JSDoc that the feature in front of them did
  not work, so the reasonable response was to go build a wrapper instead of using it.

  Replaced with what actually happens: six `BridgeEventType` values are emitted -
  `request:start`, `request:success` and `request:error` from `chat()`, and `stream:start`,
  `stream:complete` and `stream:error` from `chatStream()` - while `request:cancelled`,
  `stream:chunk`, `backend:selected`, `backend:failover` and `middleware:executed` are
  declared on the type but nothing emits them, so a listener for one of those never fires.
  The docs also now state that `executeIR()`/`executeIRStream()` are deliberately silent, and
  that a listener which throws is swallowed rather than failing the request. Tests pin each
  of those claims, so the docs cannot silently go stale again.

  Docs only for the second half - no behaviour changed there.

- 7be8792: Fix `Bridge` statistics drifting when a request failed before its execution pipeline ran.

  `_totalRequests` is incremented the moment a request arrives, but the work that happens
  before the retry loop - `frontend.toIR()`, request enrichment, and the registered-backend
  check enrichment performs - threw straight past the failure accounting. `getStats()` then
  reported a request that was counted as sent, never counted as failed, and produced no
  error event, so a caller computing `successRate` watched it drift downward with no failure
  to explain it, and anything listening for `REQUEST_ERROR` never learned the request died.

  Both `chat()` and `chatStream()` now run that pre-pipeline work inside the same accounting
  the rest of the method uses: `failedRequests` and the error breakdown are incremented, and
  a `REQUEST_ERROR` (or `STREAM_ERROR`, on the streaming path) event is emitted. The original
  error is re-thrown unchanged, so which error a caller sees is unaffected. When
  `frontend.toIR()` itself is what threw there is no IR request to report, so the event
  carries a stub with the generated request id and frontend provenance rather than being
  dropped.

  These are fail-fast programmer errors - a malformed request, an unknown backend name - and
  so are rare in a working integration, but they are exactly the errors worth an event while
  building one.

  `executeIR()` and `executeIRStream()` are deliberately left alone: they do not increment
  `totalRequests` either, so nothing skews. `getStats()` and the `REQUEST_*` events count
  `chat()` and `chatStream()` calls only, which means a `runTools()` loop reports as the one
  request the caller made rather than one per turn. That is now stated on both methods.

- 223c37a: Fix a router-backed `Bridge` being unobservable: `getRouter()` always returned `null`, and
  `enrichResponse()` overwrote which backend actually answered.

  **`Bridge.getRouter()` now returns the router.** It was hardcoded to `return null`, with a
  return type of the literal `null` rather than `Router | null` - so even the type said it
  could never work, while the `Bridge` interface in `@johnhenry/aimatey-types` had promised
  `Router | null` all along. There was no supported way to reach the router a bridge was
  constructed with: no inspecting `listBackends()`, no reading `getBackendInfo()`, no
  adjusting a fallback chain through the object you were handed. It now returns the
  configured backend when that backend is a `Router`, and `null` otherwise. The check is
  structural rather than an `instanceof`, so consumers do not pull the `Router`
  implementation in at runtime just to ask the question - this is the same duck-typing the
  private `asRouter()` added in #51 was doing, and that helper has been folded into
  `getRouter()` so there is one answer to the question instead of two.

  **Response provenance now names the backend that answered.** `enrichResponse()` set
  `provenance.backend` to `this.backend.metadata.name` unconditionally. For a router-backed
  bridge `this.backend` _is_ the router, so every response claimed `"router"`, discarding
  what the backend adapter had already written. For a multi-provider router - the case this
  library exists for - that field was always wrong, which matters for cost attribution, for
  debugging a bad answer, and for any UI showing where a reply came from.

  The precedence rule is now:
  - `provenance.frontend` is always the bridge's frontend adapter. The bridge knows this for
    certain.
  - `provenance.backend` keeps whatever the chain already reported, and only falls back to
    the bridge's own backend name when the adapter reported none. Every shipped backend
    adapter reports one, so in practice the routed backend wins.
  - `provenance.router` is set to the router's name on a router-backed bridge, using the
    field that already exists for it. The routing layer stays visible without overwriting
    the backend, so nothing that was learnable from the old (wrong) value is lost.

  **The streaming path now reports provenance too.** `chatStream()` and `executeIRStream()`
  applied no provenance at all, so the two paths disagreed about the same request:
  `chat()` always reported some backend while `chatStream()` reported only what the backend
  volunteered. The same rule is now applied to a stream's `start` chunk - the chunk backends
  carry response metadata on. Other chunks pass through untouched, and a `start` chunk
  carrying no metadata at all is left alone rather than given a fabricated one.

  Released as a patch: this is a bug fix in every direction. The widened `getRouter()` return
  type only brings the class in line with the `Bridge` interface it implements, which already
  declared `Router | null`, so no published type narrows and `@johnhenry/aimatey-types` is
  untouched. Callers reading `provenance.backend` on a single-adapter bridge see exactly what
  they saw before.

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

- 9b31fc4: Fix `next()` called twice skipping the rest of the middleware chain.

  `MiddlewareStack.execute()` and `executeStream()` composed the chain with a
  single mutable `index` captured in the `next` closure, so a second `next()`
  advanced _past_ the next middleware instead of re-running the remainder of the
  chain:

  ```ts
  bridge.use(async (ctx, next) => {
    await next();
    return next(); // a retry
  });
  bridge.use(async (ctx, next) => next()); // ran once for two next() calls
  ```

  The second call went straight to the backend, so retry-shaped middleware
  retried with the unvalidated, untransformed request - the second attempt took a
  different code path from the first, silently, unless the retry happened to be
  registered last.

  Both paths now dispatch by recursion with the index as a parameter, so every
  `next()` re-enters at its own position and re-runs the whole remainder of the
  chain, in order, once per call.

  `next()` is deliberately left **re-entrant** rather than guarded the way Koa
  guards it. Koa throws on a second `next()` within one middleware; here
  retry-shaped middleware is a first-class pattern and a retry must re-run the
  validation, redaction and transform middleware registered after it, or the
  second attempt reaches the backend with a differently-prepared request.
  Re-running is not free of side effects - every downstream middleware runs
  again, `context` is shared rather than snapshotted, and nothing bounds the
  number of passes - and that is now documented on `execute()`, `executeStream()`
  and in `docs/api.md`.

  The one place a second `next()` is still refused is the streaming adapter added
  in #46/#50: once a standard middleware's first `next()` has handed a stream to
  the consumer, the chunks are already delivered and no restart could reach the
  consumer, so `adaptMiddlewareToStreaming` throws a `MiddlewareError` rather than
  start a stream nobody can read. A `next()` that _failed_ before any chunk was
  delivered is still retryable there, and such a retry now re-runs the whole
  downstream chain instead of skipping the middleware next to it. Stream-native
  middleware registered with `useStreaming()` owns the `IRChatStream` itself and
  may call `next()` as often as it likes.

  Error handling is unchanged: the innermost frame wraps a non-`MiddlewareError`
  into a `MiddlewareError`, outer frames re-throw it as-is, and the final handler
  is still called outside the `try`.

  Fixes #56.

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

- c06df51: Router: fail streamed requests over, and record their outcome (#54)

  `Router.executeStream()` never failed over. Where `execute()` called
  `executeFallback()`, the streaming path yielded an error chunk, so
  `fallbackStrategy`, `setFallbackChain()` and `customFallback` were all inert
  for streaming — the normal path for a chat app.

  It now fails over, bounded by what the consumer has already seen. Once model
  output has been handed over, no other backend can take the stream: restarting
  would duplicate or contradict text the user is already reading, so a failure
  from that point still surfaces as an `error` chunk. Before that point nothing
  is observable, so chunks that carry no model output (`start`, `metadata`) are
  held back and flushed the instant the first `content`, `tool_use` or `done`
  chunk arrives. The buffer never waits on a timer or a chunk count, so it adds
  nothing to time-to-first-token; it only defers chunks a consumer cannot render
  anyway. A backend that dies mid-preamble is replaced without the caller ever
  learning it existed. An `error` chunk that arrives before the stream has
  committed is treated exactly like a thrown error.

  Three consequences worth knowing:
  - Streaming fallback is always **sequential**, including under
    `fallbackStrategy: 'parallel'`. Racing streams would start N generations and
    abandon N-1 — billable output for no latency gain, since a stream can only be
    moved before its first token anyway.
  - An **aborted** request is never failed over: the caller asked to stop, not
    for a different backend.
  - At most 32 preamble chunks are held. A backend that emits more than that
    before its first token is malformed; rather than buffer without bound the
    router flushes, gives up the option to fail over, and streams through.

  `executeStreamOnBackend()` also counted a request without ever recording its
  outcome — `successfulRequests`, `failedRequests` and `latencies` were never
  touched and the circuit breaker was never consulted. So `successRate` decayed
  toward zero for any backend serving streamed traffic, the breaker never tripped
  on streaming failures nor reset on streaming successes, and latency-optimised
  routing was blind to streaming.

  The returned stream is now wrapped so its outcome reaches the same
  `recordSuccess` / `recordFailure` the non-streaming path uses (both extracted
  from `executeOnBackend`, whose behaviour is unchanged):
  - **Success** — a `done` chunk is seen, or the backend's iterator finishes
    without one. Counts a success, breaks the consecutive-failure run, takes a
    latency sample and accrues cost, and closes a half-open circuit.
  - **Failure** — the iterator throws, or yields an in-band `error` chunk. Counts
    a failure and may trip the breaker.
  - **Abandoned** — the consumer stops reading (`break`, `return()`, `throw()`,
    or an aborted request). Counted as a completed request without fault, because
    cancelling a stream must never be able to trip a circuit breaker on a backend
    that did nothing wrong. It contributes no latency sample and no cost estimate,
    and deliberately leaves `consecutiveFailures` and the breaker state untouched:
    a stream the consumer walked away from is not evidence that a suspect backend
    has recovered.

  The latency sample for a stream is full-response wall time — the same quantity
  `execute()` measures — so `averageLatencyMs` stays coherent for a backend
  serving both kinds of traffic. Time-to-first-token is a different, also useful
  metric; it would need its own field rather than being mixed into this one.

  `totalRequests` is now counted when the stream is first iterated rather than
  when it is created, so a stream that is created and discarded is not counted as
  sent. It was already counted after the circuit-breaker check, so a request the
  breaker refuses is still not counted.

  Tests: `tests/unit/router-streaming-fallback.test.ts` (24 cases).

- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [22b9273]
- Updated dependencies [32415cc]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [9fd19f4]
- Updated dependencies [8b89edb]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [71e5631]
- Updated dependencies [0abfa0b]
- Updated dependencies [bb69513]
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-utils@0.2.0
  - @johnhenry/aimatey-errors@0.2.0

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

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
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
  - @johnhenry/aimatey-errors@0.1.0
  - @johnhenry/aimatey-types@0.1.0
  - @johnhenry/aimatey-utils@0.1.0

> Previously published as `ai.matey.core`, last unscoped version `0.3.4`.

## 0.3.4

### Patch Changes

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

- Updated dependencies [5b44733]
  - aimatey-utils@0.5.0

## 0.3.3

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
  - aimatey-utils@0.4.2

## 0.3.2

### Patch Changes

- Streaming methods now check `AbortSignal` between chunks in Bridge, Router, and the chat wrapper,
  so aborting a request stops delivery promptly instead of draining the remaining stream. (#8)

## 0.3.1

### Patch Changes

- d9e1489: July 2026 provider refresh. DeepSeek: V4 generation (`deepseek-v4-flash`/`deepseek-v4-pro`, 1M
  context, 384K output) with image input enabled — the adapter now advertises `multiModal` and
  defaults to `deepseek-v4-flash`; `deepseek-chat`/`deepseek-reasoner` marked deprecated (provider
  retires them 2026-07-24). Registry adds `claude-sonnet-5` (1M context), `gemini-3.5-flash`,
  `gemini-3.1-pro-preview`, `grok-4.3`, `grok-4.20` variants, and `grok-build-0.1`; capability
  inference recognizes the claude-5 and deepseek-v4 families; xAI default model updated off the
  retired `grok-beta`.
- Updated dependencies [d9e1489]
  - aimatey-utils@0.4.0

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

- f227db2: Lint hardening: previously-unlinted packages (cli, react-\*) now pass the strict ESLint config;
  fixed floating/misused promises in React hooks and CLI, case-block declarations, and unused
  variables. require-await and no-redundant-type-constituents re-enabled repo-wide.
- aef9f4a: New `aimatey-patterns` package: complexity routing, parallel aggregation, failover middleware,
  cost optimization with budget windows, and batch processing. Router's `dispatchParallel` now
  actually honors the `fastest` strategy (previously returned the first-registered success).
- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [2912b7d]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
- Updated dependencies [58ebc03]
  - aimatey-types@0.3.0
  - aimatey-utils@0.3.0
