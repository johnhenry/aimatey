# @johnhenry/aimatey-http-core

## 0.13.0

### Minor Changes

- 49be23c: **The embedding cache no longer returns vectors of another length or another backend** (#649).
  - **Length:** for a backend that cannot shorten vectors itself, such as Mistral, the cache ignored `dimensions`: `embed('text', { dimensions: 2 })` could return the 4 cached numbers. `bridge.embed()` now shortens or pads after its middleware, so the cache holds the vectors of the backend. Your own `useEmbed()` middleware sees them in this form too.
  - **Backend:** bridges that share the middleware got each other's vectors if the text and the name of the model were equal. Entries now belong to the name and `baseURL` of the adapter. If a request names no model, or an adapter has no `metadata.config.baseURL`, they belong to the instance of the adapter. So name the model if you create an adapter for each request, else nothing is found in the cache.
  - **Router:** an answer of a fallback was cached and returned after the first backend was back. Now only the vectors of the backend that the router prefers are cached. While that one is down, its cached vectors are still used, and everything else is asked for each time.

  **The limit:** two adapters with the same `baseURL` and model, but another key or routing header, share entries, and a fallback between them gives no warning. If the key or header chooses the model, use one cache for each bridge, or an adapter with its own `embedSource()`.

  New: the router adds a `model-substituted` warning to an embedding response if another backend than the preferred one answered, and calls `onWarning` with it. The HTTP server then sends the header `X-Aimatey-Warning: model-substituted`. If `bridge.embed()` splits the input, it keeps the warnings of all parts, not only of the last one. A `keyGenerator` gets the name of the backend as its second argument: use it if several backends share the cache. An adapter that passes requests on can implement `embedSource()`; the replay backend of aimatey-testing passes it on.

  The cache is only in memory, so there are no entries of an older version.

### Patch Changes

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

## 0.12.0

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
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-types@0.18.1

## 0.11.0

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

- Updated dependencies [61353bf]
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-core@0.17.0
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.10.0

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

- 49a7b78: A provider that takes too long is now answered with 504 by all handlers, as long as the status can still be set (#619).
  - `CoreHTTPHandler` and the handlers of `@johnhenry/aimatey-http` answer an error with the code `PROVIDER_TIMEOUT` with 504, also for a stream that has sent nothing yet. Before, it was 504, 503 or 500, depending on where the time ran out.
  - `createChatHandler()` answers such an error with 504 for a request with `stream: false`. Before, it was 500.
  - A stream of `createChatHandler()` or `handleStreamingRequest()` has status 200 from the start, so the error comes in the stream, as before.

### Patch Changes

- 59e2d23: An `onError` that only sets a status below 400, such as `res.status(200)`, and sends nothing no longer leaves the request without an answer in Node.js and Express. With every server, the client gets the built-in answer with the status of the error and a general text. A status of 300 to 399 with a `Location` header is still sent as a redirect. An `onError` that sets the status 200 and answers later must return a promise that waits for its answer.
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

## 0.9.0

### Minor Changes

- 8c15842: **Upgrade note: an `onError` that answers later has to return a promise that waits for its answer.**

  ```typescript
  // Before
  onError: (error, req, res) => {
    save(error).then(() => {
      res.status(500);
      res.send({ error: 'Sorry' });
    });
  };

  // Now
  onError: async (error, req, res) => {
    await save(error);
    res.status(500);
    res.send({ error: 'Sorry' });
  };
  ```

  `return save(error).then(...)` works too. Otherwise the client gets the built-in answer, and the later one is lost. If it is written to the response of the server directly, for example with `res.raw` taken only then, it fails with an error, which can end a Node.js process if nobody catches it.

  The reason: an `onError` that only logs no longer leaves the request without an answer.
  - If `onError` sends nothing, the client gets the built-in answer. If it only sets a status of 400 or higher, that answer has this status and a general text.
  - An `onError` that uses the response of the server, with `res.raw` or directly, has to answer itself, as before. The handler sends nothing beside it, so one that takes `res.raw` only to log still leaves the request without an answer. One case is not noticed: Fastify with an async `onSend` hook, when `onError` sends a stream with the `reply` of the route, not with `res.raw`, and sets no status and no content type.
  - A response object of your own needs the new method `watch()` for this. Without it, all is as before.

## 0.8.0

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
  - @johnhenry/aimatey-core@0.15.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.7.8

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-core@0.14.2

## 0.7.7

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1

## 0.7.6

### Patch Changes

- Updated dependencies [016b544]
- Updated dependencies [56ea99e]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1

## 0.7.5

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.7.4

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-core@0.12.1
  - @johnhenry/aimatey-errors@0.5.8

## 0.7.3

### Patch Changes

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

## 0.7.2

### Patch Changes

- 9dfddbb: A stream that fails after its first chunk no longer looks complete to the client.
  - The Node.js, Express, Fastify and Koa adapters ended the response in the normal way when the stream threw an error, so a client got a part of the answer without a sign of it. Now the connection breaks off, as with Hono and Deno, and reading the body fails. On HTTP/2 only that stream is reset. The Express adapter now logs the error too, as the others do. This is for streams that throw, such as those of a frontend of your own; most frontends send an event for the error, and that stays.
  - `ChromeAIFrontendAdapter` dropped the error of a stream, and the handlers sent `data: [DONE]` after it. Its format has no event for an error, so `fromIRStream()` now throws an `AdapterError`.
  - Text that a slow client has not taken yet can get lost at the break. With the `compression` middleware, so can text that is still in its buffer.

- ac141ae: `createChatHandler()` for Next.js sends the stream of `MistralFrontendAdapter` as valid SSE. It wrapped each event again as a JSON string and added a second `data: [DONE]`, so `useChat` showed nothing. It now follows `yieldsFramedEvents`, as the HTTP handlers do.

  `yieldsFramedEvents` of `MistralFrontendAdapter` has the type `boolean`, not `true`. A subclass whose `fromIRStream()` yields raw text has to set it to `false`. Otherwise its text is sent as events, now in the Next.js handler too, and a model could write events of its own. The docs say what the flag promises.

- Updated dependencies [ac141ae]
- Updated dependencies [179b4e1]
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.7.1

### Patch Changes

- 99f1b4f: A stream of `MistralFrontendAdapter` behind an HTTP handler is now valid SSE. The adapter yields complete events (`data: {...}` and a blank line), and the handlers wrapped each of them again as a JSON string and added a second `data: [DONE]`. The adapter now says so with `yieldsFramedEvents: true`, a new optional property of `FrontendAdapter`, and the handlers send its events as they are (`createStreamFramer('framed')`). Your own frontend can set it too. Without it, a string is still sent as JSON.
- Updated dependencies [99f1b4f]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.7.0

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

### Patch Changes

- 91e1952: The router no longer counts a request without a cost estimate as free (`trackCost: true`).
  - `cost-optimized` chooses among the backends with a known cost first. A backend that has answered requests, but none with a known cost, comes after them. Before, it counted as 0 and got all requests. A backend without requests is still tried first.
  - `totalCost` and `averageCost` of the backend statistics are `undefined`, not 0, when no answered request had a known cost. `averageCost` is the average of the successful requests with a known cost. Before, failed requests and requests without an estimate counted as 0.
  - The metric `ai_matey_backend_cost_usd_total` has no sample for a backend when its cost is unknown or not tracked. Before, it was 0.
  - `estimateCost()` of the Ollama adapter returns 0, not `null`, so a local Ollama still comes first.

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1

## 0.6.0

### Minor Changes

- 4b0b8b6: **Behaviour change:** when the client disconnects, the request to the provider is stopped at once, for Node, Express, Fastify, Koa, Hono and Deno, and in `handleStreamingRequest` (#358). Before, a stream went on until the provider sent its next chunk, and a request without streaming always ran to its end.
  - An application that counted on the answer being finished after the client had left, for example to store it from a middleware, has to call the bridge itself.
  - `onError` is not called for a request whose client is gone.
  - New in `aimatey-http-core`: the optional `signal` on `GenericResponse`, which the handler passes to `chat()`, `chatStream()` and `embed()`, and `createDisconnectSignal(res)`, which makes it for a Node.js response. If Node.js closes the connection because it was idle for too long (the `timeout` option), the reason is a `TimeoutError`, and a `Router` counts it as a failure. A custom `GenericResponse` without `signal` works as before.

### Patch Changes

- 388f84c: `createDisconnectSignal(res)` uses one `timeout` listener per connection, shared by its responses. Before, a client that sent 10 or more requests at once on one connection caused a `MaxListenersExceededWarning`.
- Updated dependencies [c6ac2ed]
- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.5.3

### Patch Changes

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

## 0.5.2

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.5.1

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.5.0

### Minor Changes

- 2c26308: Anthropic `/messages` streams through the request handler (Node, Express, Fastify, Koa, Hono, Deno) are now framed as Anthropic's API frames them: named events (`event: message_start`, `content_block_delta`, … `message_stop`) and no trailing `data: [DONE]`. Previously they were bare `data:` lines ending in `data: [DONE]`, which Anthropic's SDKs don't expect. `handleStreamingRequest(…, 'anthropic')` already did this and is unchanged.
- 2c26308: Streams are now framed the way each API frames them, instead of always as SSE ending in `data: [DONE]`:
  - Gemini `…:streamGenerateContent?alt=sse`: SSE `data:` lines, no `[DONE]`. Without `alt=sse` (and for `:generateContent`): one JSON array (`application/json`). A `:streamGenerateContent` URL streams with no `stream` field in the body, as Gemini clients send it.
  - Ollama `/api/chat`, `/api/generate`: NDJSON (`application/x-ndjson`), one object per line, no `[DONE]`.
  - OpenAI `/chat/completions` and every other path: unchanged (SSE ending in `data: [DONE]`).

  Each API also decides _whether_ to stream its own way, and the request handler now follows it: Ollama's `/api/chat` and `/api/generate` stream unless the body says `stream: false` (Ollama's default is `true`; previously a body without `stream` got one JSON response). For Gemini URLs (`…/models/{model}:generateContent` or `:streamGenerateContent`) the model named in the URL is put into the body as `model` when the body has none, so the Gemini frontend routes it.

  http-core exports `createStreamFramer`, `detectStreamFraming`, `isGeminiStreamURL`, `geminiModelFromURL`, `requestWantsStream`, `streamHeaders` and the `StreamFraming` type. `GenericResponse.stream()` takes an optional second argument `{ framing }`, which the Node, Express, Fastify, Koa, Hono and Deno adapters honour; without it they behave as before.

- 2c26308: A streamed request that fails before anything was produced now gets a real HTTP error response instead of a `200` stream that carries an error frame:
  - New `RequestOptions.throwBeforeFirstChunk` for `Bridge.chatStream()`: when the backend throws before its first chunk, or its first chunk is an IR `error` chunk, the call throws that error (code and status kept), as `chat()` does, instead of yielding the frontend's in-band error frame. Off by default, so direct `chatStream()` callers see no change. Failures after the first chunk are error frames either way.
  - The HTTP request handler (Node, Express, Fastify, Koa, Hono, Deno) turns it on and waits for the first chunk before starting the stream, so a rate limit, bad key or unknown model is answered with its status (429, 401, ...) and the API's error body. The official SDKs then raise their typed errors (`RateLimitError` in `openai` and `@anthropic-ai/sdk`, `ApiError` with `status` in `@google/genai`, `ResponseError` with `status_code` in `ollama`).

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.4.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-utils@0.6.2

## 0.4.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-core@0.6.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.4.0

### Minor Changes

- c115285: `message` is for developers; `userMessage` is for display (#129).
  - Every error class accepts an optional `userMessage` (end-user-safe text, shown verbatim) and exposes it as `error.userMessage`; `toJSON()` includes it. It is absent unless the thrower supplies one.
  - New `toUserMessage(error)` in `@johnhenry/aimatey-errors`: the error's own `userMessage`, else a fixed default sentence for its `code` (`DEFAULT_USER_MESSAGES`, typed `Record<ErrorCode, string>` so a new code cannot ship without one), else its category's, else `GENERIC_USER_MESSAGE`. Total (accepts anything caught, never throws) and it never returns `error.message`; nothing from the error (message, `details`, `cause`, `provenance`, provider bodies) is interpolated into the defaults.
  - `@johnhenry/aimatey-http-core` error bodies (generic, OpenAI and Anthropic shapes) now carry `userMessage`. `message` is unchanged: the existing 5xx/4xx sanitisation stays, so clients that read it keep working. There is no debug flag to gate it behind, so none was added.

  Breaking changes: none for callers. `BaseErrorOptions` and the `*ErrorOptions` types gain an optional field; a class that implements the `AdapterError` interface from `@johnhenry/aimatey-types` is unaffected because the new member is optional. Adding an `ErrorCode` remains a compile-time change for anyone who switches on it exhaustively; use `toUserMessage` or `error.category` to be insulated.

### Patch Changes

- 88df633: Declare the `@johnhenry/aimatey-utils` dependency both packages already import. It resolved only through workspace hoisting, so a published install could fail.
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

## 0.3.2

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.3.1

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.3.0

### Minor Changes

- 8f9cd1c: Give `http.core` one error-to-status mapper instead of two that disagreed (#105).

  ## Two mappers, same package, different answers

  `handler.ts` and `error-handler.ts` each carried their own mapper, and they disagreed using
  a character-for-character identical predicate:

  ```ts
  // handler.ts:507
  if (message.includes('timeout')) return 408;
  // error-handler.ts:132
  if (message.includes('timeout')) return 504;
  ```

  Which status a caller saw for the same underlying timeout depended only on which code path
  handled it.

  ## The divergence was wider than the timeout

  Measuring both paths before the fix found eight disagreements, not one. `CoreHTTPHandler`'s
  private copy sniffed message text and ignored the typed error taxonomy **entirely**:

  | input                | handler.ts | error-handler.ts | now     |
  | -------------------- | ---------- | ---------------- | ------- |
  | message `timeout`    | 408        | 504              | **504** |
  | message `conflict`   | 409        | 500              | **409** |
  | message `validation` | 400        | 500              | **400** |
  | message `too large`  | 500        | 413              | **413** |
  | `RateLimitError`     | 500        | 429              | **429** |
  | `NetworkError`       | 500        | 502              | **502** |
  | `ProviderError`      | 500        | 503              | **503** |
  | `ValidationError`    | 500        | 400              | **400** |

  A rate limit surfacing through the handler path was reported as a generic 500 rather than a
  429, so a client could not tell it to back off. That is the more consequential half of this
  issue, and it was not visible from the reported symptom.

  ## What changed

  The mapper moved to a new `status-mapping.ts` that both files import -- one implementation,
  not two copies that can drift again. `error-handler.ts` re-exports `getHTTPStatusCode`, so
  the package's public API is unchanged, and `handler.ts`'s private duplicate is deleted.

  The unified mapper is the **union** of the two, so unifying dropped nothing: `conflict` and
  `validation` came from the handler's copy, `too large` and the typed taxonomy from the
  shared one.

  Timeout resolves to **504**. 408 says the client was too slow; 504 says an upstream was.
  This library proxies to a provider, so a timeout it observes is a gateway timeout.

  ## Retry behaviour did not diverge

  Worth stating because the issue raised it: no retry path keys off either status. The only
  status-driven retry predicate is `isRetryableStatusCode` in `@johnhenry/aimatey-errors`,
  whose sole caller is `createErrorFromHttpResponse` -- a mapper for responses _received from_
  a provider, the opposite direction from these two, which produce statuses the library
  _serves_. Every other retry decision (`Bridge`, the retry middleware, `Router`) reads the
  `isRetryable` boolean on the error object. And even where the two could meet -- an aimatey
  server proxied by an aimatey client -- 408 and 504 are both retryable anyway (408 is in
  `RETRYABLE_CLIENT_STATUS_CODES`; 504 is `>= 500`). So there was no silent retry split.

  ## Why this is `minor`

  Statuses served to callers change: a timeout through `CoreHTTPHandler` moves 408 -> 504, and
  the typed-error rows above move off 500. Any client keying on those codes sees different
  values. On 0.x that is a `minor`.

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-core@0.3.1
  - @johnhenry/aimatey-errors@0.2.1

## 0.2.0

### Minor Changes

- 7310960: Give the Node HTTP adapter real error handling: correct status codes, a response for
  oversized payloads, and no server internals on the wire.

  **A malformed request no longer reads as a server fault.** The Node listener's catch sent
  `sendError(res, err, 500)` — one hardcoded number for every failure. Unparseable JSON,
  which is entirely the caller's doing, came back as `500` with the message
  `Invalid JSON body: Expected property name or '}' in JSON at position 1`; so did a garbage
  `Host` header, which makes `new URL()` throw a bare `TypeError` inside `parseRequest()`.
  A client had no way to tell "fix your payload" from "the server is broken", and any retry
  policy keyed on 5xx would dutifully replay a request that could never succeed.

  The status now comes from `getHTTPStatusCode()`, the mapping that already existed in
  `error-handler.ts` but was module-private, so every HTTP entry point can reach the one
  taxonomy instead of hardcoding numbers at each catch site. It is now exported. The parser
  raises typed errors — `ValidationError` for unparseable JSON and for a `Host`/URL that
  cannot be parsed — so those map to `400` by class rather than by the accident of the word
  "invalid" appearing in a message.

  **An oversized body now gets a 413 instead of a dropped connection.** `readBody()` called
  `req.destroy()` the moment the size limit was crossed. That tears down the socket the
  response has to go out on, so the client received no status line at all — just a closed
  connection, indistinguishable from a crash or a network fault. It now stops buffering and
  keeps draining, which bounds memory the same way while leaving the response writable, and
  rejects with an error that declares `httpStatus: 413`. Declaring the status is what lets
  `getHTTPStatusCode()` answer 413 without inferring it from the word "large" in the message,
  which would break the first time someone reworded it. Errors may now carry
  `details.httpStatus` for exactly this purpose; it is read only from there, never from
  `httpContext.statusCode`, because that records what an upstream _provider_ answered and
  echoing it would report a provider's 404 as our own.

  **Error bodies no longer leak the server.** Every formatter — the two in
  `response-formatter.ts` and the copy in `CoreHTTPHandler` — put `error.message` straight in
  the response. A backend that failed with a message naming a source file handed the client
  that path verbatim. `sanitizeErrorMessage()` (also newly exported) now stands in front of
  all of them: 5xx becomes the canonical status text, since the caller can do nothing with
  the detail and the detail is what an attacker wants, while 4xx keeps its message — the only
  way a caller can correct the request — scrubbed of absolute paths, `file://` URLs, and
  appended stack frames. The full error is still reported server-side.

  **Server-side reporting follows the existing convention.** The listener called
  `console.error` directly, bypassing the `logging`/`log` options the core handler already
  honors, so a host that had configured a logger still got these errors on stderr. It now
  routes through `log` when logging is enabled and falls back to `console.error` only when
  nothing is configured.

  **Two smaller hardening changes.** A client that hangs up mid-request is recognised
  (`ECONNRESET`/`ECONNABORTED`/`EPIPE`, or Node's bare `Error: aborted`) and logged rather
  than run through the error responder, which would only fail a second time writing to a dead
  socket. And `req.setTimeout()`/`res.setTimeout()` moved inside the `try`: they sat above it,
  where a bad `timeout` value would reject the handler promise that `http.Server` never
  awaits — an unhandled rejection, fatal on Node >= 15, which is the failure this whole area
  is supposed to prevent.

  Covered by tests that drive a real `http.Server` over real sockets. The existing listener
  suite builds mock `req`/`res` objects, and a mock never destroys a socket, aborts mid-body,
  or reports `headersSent` — which is why these failure modes survived it. Each new test
  asserts both the status code and that the server is still serving afterwards.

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

- Updated dependencies [48c5c26]
- Updated dependencies [7be8792]
- Updated dependencies [223c37a]
- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [9b31fc4]
- Updated dependencies [8b89edb]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [c06df51]
- Updated dependencies [71e5631]
  - @johnhenry/aimatey-core@0.3.0
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-errors@0.2.0

## 0.1.1

### Patch Changes

- bc0b9ea: Import Node builtins with the `node:` prefix.

  Follow-up to #48, where a bare `'crypto'` specifier in the middleware package
  was mistaken for a browser-safe import. These packages are server-only, so the
  bare form was not a runtime bug, but it is ambiguous with an npm package of the
  same name and it hides Node-only code from review. Affected specifiers:
  `'crypto'`/`'http'` in `@johnhenry/aimatey-http-core`, `'http'` in
  `@johnhenry/aimatey-http`, and `'fs/promises'`/`'path'` in
  `@johnhenry/aimatey-testing`. `timingSafeEqual` in `http.core`'s auth validator
  stays on Node crypto — it is genuinely security-relevant and that package never
  runs in a browser.

  No behavioural change: `'x'` and `'node:x'` resolve to the same builtin in every
  supported Node version.

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-core@0.2.0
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
  - @johnhenry/aimatey-core@0.1.0
  - @johnhenry/aimatey-errors@0.1.0
  - @johnhenry/aimatey-types@0.1.0

> Previously published as `ai.matey.http.core`, last unscoped version `0.3.1`.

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

## 0.3.0

### Minor Changes

- d3fd2e2: Production HTTP endpoints: built-in `/health` + `/health/ready` + `/health/live`, Prometheus
  `/metrics`, OpenAI-compatible `/v1/embeddings`, per-route rate limits via `RouteConfig.rateLimit`,
  and a zero-dependency WebSocket streaming subpath (`aimatey-http/websocket`).
- 78731bb: Router emits `model-substituted` warnings (metadata + new `RouterConfig.onWarning` callback) when
  hybrid translation falls back to a backend default model. http.core gains a framework-agnostic
  `GenericRateLimiter`; `RouteMatcher.match()` accepts any structurally-compatible request.

### Patch Changes

- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [aef9f4a]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
  - aimatey-core@0.3.0
