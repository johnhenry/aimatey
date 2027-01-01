# @johnhenry/aimatey-react-nextjs

## 0.9.2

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
  - @johnhenry/aimatey-react-core@0.3.4

## 0.9.1

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-types@0.18.1
  - @johnhenry/aimatey-react-core@0.3.3

## 0.9.0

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
  - @johnhenry/aimatey-react-core@0.3.2

## 0.8.0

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

- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [59e2d23]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [6854b74]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-core@0.16.0
  - @johnhenry/aimatey-react-core@0.3.1
  - @johnhenry/aimatey-errors@0.7.0

## 0.7.0

### Minor Changes

- 25aea68: `createChatHandler()`: if `onError` returns nothing, for example because it only logs, the browser gets the same answer as without it. Until now, the request failed. The type allows that now.
- b458f74: `createStreamingResponse()` refuses a stream of objects with an error that names `createSSEResponse()`. Until now, the client got `[object Object]`, also with the example in its description, which passed the stream of a `Bridge` with any frontend. Bytes (`Uint8Array`, `Buffer`, `ArrayBuffer`) are sent as they are, and the type allows them. The example and the readme now show which function is for which stream.

### Patch Changes

- Updated dependencies [370329e]
  - @johnhenry/aimatey-react-core@0.3.0

## 0.6.0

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
  - @johnhenry/aimatey-react-core@0.2.6

## 0.5.3

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-core@0.14.2
  - @johnhenry/aimatey-react-core@0.2.5

## 0.5.2

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1
  - @johnhenry/aimatey-react-core@0.2.4

## 0.5.1

### Patch Changes

- 16d3d41: Four errors that clients got in the wrong way:
  - Stop sequences that are neither a string nor a list of strings, such as `stop: 5`, are an error of the request in the OpenAI, Anthropic, Gemini and Ollama formats. The CLI proxy answers with 400, no longer with 500.
  - In the Gemini format, an error has the status of the provider in `code`. A 404 had `"code": 500` in the body.
  - `createChatHandler()` keeps the text of an error that `transformChunk` throws on the server. The browser gets a general text, also in a stream, and the error is logged or goes to `onError`.
  - `createChatHandler()` answers a request without messages with 400, also when `transformRequest` or `toRequest` leaves none. A stream had status 200 and then broke.

- Updated dependencies [016b544]
- Updated dependencies [56ea99e]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1
  - @johnhenry/aimatey-react-core@0.2.3

## 0.5.0

### Minor Changes

