# @johnhenry/aimatey-http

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
  - @johnhenry/aimatey-http-core@0.13.0
  - @johnhenry/aimatey-errors@0.8.1

## 0.9.1

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-http-core@0.12.0
  - @johnhenry/aimatey-types@0.18.1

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
  - @johnhenry/aimatey-http-core@0.11.0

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

### Patch Changes

- 59e2d23: An `onError` that only sets a status below 400, such as `res.status(200)`, and sends nothing no longer leaves the request without an answer in Node.js and Express. With every server, the client gets the built-in answer with the status of the error and a general text. A status of 300 to 399 with a `Location` header is still sent as a redirect. An `onError` that sets the status 200 and answers later must return a promise that waits for its answer.
- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [59e2d23]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [6854b74]
- Updated dependencies [d62956d]
- Updated dependencies [49a7b78]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-core@0.16.0
  - @johnhenry/aimatey-http-core@0.10.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.7.0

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

### Patch Changes

- Updated dependencies [8c15842]
  - @johnhenry/aimatey-http-core@0.9.0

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
  - @johnhenry/aimatey-http-core@0.8.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.5.8

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-core@0.14.2
  - @johnhenry/aimatey-http-core@0.7.8

## 0.5.7

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1
  - @johnhenry/aimatey-http-core@0.7.7

## 0.5.6

### Patch Changes

- Updated dependencies [016b544]
- Updated dependencies [56ea99e]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1
  - @johnhenry/aimatey-http-core@0.7.6

## 0.5.5

### Patch Changes

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-http-core@0.7.5

## 0.5.4

### Patch Changes

- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-core@0.12.1
  - @johnhenry/aimatey-http-core@0.7.4

## 0.5.3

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
  - @johnhenry/aimatey-http-core@0.7.3

## 0.5.2

### Patch Changes

- 9dfddbb: A stream that fails after its first chunk no longer looks complete to the client.
  - The Node.js, Express, Fastify and Koa adapters ended the response in the normal way when the stream threw an error, so a client got a part of the answer without a sign of it. Now the connection breaks off, as with Hono and Deno, and reading the body fails. On HTTP/2 only that stream is reset. The Express adapter now logs the error too, as the others do. This is for streams that throw, such as those of a frontend of your own; most frontends send an event for the error, and that stays.
  - `ChromeAIFrontendAdapter` dropped the error of a stream, and the handlers sent `data: [DONE]` after it. Its format has no event for an error, so `fromIRStream()` now throws an `AdapterError`.
  - Text that a slow client has not taken yet can get lost at the break. With the `compression` middleware, so can text that is still in its buffer.

- Updated dependencies [9dfddbb]
- Updated dependencies [ac141ae]
- Updated dependencies [179b4e1]
  - @johnhenry/aimatey-http-core@0.7.2
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.5.1

### Patch Changes

- 66b00c4: Readme: the examples for Express, Fastify, Hono, Node and Deno run. They called the handlers with `new` and a `.handler()` that does not exist. New: Koa.
- 20d84fd: WebSocket: a cancelled stream counts for `maxConcurrentStreams` until it has ended. Before, its place was free at once, also when the backend did not stop. A request that comes meanwhile waits for the place, and gets an `error` when it is not free after 10 seconds.
- Updated dependencies [99f1b4f]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-http-core@0.7.1
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-utils@0.9.1

## 0.5.0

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

- f39f4e1: The Hono adapter no longer keeps a `Content-Length` that the application set before the handler. It was the length of another body, so clients cut off or refused the answer.
- 2140f05: Hono 3 and 4.0: a streamed answer keeps the headers that a middleware set with `c.header()` before the handler, such as cookies. Later versions of Hono already kept them.
- d22c489: Hono: JSON answers, error answers and CORS preflight answers keep the headers that the application set with `c.header()` before the handler. Only streams kept them before.
- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-http-core@0.7.0
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1

## 0.4.0

### Minor Changes

