# @johnhenry/aimatey-cli

## 0.7.2

### Patch Changes

- 3b6d948: The examples in the comments and readmes name current models instead of retired ones, such as `claude-3-5-sonnet-20241022` and `gpt-4` (#638). Nothing else changes.
- Updated dependencies [b2f7e08]
- Updated dependencies [3b6d948]
- Updated dependencies [49be23c]
- Updated dependencies [9dd07dc]
- Updated dependencies [f4bb7dd]
- Updated dependencies [6684c8d]
- Updated dependencies [7910d6b]
- Updated dependencies [9616f7c]
- Updated dependencies [694c2d3]
- Updated dependencies [642857c]
  - @johnhenry/aimatey-core@0.19.0
  - @johnhenry/aimatey-utils@0.18.0
  - @johnhenry/aimatey-types@0.19.0
  - @johnhenry/aimatey-backend@0.24.0
  - @johnhenry/aimatey-frontend@0.14.3
  - @johnhenry/aimatey-http-core@0.13.0
  - @johnhenry/aimatey-models@0.8.1
  - @johnhenry/aimatey-errors@0.8.1

## 0.7.1

### Patch Changes

- 11408bc: **Changed default model of `FireworksAIBackendAdapter`**: a request without a model now goes to `accounts/fireworks/models/deepseek-v4p1-flash-1214`, a newer release of DeepSeek V4.1 Flash. `recommendedModel('fireworks')` and `ai-matey create-backend` offer it too. Compared with `deepseek-v4p1-flash`, the default until now:
  - **Price**: half, 0.15 / 0.60 USD per 1M tokens, and 0.003 instead of 0.006 for cached input.
  - **The same**: tools, images as input, a context of 1,048,576 tokens, and serverless.
  - **Different**: the answers, because it is another release. DeepSeek says that it calls several tools in one turn to save round trips, so your code must be able to handle more than one tool call in an answer.

  To keep the old model, set `defaultModel: 'accounts/fireworks/models/deepseek-v4p1-flash'`. It is still served, and stays in the catalog as `legacy`.

- 4c255c8: **Changed default model of `NVIDIABackendAdapter`** (#642): a request without a model now goes to `nvidia/nemotron-3.5-lightning-30b-a3b`. Before, it was `meta/llama-3.1-8b-instruct`, which NVIDIA stopped supporting on 2026-08-25 and no longer lists. `recommendedModel('nvidia')` and `ai-matey create-backend` offer the new model too.
  - The new model can think before it answers. A low `maxTokens` can then end the answer before its text starts.
  - NVIDIA's hosted API is for development and tests. For production you need an [NVIDIA AI Enterprise](https://docs.api.nvidia.com/nim/docs/product) licence.
  - To choose another model, set `defaultModel`, for example `new NVIDIABackendAdapter({ apiKey, defaultModel: 'nvidia/nemotron-3-ultra-550b-a55b' })`.
  - **If you run your own NIM** with `baseURL` and relied on the old default, set `defaultModel: 'meta/llama-3.1-8b-instruct'`.
  - The files that `create-backend` wrote earlier do not change: look at their `defaultModel`.

- Updated dependencies [11408bc]
- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
- Updated dependencies [4c255c8]
  - @johnhenry/aimatey-backend@0.23.0
  - @johnhenry/aimatey-models@0.8.0
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-core@0.18.0
  - @johnhenry/aimatey-http-core@0.12.0
  - @johnhenry/aimatey-types@0.18.1
  - @johnhenry/aimatey-frontend@0.14.2

## 0.7.0

### Minor Changes

- 912c214: **Changed default models**: some adapters sent a request without a model to one that the provider has retired or no longer lists (#629). Now they use:

  | Adapter                     | Before                                                                                           | Now                                                                                        |
  | --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
  | `GroqBackendAdapter`        | `llama-3.1-8b-instant` (shut down 2026-08-16)                                                    | `openai/gpt-oss-20b`, the replacement that Groq names                                      |
  | `SambaNovaBackendAdapter`   | `Meta-Llama-3.1-8B-Instruct` (removed 2026-04-14)                                                | `gpt-oss-120b`                                                                             |
  | `CerebrasBackendAdapter`    | `llama3.1-8b` (deprecated 2026-05-27, no longer listed)                                          | `gpt-oss-120b`, the replacement that Cerebras names                                        |
  | `AI21BackendAdapter`        | `jamba-1.5-mini` (deprecated 2025-05-06, no longer listed)                                       | `jamba-mini`                                                                               |
  | `DeepInfraBackendAdapter`   | `meta-llama/Meta-Llama-3.1-8B-Instruct` (deprecated 2026-07-16; the old name is still forwarded) | `meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo`, the replacement that DeepInfra names        |
  | `DeepSeekBackendAdapter`    | `deepseek-v4-flash` (retired; the old name is still accepted and forwarded)                      | `deepseek-flash`                                                                           |
  | `FireworksAIBackendAdapter` | `accounts/fireworks/models/deepseek-v4-flash` (not serverless: needs a deployment of your own)   | `accounts/fireworks/models/deepseek-v4p1-flash`, serverless, 0.30 / 1.20 USD per 1M tokens |
  | `InceptionBackendAdapter`   | `mercury-coder-small` (no longer listed)                                                         | `mercury-3`                                                                                |

  The new models can have other prices and answer differently. `gpt-oss` thinks before it answers, and DeepSeek Flash does so by default. The thinking counts as output tokens, so a low `maxTokens` can end the answer before its text starts. To choose the model yourself, set `defaultModel` in the config of the adapter or `parameters.model` in the request.

  **`ai-matey create-backend`** offers the recommended model of the catalog and writes it into the file. Before, it was a retired model for Anthropic, Gemini and Groq, for example. The files that it wrote earlier do not change: look at their `defaultModel`.

  **`embed()` of `TogetherAIBackendAdapter`** needs `parameters.model` now. Together removed the old default, `togethercomputer/m2-bert-80M-32k-retrieval`, on 2026-02-06 and lists no other serverless embedding model. Without a model you now get a `ValidationError` that says so.

  **Inception**: its [wind-down page](https://docs.inceptionlabs.ai/support/wind-down) says that the API stops serving requests after 2026-12-28. If you use it, move to another provider.

  **Fireworks**: if you have a deployment of the old default, keep it with `new FireworksAIBackendAdapter({ apiKey, defaultModel: 'accounts/fireworks/models/deepseek-v4-flash' })`. `recommendedModel('fireworks')` also returns `accounts/fireworks/models/deepseek-v4p1-flash` now. Before, it was `kimi-k2-instruct-0905`, which is not serverless either and is `legacy` now.

  **The fallback lists of `listModels()`** for Mistral, Gemini, Cohere and AI21, and `DEFAULT_OPENAI_MODELS`, now come from the catalog of `@johnhenry/aimatey-models`, without the retired models. Before, all models in the list of Mistral were retired. The entries no longer have a `description`.

  The catalog has the retirement of Mistral Small 3, Medium 3 and Large 2.1, of GPT-4.1 nano and of the old defaults above, and new entries for Jamba Large, Command A, Command R and Command R+.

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

- Updated dependencies [860fd8b]
- Updated dependencies [8098c61]
- Updated dependencies [664d0d9]
- Updated dependencies [912c214]
- Updated dependencies [8c21474]
- Updated dependencies [61353bf]
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-backend@0.22.0
  - @johnhenry/aimatey-models@0.7.0
  - @johnhenry/aimatey-core@0.17.0
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0
  - @johnhenry/aimatey-http-core@0.11.0
  - @johnhenry/aimatey-frontend@0.14.1

## 0.6.0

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

### Patch Changes

- Updated dependencies [b182427]
- Updated dependencies [aed1e92]
- Updated dependencies [59e2d23]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a7a96c5]
- Updated dependencies [59e2d23]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [6854b74]
- Updated dependencies [d62956d]
- Updated dependencies [49a7b78]
  - @johnhenry/aimatey-backend@0.21.0
  - @johnhenry/aimatey-frontend@0.14.0
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-core@0.16.0
  - @johnhenry/aimatey-http-core@0.10.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.5.1

### Patch Changes

- Updated dependencies [c024395]
- Updated dependencies [8c15842]
  - @johnhenry/aimatey-backend@0.20.1
  - @johnhenry/aimatey-http-core@0.9.0

## 0.5.0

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
- Updated dependencies [8bfaf94]
- Updated dependencies [3601dfd]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-backend@0.20.0
  - @johnhenry/aimatey-frontend@0.13.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-core@0.15.0
  - @johnhenry/aimatey-http-core@0.8.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.4.3

### Patch Changes

- Updated dependencies [6e3b6f8]
- Updated dependencies [1e0c9dc]
- Updated dependencies [a0f034e]
  - @johnhenry/aimatey-backend@0.19.0
  - @johnhenry/aimatey-frontend@0.12.0
  - @johnhenry/aimatey-utils@0.14.0
  - @johnhenry/aimatey-core@0.14.2
  - @johnhenry/aimatey-http-core@0.7.8

## 0.4.2

### Patch Changes

- Updated dependencies [f92cd00]
- Updated dependencies [f3c2b23]
- Updated dependencies [e8eb21f]
- Updated dependencies [7fc1886]
- Updated dependencies [e6c380d]
- Updated dependencies [b784e7e]
- Updated dependencies [a9a8586]
- Updated dependencies [3e151fc]
- Updated dependencies [fdcc8f8]
  - @johnhenry/aimatey-backend@0.18.0
  - @johnhenry/aimatey-frontend@0.11.0
  - @johnhenry/aimatey-utils@0.13.0
  - @johnhenry/aimatey-core@0.14.1
  - @johnhenry/aimatey-http-core@0.7.7

## 0.4.1

### Patch Changes

- 56ea99e: `MistralFrontendAdapter` takes a message whose `content` is `null` or missing as one without text, like `OpenAIFrontendAdapter`; the provider then decides (#543). A part of `content` that is no object, and an `image_url` or `document_url` without a URL, throw an `AdapterConversionError` that names the field. With `aimatey proxy --format mistral` that is a 400; all of these were a 500.

  When a backend throws a text and no `Error`, the bridge no longer says that a middleware failed.

- 16d3d41: Four errors that clients got in the wrong way:
  - Stop sequences that are neither a string nor a list of strings, such as `stop: 5`, are an error of the request in the OpenAI, Anthropic, Gemini and Ollama formats. The CLI proxy answers with 400, no longer with 500.
  - In the Gemini format, an error has the status of the provider in `code`. A 404 had `"code": 500` in the body.
  - `createChatHandler()` keeps the text of an error that `transformChunk` throws on the server. The browser gets a general text, also in a stream, and the error is logged or goes to `onError`.
  - `createChatHandler()` answers a request without messages with 400, also when `transformRequest` or `toRequest` leaves none. A stream had status 200 and then broke.

- Updated dependencies [016b544]
- Updated dependencies [28f8ccb]
- Updated dependencies [56ea99e]
- Updated dependencies [16d3d41]
- Updated dependencies [a29310a]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-backend@0.17.0
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-frontend@0.10.1
  - @johnhenry/aimatey-core@0.14.0
  - @johnhenry/aimatey-utils@0.12.1
  - @johnhenry/aimatey-http-core@0.7.6

## 0.4.0

### Minor Changes

- 79e0a5c: Tools work through `ai-matey proxy` (#525). Requests and answers go through the frontend adapter of the `--format` now.
  - `tools`, `tool_choice`, `thinking`, `cache_control`, tool calls and their results, images and documents reach the backend. Before, the proxy left them out without a warning, or passed them on in a form that backends do not read.
  - A stream has the format of the client. Before, every stream had that of OpenAI, also with `--format anthropic`, and calls of tools were missing in it.
  - With `--format gemini`, the model and the wish for a stream come from the URL. With `--format ollama`, `/api/chat` is streamed unless the request has `stream: false`, as in Ollama.
  - An error has the format of the client, and the status of the provider with its `Retry-After`. Before, each one was a 500. A provider that cannot be reached is a 502.
  - Some requests get a 400 now, with a text that says what is wrong. Before, they went to the provider: an empty list of messages, a value of the wrong type such as `temperature: "0.5"` or `stream: "true"`, the old role `function`, tools of the type `custom`, a file by `file_id`, and content that the adapter does not know. Numbers out of the limits still go to the provider, which decides.
  - An empty system message is left out.
  - An unknown `--format` is an error at the start, not for each request.

### Patch Changes

- c402d91: `aimatey proxy` answers with a 502 when the connection to the provider breaks before the first chunk of a stream, as it does without a stream.
- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [79e0a5c]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-backend@0.16.0
  - @johnhenry/aimatey-frontend@0.10.0
  - @johnhenry/aimatey-core@0.13.0
  - @johnhenry/aimatey-errors@0.5.9
  - @johnhenry/aimatey-http-core@0.7.5

## 0.3.3

### Patch Changes

- Updated dependencies [a5e6515]
- Updated dependencies [00f4964]
- Updated dependencies [00f4964]
- Updated dependencies [eb6f9bc]
- Updated dependencies [a7cf2f8]
- Updated dependencies [4c55ff9]
- Updated dependencies [91e49ed]
- Updated dependencies [91e49ed]
- Updated dependencies [a7cf2f8]
  - @johnhenry/aimatey-backend@0.15.0
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-frontend@0.9.0
  - @johnhenry/aimatey-core@0.12.1
  - @johnhenry/aimatey-errors@0.5.8

## 0.3.2

### Patch Changes

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [b2e2621]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [2c66929]
- Updated dependencies [831ec3a]
- Updated dependencies [b5a066b]
- Updated dependencies [a5d7242]
- Updated dependencies [7cbad5b]
- Updated dependencies [5f3dd3e]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-backend@0.14.0
  - @johnhenry/aimatey-frontend@0.8.0
  - @johnhenry/aimatey-core@0.12.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.3.1

### Patch Changes

- 08a9640: The help of `convert-response` starts the CLI with `npx @johnhenry/aimatey-cli`, the name of the package.
- 14d4b56: `ai-matey create-backend` writes modules that load. Before, every module imported from `@johnhenry/aimatey/adapters/backend`, which does not exist; now it imports the adapter from its own package (`@johnhenry/aimatey-backend/groq`, `@johnhenry/aimatey-native-apple`, ...), and the command prints which package to install.

  Also fixed in the generated modules:
  - Anthropic: the base URL had no `/v1`, so every request failed.
  - OpenAI: the organization is sent as the `OpenAI-Organization` header, and `OPENAI_ORG` is read even without an answer in the wizard. It had no effect before.
  - node-llamacpp: the wizard always asks for the model path, and a module without one reads `LLAMACPP_MODEL_PATH`.
  - Apple: the sampling mode `default` does not exist and is no longer written.
  - Quotes and backslashes in an answer no longer break the module.

  The wizard accepts decimal numbers and 0, `--base-url` works for Hugging Face and is refused for providers without a base URL, and options that no adapter reads (`maxRetries`, and `timeout` for Hugging Face) are gone. `timeout` is now described as what it is: the timeout for listing models.

- 3483a1c: `ai-matey proxy` stops the request to the backend when the client disconnects, for chat, streams and decisions. Before, the backend went on until its answer was complete. A disconnect is not logged as an error.
- Updated dependencies [8aec91b]
- Updated dependencies [99f1b4f]
- Updated dependencies [62befd8]
- Updated dependencies [74a2c68]
- Updated dependencies [d950930]
- Updated dependencies [139f657]
- Updated dependencies [6e4d614]
- Updated dependencies [fd42029]
- Updated dependencies [22896ee]
  - @johnhenry/aimatey-backend@0.13.1
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-frontend@0.7.2
  - @johnhenry/aimatey-core@0.11.1
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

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

- Updated dependencies [f75eaba]
- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [acf081e]
- Updated dependencies [a820d69]
- Updated dependencies [62710fd]
- Updated dependencies [7ae0f80]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-backend@0.13.0
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-core@0.11.0
  - @johnhenry/aimatey-types@0.13.1
  - @johnhenry/aimatey-frontend@0.7.1

## 0.2.11

### Patch Changes

- Updated dependencies [c08e994]
- Updated dependencies [dc6a781]
- Updated dependencies [2d5e955]
- Updated dependencies [ef0b1e5]
  - @johnhenry/aimatey-backend@0.12.0
  - @johnhenry/aimatey-utils@0.8.1
  - @johnhenry/aimatey-core@0.10.1
  - @johnhenry/aimatey-frontend@0.7.0

## 0.2.10

### Patch Changes

- Updated dependencies [c6ac2ed]
- Updated dependencies [08aab3d]
- Updated dependencies [410d3dc]
- Updated dependencies [040073f]
- Updated dependencies [1cdf328]
- Updated dependencies [c031f26]
- Updated dependencies [c76f13b]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-core@0.10.0
  - @johnhenry/aimatey-backend@0.11.0
  - @johnhenry/aimatey-frontend@0.6.4
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.2.9

### Patch Changes

- 459f31b: - cli: `ai-matey --version` and `--help` report the package version instead of 0.0.0.
  - aimatey: `VERSION` matches the package version; the published `repository` field points at `johnhenry/aimatey`.
  - native-apple: builds and type-checks when `@johnhenry/apple-foundation-models` is installed (#280).
  - tool-protocols: the optional `@johnhenry/andbox` peer is now `>=0.1.0`.
- Updated dependencies [cd7e413]
- Updated dependencies [459f31b]
- Updated dependencies [ddfa7f8]
- Updated dependencies [459f31b]
- Updated dependencies [8b628ab]
- Updated dependencies [03d3f62]
- Updated dependencies [76217e8]
- Updated dependencies [83bbe43]
- Updated dependencies [c33d28a]
- Updated dependencies [8a6354e]
- Updated dependencies [92eecd4]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
- Updated dependencies [44ecf2e]
- Updated dependencies [459f31b]
- Updated dependencies [ba569cb]
- Updated dependencies [def1eed]
- Updated dependencies [27b1438]
- Updated dependencies [c87c6c3]
  - @johnhenry/aimatey-backend@0.10.4
  - @johnhenry/aimatey-core@0.9.1
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4
  - @johnhenry/aimatey-frontend@0.6.3

## 0.2.8

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [3945d75]
- Updated dependencies [dea27df]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-backend@0.10.3
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-core@0.9.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-frontend@0.6.2
  - @johnhenry/aimatey-errors@0.5.3

## 0.2.7

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-core@0.8.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4
  - @johnhenry/aimatey-backend@0.10.2
  - @johnhenry/aimatey-frontend@0.6.1

## 0.2.6

### Patch Changes

- 2c26308: OpenAI frontend: a failed stream no longer ends silently as if it had finished. An IR `error` chunk (or a stream that throws) now yields a final `{ error: { message, type, param, code } }` frame, the shape OpenAI-compatible servers send as `data: {"error": ...}` and that the OpenAI SDKs raise; nothing is emitted after it. An upstream OpenAI error's own `type`/`code` (from the IR error's `details`) are kept. `fromIRStream` now yields `OpenAIStreamEvent` (`OpenAIStreamChunk | OpenAIStreamError`); use the new `isOpenAIStreamError()` guard before reading `choices`. The OpenAI SDK wrapper raises the error frame as an `AdapterError` (`STREAM_ERROR`), and the CLI's `toOpenAIStream` is typed accordingly.
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-frontend@0.6.0
  - @johnhenry/aimatey-core@0.7.0
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3
  - @johnhenry/aimatey-backend@0.10.1

## 0.2.5

### Patch Changes

- Updated dependencies [3a31c05]
  - @johnhenry/aimatey-backend@0.10.0
  - @johnhenry/aimatey-frontend@0.5.0

## 0.2.4

### Patch Changes

- Updated dependencies [b77cb17]
- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
- Updated dependencies [ba9e690]
  - @johnhenry/aimatey-backend@0.9.0
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-core@0.6.2
  - @johnhenry/aimatey-utils@0.6.2
  - @johnhenry/aimatey-frontend@0.4.2

## 0.2.3

### Patch Changes

- Updated dependencies [5652650]
  - @johnhenry/aimatey-backend@0.8.0

## 0.2.2

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-backend@0.7.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-core@0.6.1
  - @johnhenry/aimatey-utils@0.6.1
  - @johnhenry/aimatey-frontend@0.4.1

## 0.2.1

### Patch Changes

- Updated dependencies [fa0705f]
  - @johnhenry/aimatey-backend@0.6.0

## 0.2.0

### Minor Changes

- 5958026: Typed decisions in the CLI. New `ai-matey decide` command asks choice / score / noul questions about a state (`--question name:type:"instructions":options`, `--questions @file.json`, `--state`, `--image`, `--batch @file.jsonl`, table or `--json` output, exit code 2 on a `ValidationError`). The proxy now routes by path: POSTs to `/v1/systemone`, `/v1/decisions` and `/v1/evaluate` go to `backend.decide()` in the TypeSafe, OpenRouter and Vercel dialects (reusing the client dialect table), and it accepts decision-only backends, answering chat paths with a 404 instead of refusing to start. `ai-matey emulate-ollama run` asks a decision model "Is the following true?" as a single noul question. The wire codec (`wireToDecisionRequest`, `decisionResponseToWire`, `decisionErrorToWire`, `decisionEscalationHeaders`) is exported.

### Patch Changes

- ce029c0: `Bridge.decide()` and `decideBatch()` accept `options.images` and put them on the `IRDecisionRequest`; a backend without `decisionImages` still rejects them at validation. The decision wrappers (`createTypeSafeClient`, `createDecide`, `createDecisionModel`) no longer refuse image requests when the Bridge's frontend differs from the wrapper's, and the `decide` CLI passes `--image` through the option instead of a middleware.
- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [291c3a5]
- Updated dependencies [a75dfb1]
- Updated dependencies [f787563]
- Updated dependencies [bb94242]
- Updated dependencies [3a3c98b]
- Updated dependencies [3a3c98b]
- Updated dependencies [3a3c98b]
- Updated dependencies [ce029c0]
- Updated dependencies [ce029c0]
- Updated dependencies [b74fe24]
- Updated dependencies [b74fe24]
- Updated dependencies [b74fe24]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [e853983]
- Updated dependencies [ed1278a]
- Updated dependencies [902e408]
- Updated dependencies [5936850]
- Updated dependencies [5936850]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [07d9bc7]
- Updated dependencies [af22382]
- Updated dependencies [12505e8]
- Updated dependencies [cee0de7]
- Updated dependencies [cee0de7]
- Updated dependencies [c115285]
- Updated dependencies [88ce5c7]
- Updated dependencies [88ce5c7]
- Updated dependencies [63bf805]
- Updated dependencies [59f7fbe]
- Updated dependencies [59f7fbe]
- Updated dependencies [59f7fbe]
- Updated dependencies [d28c9a8]
- Updated dependencies [e501444]
  - @johnhenry/aimatey-core@0.6.0
  - @johnhenry/aimatey-types@0.7.0
  - @johnhenry/aimatey-utils@0.6.0
  - @johnhenry/aimatey-backend@0.5.0
  - @johnhenry/aimatey-errors@0.3.0
  - @johnhenry/aimatey-frontend@0.4.0

## 0.1.5

### Patch Changes

- 22dc8ca: Add a typed-decision capability, sibling to chat and embeddings, plus a backend/frontend adapter pair for TypeSafe's Jev.

  A typed-decision request ("System One" models: TypeSafe's Jev, ConvAI's Laya) sends a state and a set of typed questions (`choice`/`score`/`noul`) and gets back typed answers with calibrated probabilities in a single forward pass -- no generated text, nothing to parse. This is not a chat variant: it has its own IR (`IRDecisionRequest`/`IRDecisionResponse` in `decisions.ts`, mirroring `embeddings.ts`), its own `Bridge.decide()`/`useDecision()` entry point, and its own capability flags (`IRCapabilities.decisions`/`decisionModels`).

  **Breaking-adjacent, but backward compatible for every existing implementer:** `BackendAdapter.fromIR`/`toIR`/`execute`/`executeStream` are now optional. A decision-only backend (like the new `TypeSafeBackendAdapter`) implements only `metadata` and `decide()` -- it is not forced to fake a chat capability it doesn't have. Every existing chat backend still implements all four; nothing changes for it. `Bridge`/`Router`/the SDK wrappers (`packages/wrapper`) and the CLI's `ollama run`/proxy server now check for chat support up front and throw a clear `UNSUPPORTED_FEATURE` error if a decision-only backend is used somewhere that requires chat, instead of a raw "not a function" crash.

  New: `TypeSafeBackendAdapter` (`packages/backend/src/providers/typesafe.ts`) calling Jev's real `/systemone` API, and `TypeSafeFrontendAdapter` (`packages/frontend/src/adapters/typesafe.ts`) translating `@typesafe-ai/sdk`-shaped `systemOne()` calls into the Decision IR -- deliberately not an implementation of the (chat-typed) `FrontendAdapter` interface, since a decision request isn't a chat request in a costume.

- Updated dependencies [6f5e0a9]
- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-frontend@0.3.0
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-utils@0.5.0
  - @johnhenry/aimatey-core@0.5.0
  - @johnhenry/aimatey-backend@0.4.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.1.4

### Patch Changes

- Updated dependencies [9f1e9e5]
- Updated dependencies [c26ae12]
- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-core@0.4.0
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-utils@0.4.0
  - @johnhenry/aimatey-backend@0.3.1
  - @johnhenry/aimatey-errors@0.2.2
  - @johnhenry/aimatey-frontend@0.2.1

## 0.1.3

### Patch Changes

- Updated dependencies [7368d9a]
- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [9ac5666]
- Updated dependencies [2ef419e]
- Updated dependencies [5596299]
- Updated dependencies [5596299]
  - @johnhenry/aimatey-backend@0.3.0
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-utils@0.3.0
  - @johnhenry/aimatey-frontend@0.2.0
  - @johnhenry/aimatey-core@0.3.1
  - @johnhenry/aimatey-errors@0.2.1

## 0.1.2

### Patch Changes

- Updated dependencies [f8df89f]
- Updated dependencies [48c5c26]
- Updated dependencies [7be8792]
- Updated dependencies [223c37a]
- Updated dependencies [3467132]
- Updated dependencies [a505d09]
- Updated dependencies [681fa2d]
- Updated dependencies [22b9273]
- Updated dependencies [32415cc]
- Updated dependencies [700469b]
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
  - @johnhenry/aimatey-backend@0.2.0
  - @johnhenry/aimatey-core@0.3.0
  - @johnhenry/aimatey-types@0.3.0
  - @johnhenry/aimatey-utils@0.2.0
  - @johnhenry/aimatey-errors@0.2.0
  - @johnhenry/aimatey-frontend@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [6e79fa1]
- Updated dependencies [213b23e]
- Updated dependencies [0ac4957]
  - @johnhenry/aimatey-core@0.2.0
  - @johnhenry/aimatey-types@0.2.0
  - @johnhenry/aimatey-errors@0.1.1
  - @johnhenry/aimatey-utils@0.1.1
  - @johnhenry/aimatey-backend@0.1.1
  - @johnhenry/aimatey-frontend@0.1.1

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
  - @johnhenry/aimatey-backend@0.1.0
  - @johnhenry/aimatey-frontend@0.1.0

> Previously published as `ai.matey.cli`, last unscoped version `0.2.3`.

## 0.2.3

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
  - aimatey-backend@0.7.2
  - aimatey-core@0.3.3
  - aimatey-errors@0.2.1
  - aimatey-frontend@0.4.1
  - aimatey-types@0.5.1
  - aimatey-utils@0.4.2

## 0.2.2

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
- Updated dependencies [58ebc03]
- Updated dependencies [c7693ac]
  - aimatey-types@0.3.0
  - aimatey-utils@0.3.0
  - aimatey-core@0.3.0
  - aimatey-backend@0.3.0
  - aimatey-frontend@0.3.0