- d66681e: `createChatHandler()` for Next.js works with every chat frontend (#530).
  - New option `toRequest(body, request)`: it makes the whole request, in the format of the frontend, and can be async. The Gemini, Generic, Ollama generate and Chrome AI frontends need it, as every request failed with them. Without it, the handler now throws an error that names the option: when it is created, or for a bridge from a function at the first request, which then gets a 500 without details. It is also the way to send fields such as `tools`. Pick the fields of the browser one by one: `...body` would pass all of them. It does not work together with `transformRequest`.
  - `maxTokens` works now, also in `createChatAction()`. It had no effect with any frontend. **From this version on, the value that the browser sends counts.** To limit it, set `maxTokens` in `transformRequest`.
  - An error thrown by one of your functions no longer reaches the browser with its message: `toRequest`, `transformRequest`, `validate`, or the function that gives the bridge. The browser gets a 500 with `Internal server error`; the error goes to `onError`, or to the log.
  - `temperature` works with the Ollama frontend too.

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-react-core@0.2.2

## 0.4.1

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-react-core@0.2.1
  - @johnhenry/aimatey-core@0.12.1

## 0.4.0

### Minor Changes

- b5a066b: `transformChunk` of `createChatHandler()` for Next.js gets the text of the answer with every frontend, before the frontend converts it (#457).
  - **OpenAI, Anthropic and Ollama frontends:** it was never called, without an error. If your route sets it, it starts to work now.
  - **Gemini, Generic and Chrome AI frontends:** (corrected; this text said that it works with them) every request to `createChatHandler()` fails with them in this version (#530).
  - **Mistral frontend:** it got the whole event (`data: {...}` and a blank line) and had to return one. Now it gets only the text. A function that takes the event apart has to be changed: `(event) => event.replace(...)` on the text still works, one that parses the JSON does not.
  - **Your own frontend that yields the text as a string or in `content`:** it still gets the text. If your frontend adds something to the text, the function no longer sees that part.
  - **`stream: false` in the body:** the answer went out unchanged. Now the function gets its whole text.

  A simple `text.replace(...)` is no safe filter for a stream: a word that comes in two chunks passes. Tool calls and their arguments are not changed, and middleware that caches or logs gets the text from before the change. The function must return a string; anything else, also a promise, now fails the request.

  For every other use there is the option `transformText` of `chat()`, `chatStream()`, `executeIR()` and `executeIRStream()` of a bridge, which this uses, and `transformStreamText()` and `transformResponseText()` in `aimatey-utils`. With the option, the answer has no `raw`, which has the old text in it.

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [3575109]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-core@0.12.0
  - @johnhenry/aimatey-react-core@0.2.0

## 0.3.2

### Patch Changes

- ac141ae: `createChatHandler()` for Next.js sends the stream of `MistralFrontendAdapter` as valid SSE. It wrapped each event again as a JSON string and added a second `data: [DONE]`, so `useChat` showed nothing. It now follows `yieldsFramedEvents`, as the HTTP handlers do.

  `yieldsFramedEvents` of `MistralFrontendAdapter` has the type `boolean`, not `true`. A subclass whose `fromIRStream()` yields raw text has to set it to `false`. Otherwise its text is sent as events, now in the Next.js handler too, and a model could write events of its own. The docs say what the flag promises.

- Updated dependencies [440a288]
- Updated dependencies [ac141ae]
- Updated dependencies [179b4e1]
  - @johnhenry/aimatey-react-core@0.1.15
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.3.1

### Patch Changes

- Updated dependencies [99f1b4f]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-utils@0.9.1
  - @johnhenry/aimatey-react-core@0.1.14

## 0.3.0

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

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1
  - @johnhenry/aimatey-react-core@0.1.13

## 0.2.0

### Minor Changes

- 4f5b4b3: When the client disconnects, the handler of `createChatHandler` cancels the request to the provider, with and without streaming (#367). Before, the provider went on to the end of an answer that nobody read.
  - `createSSEResponse` and `createStreamingResponse` close the stream that they read when the client disconnects. To also stop a provider that has not answered yet, pass `request.signal` to the bridge: `bridge.chatStream(body, { signal: request.signal })`.
  - A request without streaming whose client is gone is answered with status 499, and `onError` is not called for it.
  - `createChatAction` is unchanged: Next.js does not tell a server action that the client is gone.

### Patch Changes

- 2d5e955: The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

  New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.

- Updated dependencies [2d5e955]
  - @johnhenry/aimatey-utils@0.8.1
  - @johnhenry/aimatey-core@0.10.1

## 0.1.12

### Patch Changes

- Updated dependencies [c6ac2ed]
- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-react-core@0.1.12

## 0.1.11

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
- Updated dependencies [459f31b]
  - @johnhenry/aimatey-core@0.9.1
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-react-core@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-react-core@0.1.10

## 0.1.9

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-react-core@0.1.9

## 0.1.8

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-react-core@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-react-core@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [ce029c0]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [cee0de7]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-core@0.6.0
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-react-core@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-react-core@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-react-core@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-core@0.3.1
  - @johnhenry/aimatey-react-core@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [48c5c26]
- Updated dependencies [7be8792]
- Updated dependencies [223c37a]
- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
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
  - @johnhenry/aimatey-core@0.3.0
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-react-core@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-core@0.2.0
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-react-core@0.1.1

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
  - @johnhenry/aimatey-types@0.1.0
  - @johnhenry/aimatey-react-core@0.1.0

> Previously published as `ai.matey.react.nextjs`, last unscoped version `0.2.2`.

## 0.2.2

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
  - aimatey-react.core@0.2.2
  - aimatey-types@0.5.1

## 0.2.1

### Patch Changes

- f227db2: Lint hardening: previously-unlinted packages (cli, react-\*) now pass the strict ESLint config;
  fixed floating/misused promises in React hooks and CLI, case-block declarations, and unused
  variables. require-await and no-redundant-type-constituents re-enabled repo-wide.
- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [aef9f4a]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
  - aimatey-core@0.3.0
  - aimatey-react.core@0.2.1