- 99e4279: `HonoMiddleware` works with Hono 5, and the peer range includes `^5.0.0` (#372). Before, every request with a JSON body was answered with status 500 there.
  - The middleware no longer replaces `body` on the Hono context with the parsed body, so `c.body()` keeps working after it. A handler that read the parsed body from `c.body` can use `await c.req.json()` on Hono 3.6 and later, which keeps the body. On 3.0.0 to 3.4.0 the body can be read only once, and the middleware has read it.
  - New: `HonoRequestAdapter.setBody(body)`. A body that the application assigned to the context itself is still read, on Hono 3 and 4.

### Patch Changes

- edb5cfa: `HonoMiddleware` streams with the content type `text/event-stream` on every supported version of Hono (#389). On 3.0.0, 3.12.12 and 4.0.0 it was `text/plain`, which a browser's `EventSource` refuses, and the other headers of the answer, such as those for CORS, were missing.
- 2d5e955: The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

  New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.

- Updated dependencies [2d5e955]
  - @johnhenry/aimatey-utils@0.8.1
  - @johnhenry/aimatey-core@0.10.1

## 0.3.0

### Minor Changes

- 4b0b8b6: **Behaviour change:** when the client disconnects, the request to the provider is stopped at once, for Node, Express, Fastify, Koa, Hono and Deno, and in `handleStreamingRequest` (#358). Before, a stream went on until the provider sent its next chunk, and a request without streaming always ran to its end.
  - An application that counted on the answer being finished after the client had left, for example to store it from a middleware, has to call the bridge itself.
  - `onError` is not called for a request whose client is gone.
  - New in `aimatey-http-core`: the optional `signal` on `GenericResponse`, which the handler passes to `chat()`, `chatStream()` and `embed()`, and `createDisconnectSignal(res)`, which makes it for a Node.js response. If Node.js closes the connection because it was idle for too long (the `timeout` option), the reason is a `TimeoutError`, and a `Router` counts it as a failure. A custom `GenericResponse` without `signal` works as before.

### Patch Changes

- Updated dependencies [c6ac2ed]
- Updated dependencies [4b0b8b6]
- Updated dependencies [388f84c]
- Updated dependencies [e3a5016]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-http-core@0.6.0
  - @johnhenry/aimatey-types@0.13.0

## 0.2.3

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [83bbe43]
- Updated dependencies [459f31b]
  - @johnhenry/aimatey-core@0.9.1
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-http-core@0.5.3

## 0.2.2

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-http-core@0.5.2

## 0.2.1

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-http-core@0.5.1

## 0.2.0

### Minor Changes

- 2c26308: Anthropic `/messages` streams through the request handler (Node, Express, Fastify, Koa, Hono, Deno) are now framed as Anthropic's API frames them: named events (`event: message_start`, `content_block_delta`, … `message_stop`) and no trailing `data: [DONE]`. Previously they were bare `data:` lines ending in `data: [DONE]`, which Anthropic's SDKs don't expect. `handleStreamingRequest(…, 'anthropic')` already did this and is unchanged.
- 2c26308: Streams are now framed the way each API frames them, instead of always as SSE ending in `data: [DONE]`:
  - Gemini `…:streamGenerateContent?alt=sse`: SSE `data:` lines, no `[DONE]`. Without `alt=sse` (and for `:generateContent`): one JSON array (`application/json`). A `:streamGenerateContent` URL streams with no `stream` field in the body, as Gemini clients send it.
  - Ollama `/api/chat`, `/api/generate`: NDJSON (`application/x-ndjson`), one object per line, no `[DONE]`.
  - OpenAI `/chat/completions` and every other path: unchanged (SSE ending in `data: [DONE]`).

  Each API also decides _whether_ to stream its own way, and the request handler now follows it: Ollama's `/api/chat` and `/api/generate` stream unless the body says `stream: false` (Ollama's default is `true`; previously a body without `stream` got one JSON response). For Gemini URLs (`…/models/{model}:generateContent` or `:streamGenerateContent`) the model named in the URL is put into the body as `model` when the body has none, so the Gemini frontend routes it.

  http-core exports `createStreamFramer`, `detectStreamFraming`, `isGeminiStreamURL`, `geminiModelFromURL`, `requestWantsStream`, `streamHeaders` and the `StreamFraming` type. `GenericResponse.stream()` takes an optional second argument `{ framing }`, which the Node, Express, Fastify, Koa, Hono and Deno adapters honour; without it they behave as before.

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-http-core@0.5.0
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0

## 0.1.7

### Patch Changes

- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-http-core@0.4.2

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
- Updated dependencies [88df633]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-core@0.6.0
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-http-core@0.4.0

## 0.1.5

### Patch Changes

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-http-core@0.3.2

## 0.1.4

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-http-core@0.3.1

## 0.1.3

### Patch Changes

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [2ef419e]
- Updated dependencies [8f9cd1c]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-http-core@0.3.0
  - @johnhenry/aimatey-core@0.3.1

## 0.1.2

### Patch Changes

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

- 9b7b9c7: Fix SSE streaming over the Node, Koa and Fastify HTTP adapters, which emitted zero chunks
  and never closed the connection.

  **The per-chunk guard contradicted the setup it was guarding.** `NodeResponseAdapter.stream()`
  calls `sendSSEHeaders()`, which flushes the response headers and sets `headersSent`. The loop
  that follows was guarded by `if (!this.isWritable()) break;`, and `isWritable()` was
  `res.writable && !res.headersSent`. So the guard was false on the _first_ iteration, every
  time: the loop broke before writing anything, and because the `break` skipped the tail, the
  `[DONE]` sentinel was never written and `res.end()` was never called. Against a real server a
  streaming request returned `200` with correct SSE headers, an empty body, and a socket that
  stayed open until it timed out. Every streaming request through these adapters behaved this
  way — the feature had never worked.

  `headersSent` is simply the wrong term in a per-chunk writability check. Once streaming has
  started, headers being sent is the _expected_ state, not a reason to stop. The check the loop
  wants is whether the socket is still usable, so `isWritable()` is now
  `res.writable && !res.writableEnded && !res.destroyed` — the same question
  `canStillRespond()` in `node/listener.ts` already asks of the same socket.

  **`!headersSent` was genuinely needed, but one level up.** It is a pre-flight concern: once
  the status line is on the wire it can no longer be changed, so a _new_ response cannot begin.
  It now lives in a private `canStartResponse()` that `send()` and the top of `stream()` call,
  which is exactly the predicate those two call sites evaluated before. Their behaviour is
  unchanged; only the per-chunk guards inside the loop got the corrected meaning. In particular
  `send()` still refuses to write a JSON body over a response whose headers have already gone
  out, so an error surfacing after a stream has begun cannot trigger `ERR_HTTP_HEADERS_SENT`.

  The only callers of `isWritable()` outside the adapters are the two rate-limit checks in
  `CoreHTTPHandler.handle()`. Both run before anything has been written, where the old and new
  predicates agree, so neither is affected.

  **Koa and Fastify shared the defect and are fixed the same way.** `KoaResponseAdapter` drives
  the same `ServerResponse` through the same SSE helpers, and its `ctx.response.headerSent` goes
  true for the same reason. `FastifyResponseAdapter` folded its own `_headersSent` flag into
  `isWritable()` and then set that flag two lines above the loop, so its guard was
  unconditionally false — the same bug without even depending on the socket's real state. Both
  were confirmed broken against real servers before the change and correct after.

  The Express, Deno and Hono adapters are _not_ affected. Express has the same predicate in its
  `isWritable()` but its streaming loop consults `res.writable` directly rather than going
  through it; Deno and Hono build a `ReadableStream` whose body loop never consults
  `isWritable()` at all. All three were verified streaming correctly over real sockets and are
  left alone.

  Covered by tests that drive real servers over real sockets. The existing adapter suites build
  hand-rolled mock `res` objects with no `headersSent` property at all, so `!res.headersSent`
  read `!undefined` → `true`, the guard passed, and the mock happily recorded chunks: those
  tests pass identically with and without this fix. This is the same reason the four defects
  fixed in #43 went unnoticed. Each new test asserts all three symptoms together — that data
  lines arrive, that the `[DONE]` sentinel is written, and that the response actually ends —
  because a chunk-count assertion alone still passes against a socket left hanging open.

  Fixes #89.

- Updated dependencies [48c5c26]
- Updated dependencies [7be8792]
- Updated dependencies [223c37a]
- Updated dependencies [3467132]
- Updated dependencies [681fa2d]
- Updated dependencies [30629d4]
- Updated dependencies [f8d20bf]
- Updated dependencies [eb8580b]
- Updated dependencies [9b31fc4]
- Updated dependencies [7310960]
- Updated dependencies [9fd19f4]
- Updated dependencies [8b89edb]
- Updated dependencies [e800f3d]
- Updated dependencies [582a4e5]
- Updated dependencies [c06df51]
- Updated dependencies [71e5631]
  - @johnhenry/aimatey-core@0.3.0
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-http-core@0.2.0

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

- Updated dependencies [bc0b9ea]
- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-http-core@0.1.1
  - @johnhenry/aimatey-core@0.2.0
  - @johnhenry/aimatey-types@0.2.0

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
  - @johnhenry/aimatey-http-core@0.1.0

> Previously published as `ai.matey.http`, last unscoped version `0.3.1`.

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
  - aimatey-http.core@0.3.1
  - aimatey-types@0.5.1

## 0.3.0

### Minor Changes

- d3fd2e2: Production HTTP endpoints: built-in `/health` + `/health/ready` + `/health/live`, Prometheus
  `/metrics`, OpenAI-compatible `/v1/embeddings`, per-route rate limits via `RouteConfig.rateLimit`,
  and a zero-dependency WebSocket streaming subpath (`aimatey-http/websocket`).

### Patch Changes

- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [d3fd2e2]
- Updated dependencies [f227db2]
- Updated dependencies [2912b7d]
- Updated dependencies [aef9f4a]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
  - aimatey-types@0.3.0
  - aimatey-core@0.3.0
  - aimatey-http.core@0.3.0

## 0.2.1

### Patch Changes

- Fix HTTP streaming implementation for Express
  - Implement SSE streaming manually for Express compatibility
  - Remove dependency on sendSSEHeaders/sendSSEChunk/sendSSEDone helpers
  - Add flushHeaders() call to ensure headers are sent immediately
  - Write chunks in proper SSE format: data: {json}\n\n
  - Send [DONE] marker when stream completes

  Verified working with OpenAI backend successfully streaming chunks.
