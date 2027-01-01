# @johnhenry/aimatey-frontend

## 0.14.3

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

## 0.14.2

### Patch Changes

- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1

## 0.14.1

### Patch Changes

- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.14.0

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

## 0.13.0

### Minor Changes

- e273b37: A client no longer gets the name of the adapter, such as `aws-bedrock-backend`, as the `model` of an answer from Bedrock, Cohere or Replicate, whose APIs do not name the model (#586). It gets the model that was asked for: the one of the request, after a router may have changed it, or the default of the backend. For an ARN of Bedrock it is only the last part, without the number of the account. Clients of the Mistral and Ollama formats got `mistral-small` or `unknown`.

  An ARN as the model of Bedrock is now one segment of the address, with its `/` encoded as the API wants it. An ARN that you encoded yourself stays as it is.

  In the IR it is `provenance.requestedModel`. `provenance.servedModel` stays empty for these, as it says what the provider reported. `resolveModelName()` of `aimatey-types` reads both.

### Patch Changes

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.12.0

### Minor Changes

- 6e3b6f8: An Anthropic client gets the citations of an answer from the Anthropic backend (#575), plain and in a stream, where each text is a block of its own then, as the API has it. When the client sends the answer back with the next request, they go along. Before, the answer came without them.

  In the IR they are in `providerMetadata.anthropic.citations` of a text block, and a stream has them in `metadata` chunks. The content of an answer with one text is a list and not a string if that text has citations. Other clients and providers get the text as before. `mapContentText()` of `aimatey-utils`, which the redaction of the validation middleware uses, changes the quotes in citations too. With `transformText` of the `Bridge`, an answer has no citations, as they quote the text from before.

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0

## 0.11.0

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

### Patch Changes

- fdcc8f8: - OpenAI's regional hosts, such as `eu.api.openai.com`, count as OpenAI: with them as `baseURL`, `clientFields` and `decisions` of the OpenAI backend are on by default, and audio is checked for the formats that OpenAI takes.
  - A plain answer without `usage` no longer fails with the Mistral, Fireworks, AWS Bedrock and Anthropic backends, nor a stream of the Anthropic one. Its `usage` is `undefined`, so it is now optional in the types of these answers.
  - The Mistral backend sends `stopSequences`, as `stop`. Replicate cannot, and has a warning.
  - The Mistral frontend passes `stop` on, and refuses a `content` that is neither text nor a list.
- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0

## 0.10.1

### Patch Changes

- 56ea99e: `MistralFrontendAdapter` takes a message whose `content` is `null` or missing as one without text, like `OpenAIFrontendAdapter`; the provider then decides (#543). A part of `content` that is no object, and an `image_url` or `document_url` without a URL, throw an `AdapterConversionError` that names the field. With `aimatey proxy --format mistral` that is a 400; all of these were a 500.

  When a backend throws a text and no `Error`, the bridge no longer says that a middleware failed.

- 16d3d41: Four errors that clients got in the wrong way:
  - Stop sequences that are neither a string nor a list of strings, such as `stop: 5`, are an error of the request in the OpenAI, Anthropic, Gemini and Ollama formats. The CLI proxy answers with 400, no longer with 500.
  - In the Gemini format, an error has the status of the provider in `code`. A 404 had `"code": 500` in the body.
  - `createChatHandler()` keeps the text of an error that `transformChunk` throws on the server. The browser gets a general text, also in a stream, and the error is logged or goes to `onError`.
  - `createChatHandler()` answers a request without messages with 400, also when `transformRequest` or `toRequest` leaves none. A stream had status 200 and then broke.

- Updated dependencies [016b544]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-utils@0.12.1

## 0.10.0

### Minor Changes

- 28d1ba4: The numbers of the prompt cache reach clients in the other formats, in answers and at the end of streams (#524): OpenAI's `usage.prompt_tokens_details` has `cached_tokens` and `cache_write_tokens`, Mistral's has `cached_tokens`, and Gemini's `usageMetadata` has `cachedContentTokenCount`. They are there only when the backend gave such numbers, as the Anthropic one does.

  `totalUsage` of `createChat()` and of `runTools()` adds them up in `details`. The new `addUsage()` and `cachedTokens()` in aimatey-utils do this. `chat.totalUsage` is now a new object after each request; one that you kept no longer changes.

### Patch Changes

- 1d0e4e1: `OpenAIBackendAdapter` sends audio of the type `audio/mpeg` as `mp3`, and `audio/x-wav` or `audio/wave` as `wav` (#529). It sent `mpeg` and `x-wav`, which the API refuses. The API takes no other formats, so for those the model gets a note, and the client a warning. Another server behind `baseURL` still gets them, as some take more: `audio/ogg` as `ogg`, `audio/x-flac` as `flac`, `audio/mp4` as `m4a`.

  `GeminiBackendAdapter` sends each name of WAV as `audio/wav`. `OpenAIFrontendAdapter` uses the same names in answers.

  New in `aimatey-utils`: `audioFormat(mediaType)`, which returns `'mp3'`, `'wav'` or `undefined`.

- 79e0a5c: Requests that the APIs take, and that the frontends refused or cut:
  - `OpenAIFrontendAdapter` takes `max_completion_tokens` and the role `developer`, the newer names of `max_tokens` and `system`. Before, the limit was left out, and a request with that role was refused.
  - `OpenAIFrontendAdapter` takes `refusal` parts as text, and `file` parts with `file_data` as documents. For a file by `file_id`, tools of the type `custom` and other unknown parts, the error now names them. It spoke of a missing `image_url`.
  - `MistralFrontendAdapter` takes `image_url` blocks, with the URL as a string or in an object, and `document_url` blocks.
  - `OllamaFrontendAdapter` takes a `num_predict` of 0 or less as no limit. It refused the request.

- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.9.0

### Minor Changes

- 00f4964: Prompt caching of the Anthropic API works through this package (#497). `cache_control` on messages, `system`, tools and the whole request reaches the API, and `system` can be a list of texts. Before, the marks were dropped without a warning.

  **`usage.promptTokens` goes up for requests that use the cache.** It is all input now, also what Claude read from the cache or wrote to it. Before, it was only the `input_tokens` of the API, which leave out both. `usage.details` has `cache_read_input_tokens` and `cache_creation_input_tokens`. `AnthropicFrontendAdapter` gives a client the numbers as the API counts them.

  `createCostTrackingMiddleware()` reads these details: input from the cache has its own price (`cachedInputCostPer1M`, or that of the model registry), and so has input written to it (`cacheWriteCostPer1M`, by default 1.25 times the price of input, or 2 times for a lifetime of an hour).

  The backend adds a `parameter-unsupported` warning when it has to leave out a mark, or to move it.

- 91e49ed: `MistralFrontendAdapter` gives the `finish_reason` `error`, as Mistral's API does, when a filter cut the answer, or it failed or was cancelled. Before, it was `null`, which says that the answer goes on.

  `OpenAIFrontendAdapter` leaves `thinking` and `reasoning` blocks of a custom backend out of an answer. They were JSON in the text.

  In the streams of both, `created` is the current time when the backend gives none.

### Patch Changes

- a7cf2f8: A `data:` URL of a client, as OpenAI clients use for images, becomes a `base64` source in the IR. As a URL, it reached Gemini and Bedrock only as a note, and Anthropic as an address, which its API does not take. The function for it is `urlToSource()` in `@johnhenry/aimatey-utils`.
- 4c55ff9: `MistralFrontendAdapter` keeps the blocks of an assistant message whose `content` is a list and that also calls tools. They ended up as a list inside a text block.
- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.8.0

### Minor Changes

- 607e327: Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

  In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

  `@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

  Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

  `Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.

- 2c66929: `MistralFrontendAdapter` now has tools. It said that it supports them, but dropped them everywhere: `tools` and `tool_choice` of a request, the `tool_calls` and `tool_call_id` of its messages, and the calls of an answer and of a stream.
  - In a stream, the calls come whole in one event before `[DONE]`, with `finish_reason`. A call whose arguments were cut short is left out.
  - An answer whose content is a list of blocks now has its text. Before, `content` was empty.
  - `role` of `MistralMessage` can now be `tool`, and `finish_reason` of `MistralResponse` can be `tool_calls`.

- 831ec3a: The stream events of `MistralFrontendAdapter` have all fields of a chunk of Mistral's API: `id`, `object`, `created`, `model`, and `index` and `finish_reason` in `choices` (#465). The first one also has `role: 'assistant'`.

  A stream now ends with an event that has an empty text, the `finish_reason`, and the `usage` if the backend gave it, before `data: [DONE]`. Before, only an answer with tool calls had such an event.

- a5d7242: The answers of `OpenAIFrontendAdapter`, and so those of the OpenAI wrapper and of an HTTP server that speaks OpenAI's format, have their text as a string in `message.content`, as OpenAI's API does (#483). An answer without a text, for example one that only calls tools, has `null`. Before, a message with blocks had a list: `[{ "type": "text", "text": "Hm." }]`, or `[]` for a tool call.

  Code that read the list has to read the string now. In TypeScript, `OpenAIMessage.content` can be `null`. Only an answer with images or audio still has a list, since OpenAI's format has no other place for them.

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

- 5ef173c: `Bridge` accepts messages with documents, audio and video (#501). Its check of a request knew only text, images, tool calls and results, and refused the other content types of the IR with "Invalid content block type".

  A backend whose provider does not take such content writes a note such as `[Document: a.pdf (application/pdf)]` in its place, and adds a `content-type-unsupported` warning to `metadata.warnings` of the response, or of the `start` chunk of a stream. Before, most backends wrote the whole block as JSON into the prompt, with the base64 of the file, and Replicate left it out silently. This also goes for images with Ollama, which got them as JSON, and with Mistral, AI21, Hugging Face and Replicate, which left them out. Bedrock takes no image by URL, and got one without data; it gets the note too.

  `@johnhenry/aimatey-utils` has the helpers `contentToNote()`, `isMediaContent()` and `stringifyWithoutFiles()`.

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [b5a066b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-errors@0.5.7

## 0.7.4

### Patch Changes

- f159463: `OpenAIFrontendAdapter` takes an assistant message with `content: null`, or without `content` (#464). OpenAI answers so when the model only calls tools, and clients send that message back with the results. Before, the second turn of a tool loop failed with `Cannot read properties of null (reading 'map')`.

  In TypeScript, the messages of `OpenAIRequest` have the new type `OpenAIRequestMessage`. Code that reads `request.messages[i].content` now has to expect `null` and `undefined`. `OpenAIMessage`, which the answers have, is the same as before.

## 0.7.3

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

## 0.7.2

### Patch Changes

- 99f1b4f: A stream of `MistralFrontendAdapter` behind an HTTP handler is now valid SSE. The adapter yields complete events (`data: {...}` and a blank line), and the handlers wrapped each of them again as a JSON string and added a second `data: [DONE]`. The adapter now says so with `yieldsFramedEvents: true`, a new optional property of `FrontendAdapter`, and the handlers send its events as they are (`createStreamFramer('framed')`). Your own frontend can set it too. Without it, a string is still sent as JSON.
- 74a2c68: `MistralFrontendAdapter`: a stream that fails now ends with an error object in Mistral's format, `data: {"object":"error","message":...,"type":...,"param":null,"code":...}`. Before, it ended without a sign of the failure, and a stream that threw passed the exception on. The OpenAI, Anthropic, Gemini and Ollama frontends already did this in their formats.
- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.7.1

### Patch Changes

- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [62710fd]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-types@0.13.1

## 0.7.0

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

## 0.6.4

### Patch Changes

- 08aab3d: **Behaviour change:** a tool call whose arguments are not a JSON object is no longer delivered with the input `{}`, so a tool never runs with input that the model did not send (#361).
  - A stream with such a call ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`, also when the provider ends the stream normally. Before, it ended in `done`. `execute()` throws a retryable `ProviderError`.
  - If the token limit or a content filter cut the answer, it stays `done` (or a response) with its finish reason, and the call that was cut is left out of the message.
  - A tool without arguments is not affected: no arguments, blank text, `null` and `{}` are still the input `{}`.
  - Arguments that are an object instead of text are accepted, for every adapter: Mistral documents both, and some servers send `{}` for a tool without arguments. Ollama also takes text.
  - Several tool calls in a stream without an `index` are now all delivered by the OpenAI adapter and those built on it. Before, all but one were lost.
  - `accumulatorToMessage` and the Ollama and Gemini frontends leave such a call out.
  - New in `aimatey-utils`: `parseToolArguments`; in `aimatey-backend`: `toolArgumentsText`. `safeParseJSON` in `aimatey-backend` is unchanged.

  The `tool_use` chunks still have the raw text of the arguments, for callers that repair it.

- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.6.3

### Patch Changes

- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4

## 0.6.2

### Patch Changes

- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.6.1

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.6.0

### Minor Changes

- 2c26308: Gemini frontend brought to parity with the Anthropic and OpenAI frontends:
  - `toIR` reads the model (`model`, with or without the `models/` prefix, since Gemini puts it in the URL) and `stream`; `systemInstruction` (Content or string); `functionCall` parts as `tool_use` (call id and `thoughtSignature` kept in `providerMetadata.gemini`, as the Gemini backend expects) and `functionResponse` parts as `tool_result` (matched by id, or by name in call order; a lone `error` key marks `isError`); `fileData` parts as URL sources; `tools[].functionDeclarations` (`parameters` or `parametersJsonSchema`); `toolConfig.functionCallingConfig` as `toolChoice`; and all of `generationConfig` (`seed`, penalties, and `responseSchema` / `responseJsonSchema` / `responseMimeType: application/json` as `responseFormat`). snake_case field names are accepted too. Bad requests reject with `AdapterConversionError`. What IR cannot express is flagged with a `parameter-unsupported` warning in `metadata.warnings`: `candidateCount` above 1 (the answer has one candidate) and `allowedFunctionNames` with more than one name (mapped to `toolChoice: 'required'`).
  - `fromIR` returns a full `GenerateContentResponse`: `functionCall` parts, media as `inlineData`/`fileData`, `finishReason` (incl. `SAFETY`), `usageMetadata`, `modelVersion`, `responseId`, `index`.
  - `fromIRStream` now yields `GenerateContentResponse` objects instead of pre-framed `data: ...` strings (framing is the transport's job, as for the other frontends). Text streams as it comes; function calls are sent whole in the final chunk, which carries `finishReason` and `usageMetadata`. A failed stream ends with a Google-style `{ error: { code, message, status } }` (`isGeminiStreamError()`). Callers that wrote the old strings straight to the wire must now serialise each object (`data: ${JSON.stringify(chunk)}\n\n` for `?alt=sse`).

- 2c26308: Ollama frontend gains tools and the rest of `/api/chat`:
  - `toIR` maps `tools` to IR tools, an assistant message's `tool_calls` (object arguments; ids kept or generated) to `tool_use` blocks, and `role: 'tool'` messages to `tool_result` blocks (matched by `tool_call_id`, or by `tool_name` in call order). It also maps `images` (base64, media type sniffed), `format` (`'json'` or a JSON Schema) to `responseFormat`, and the `seed`, `frequency_penalty`, `presence_penalty`, `repeat_penalty` options. Bad requests reject with `AdapterConversionError`.
  - `fromIR` returns `message.tool_calls`, `done_reason` and the token counts.
  - `fromIRStream` now yields `/api/chat` response objects (one per NDJSON line) instead of pre-serialised strings: text as partial messages, tool calls whole in one partial message, then the `done: true` response with `done_reason` and counts; a failed stream ends with `{ error }` (`isOllamaStreamError()`). Callers that wrote the old strings must now write `JSON.stringify(chunk) + '\n'`.

- 2c26308: New `OllamaGenerateFrontendAdapter` for Ollama's `/api/generate` (use it for that endpoint; `OllamaFrontendAdapter` serves `/api/chat`):
  - `toIR` maps `system` to a system message, `prompt` plus `images` to a user message, and `format` and `options` as the chat adapter does.
  - `raw`, `suffix`, `template` and the deprecated `context` have no IR equivalent. They are kept in `metadata.custom.ollama`, and each adds a `parameter-unsupported` warning. `keep_alive` is kept there too, with no warning.
  - `fromIR` and `fromIRStream` produce the generate shape: `response` text instead of `message`, then a `done: true` line with `done_reason` and token counts, or `{ error }` on failure.

- 2c26308: OpenAI frontend: a failed stream no longer ends silently as if it had finished. An IR `error` chunk (or a stream that throws) now yields a final `{ error: { message, type, param, code } }` frame, the shape OpenAI-compatible servers send as `data: {"error": ...}` and that the OpenAI SDKs raise; nothing is emitted after it. An upstream OpenAI error's own `type`/`code` (from the IR error's `details`) are kept. `fromIRStream` now yields `OpenAIStreamEvent` (`OpenAIStreamChunk | OpenAIStreamError`); use the new `isOpenAIStreamError()` guard before reading `choices`. The OpenAI SDK wrapper raises the error frame as an `AdapterError` (`STREAM_ERROR`), and the CLI's `toOpenAIStream` is typed accordingly.

### Patch Changes

- 2c26308: Anthropic frontend: `message_start` now carries the full message skeleton Anthropic sends (`content: []`, `stop_reason: null`, `stop_sequence: null`, `usage: { input_tokens, output_tokens }`), so Anthropic SDKs that read the first event no longer trip over missing fields. `message_delta` also reports `input_tokens` when the IR usage has them. A failed stream now ends with Anthropic's `error` event carrying an Anthropic error type (`rate_limit_error`, `overloaded_error`, `invalid_request_error`, `authentication_error`, `permission_error`, `not_found_error`, otherwise `api_error`) instead of the IR error code, and nothing is emitted after it (a stream that throws reports `api_error` instead of `stream_error`).
- 2c26308: OpenAI frontend streams now pass the official `openai` SDK's stream helpers (`chat.completions.stream()`, `finalChatCompletion()`):
  - The first delta carries `role: 'assistant'`, as OpenAI sends it. Without it the SDK failed with "missing role for choice 0", for text and tool-call streams alike.
  - The chunk with `finish_reason` carries `usage` (`prompt_tokens`, `completion_tokens`, `total_tokens`) when the backend reported it, so `stream_options: { include_usage: true }` clients get the token counts. `OpenAIStreamChunk` gains the optional `usage` field.

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.5.0

### Minor Changes

- 3a31c05: Stop dropping request options on the way through:
  - Ollama backend: `responseFormat` is now native (sent as Ollama's `format` JSON Schema instead of a prompt instruction), and `seed`, `frequencyPenalty`, `presencePenalty` and `parameters.custom.repeatPenalty` (as `repeat_penalty`) are forwarded.
  - OpenAI frontend: `response_format` (`json_schema`, `json_object`) maps to `responseFormat`, and `top_k` maps to `parameters.topK`.
  - Middleware: importing the package root no longer breaks bundlers (esbuild, webpack, Vite) when the optional OpenTelemetry peers aren't installed.

## 0.4.2

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-utils@0.6.2

## 0.4.1

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.4.0

### Minor Changes

- e853983: `TypeSafeFrontendAdapter` and `LayaFrontendAdapter` now implement `FrontendAdapter` through `decisionToIR` / `decisionFromIR`. **Breaking:** their decision-typed `toIR` / `fromIR` methods are renamed to those, because the chat-typed names on `FrontendAdapter` cannot carry decision types; call sites should use `Bridge.decideFrom()` or the renamed methods. Both accept `images` on the request and omit `probabilities` / `confidence` from converted answers when the IR has none (their native `probabilities` / `confidence` fields are now optional). Laya score answers still get a `legend` built from the original question.
- 12505e8: Add `VercelDecideFrontendAdapter` (AI SDK `decide()` shapes: `boolean` questions, `{ type: 'boolean', probability }` answers, camelCase usage, `providerMetadata.gateway`) and `OpenRouterDecisionsFrontendAdapter` (`/api/alpha/decisions` shapes: `provider`/`trace`/`session_id`/`user`, `id`/`provider`/`usage.cost` envelope). Both implement the decision hooks only; use them with `Bridge.decideFrom()`. `TypeSafeFrontendAdapter` is now documented as also the Ollama `/v1/systemone` shape.
- 59f7fbe: Add `OpenAIDecisionsFrontendAdapter`: accepts OpenAI Decisions API (`/v1/decisions`) request bodies (`input` string or `message` items with `input_text` / `input_image` parts, a `questions` array) and returns the `answers[]` response shape with `{ value, probability }` probability arrays and `usage` details. Decision hooks only; drive it with `Bridge.decideFrom()`.

### Patch Changes

- b74fe24: `LayaAnswer.action` is renamed `rl_agent`, matching the name a live `@receptron/laya` response uses (the `act_probability` shape is unchanged). The field is optional and `fromIR` never sets it.
- 88ce5c7: The IR is documented as JSON, and media content can name a payload by a transport-resolved reference.

  **JSON (#118).** New `JsonValue`, `JsonObject` and `JsonPrimitive` types, and the contract that the IR's free-form bags (`metadata.custom`, `parameters.custom`, tool `input`, warning `details`, `raw`) are JSON-valued, with `undefined` meaning absent everywhere. The bags stay typed `unknown` in this release: tightening them would reject every caller that stores a class instance or an optional `undefined` property. `findNonJsonValues()`, `isJsonSerializable()` and `assertJsonSerializable()` (utils) give a transport one shared answer, with the path of each offender, and are the migration path to typing the bags `JsonValue` at the next major.

  **Blob references (#122) -- breaking for exhaustive consumers.** `ImageContent`, `AudioContent`, `DocumentContent` and `VideoContent` `source` gains a third member, `BlobRefSource` (`{ type: 'ref'; ref: string; mediaType?: string; bytes?: number }`). Code that narrows `source` with `type === 'url' ? ... : source.data` no longer type-checks; handle or reject the `ref` case (`requireResolvedContent()` / `mediaSourceToUrl()` in utils do this in one call). The contract: the transport that minted a handle resolves it before the request reaches a backend; anything that cannot resolve one refuses it with `UNSUPPORTED_FEATURE` -- never drops it, never sends it to a provider, never fetches it. `Bridge` and `Router` enforce it after request middleware (`assertNoUnresolvedBlobRefs()`), `Router` skips a backend that cannot resolve a reference for one that can without counting a failure, the shipped provider adapters refuse a reference handed to them directly, `validateDecisionRequest()` and the System One client reject one in `images`, and a backend that resolves handles itself declares the new `IRCapabilities.blobRefs`.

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

## 0.3.1

### Patch Changes

- 2a4d7e4: Correct two Laya wire-format assumptions that were based on reading source, not running it — caught by adding a real demo app (`examples/laya/triage-demo.ts`) and actually running it against a live `@receptron/laya` response:
  - `noul` answers do not reliably include a `confidence` field on the wire (contrary to the original claim). `LayaBackendAdapter.decide()` now derives one (`max(p, 1-p)`) the same way `LayaFrontendAdapter.fromIR()` already did for the reverse direction.
  - `score` answers' `value` is confirmed as a probability-weighted expected value over the level indices, not necessarily an integer -- already correctly typed at the IR level, but worth confirming live.
  - The RL-agent sub-object Laya answers carry is named `rl_agent` in a live `@receptron/laya` response, not `action` as originally documented (likely a difference between the Python reference this frontend adapter's types model and the TS/ONNX port `native-laya` actually talks to). Still dropped on the way into the IR either way.

## 0.3.0

### Minor Changes

- 7cc27f9: Add `LayaFrontendAdapter`, translating `Router.predict()`/`Agent.system_one()`-shaped calls (ConvAI's Laya, a self-hosted typed-decision model) into the Decision IR.

  Frontend only, deliberately: Laya has no hosted API today -- confirmed, not assumed (no web-framework dependency in its `pyproject.toml`, and its only running instance is a quota-limited `ZeroGPU` demo Space, not something to build a production backend against). `LayaBackendAdapter` needs a new, separately-hosted Python wrapper service that doesn't exist yet; see `laya.ts`'s module comment for the exact contract that service should expose so the eventual backend adapter can be as thin as `TypeSafeBackendAdapter` is today.

  Along the way: `IRDecisionAnswer`'s `noul` variant gained an optional `confidence` field. Laya reports one (`max(p, 1-p)`); Jev's wire format doesn't -- it's optional rather than absent so a provider that has it isn't forced to throw it away, and `LayaFrontendAdapter` derives it when the upstream response doesn't supply one.

- 22dc8ca: Add a typed-decision capability, sibling to chat and embeddings, plus a backend/frontend adapter pair for TypeSafe's Jev.

  A typed-decision request ("System One" models: TypeSafe's Jev, ConvAI's Laya) sends a state and a set of typed questions (`choice`/`score`/`noul`) and gets back typed answers with calibrated probabilities in a single forward pass -- no generated text, nothing to parse. This is not a chat variant: it has its own IR (`IRDecisionRequest`/`IRDecisionResponse` in `decisions.ts`, mirroring `embeddings.ts`), its own `Bridge.decide()`/`useDecision()` entry point, and its own capability flags (`IRCapabilities.decisions`/`decisionModels`).

  **Breaking-adjacent, but backward compatible for every existing implementer:** `BackendAdapter.fromIR`/`toIR`/`execute`/`executeStream` are now optional. A decision-only backend (like the new `TypeSafeBackendAdapter`) implements only `metadata` and `decide()` -- it is not forced to fake a chat capability it doesn't have. Every existing chat backend still implements all four; nothing changes for it. `Bridge`/`Router`/the SDK wrappers (`packages/wrapper`) and the CLI's `ollama run`/proxy server now check for chat support up front and throw a clear `UNSUPPORTED_FEATURE` error if a decision-only backend is used somewhere that requires chat, instead of a raw "not a function" crash.

  New: `TypeSafeBackendAdapter` (`packages/backend/src/providers/typesafe.ts`) calling Jev's real `/systemone` API, and `TypeSafeFrontendAdapter` (`packages/frontend/src/adapters/typesafe.ts`) translating `@typesafe-ai/sdk`-shaped `systemOne()` calls into the Decision IR -- deliberately not an implementation of the (chat-typed) `FrontendAdapter` interface, since a decision request isn't a chat request in a costume.

### Patch Changes

- 6f5e0a9: Add `LayaBackendAdapter`, running ConvAI's Laya typed-decision model in-process via `@receptron/laya` -- a real TypeScript/ONNX Runtime port (github.com/receptron/laya), not a hosted API. No network call, no API key, no Python service.

  Split into two packages: `@johnhenry/aimatey-native-onnx` is a general `onnxruntime-node` integration layer (shared execution-provider/session/cache config, a lazy-load helper, consistent error mapping) not tied to Laya, so a future ONNX-backed adapter shares it rather than reinventing it -- mirroring how `native-model-runner` already generalizes subprocess-based local backends. `@johnhenry/aimatey-native-laya` is the first consumer, implementing only `metadata`/`decide()`/`estimateDecisionCost()` (decision-only, like `TypeSafeBackendAdapter`).

  Both are Node-only, deliberately: `onnxruntime-node` is native bindings and cannot run in a browser. A browser-capable variant needs `onnxruntime-web` instead (WASM/WebGPU, a genuinely different API), which would be a separate package -- see `native-onnx`'s module comment.

  Corrects `LayaFrontendAdapter`'s module comment, which previously assumed Laya needed a new, separately-hosted Python wrapper service before a backend adapter was possible. That assumption is now known wrong; `@receptron/laya` made it unnecessary.

- Updated dependencies [7cc27f9]
- Updated dependencies [22dc8ca]
  - @johnhenry/aimatey-types@0.6.0
  - @johnhenry/aimatey-utils@0.5.0
  - @johnhenry/aimatey-errors@0.2.3

## 0.2.1

### Patch Changes

- Updated dependencies [c26ae12]
- Updated dependencies [305af90]
  - @johnhenry/aimatey-types@0.5.0
  - @johnhenry/aimatey-utils@0.4.0
  - @johnhenry/aimatey-errors@0.2.2

## 0.2.0

### Minor Changes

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

## 0.1.2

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

## 0.1.1

### Patch Changes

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

> Previously published as `ai.matey.frontend`, last unscoped version `0.4.1`.

## 0.4.1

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

## 0.4.0

### Minor Changes

- 7b80cb3: Multimodal attachment content types in the IR: `AudioContent`, `DocumentContent`, and
  `VideoContent` join the `MessageContent` union, with provider mappings for OpenAI
  (`input_audio` for base64 audio; text fallbacks elsewhere), Anthropic (native `document`
  blocks), and Gemini (`inline_data`/`file_data` parts). The Chrome AI backend now supports the
  Chrome 138+ API surface (`create()`/`availability()`/`params()`) alongside the legacy Chrome
  129-137 methods (`createTextSession()`/`capabilities()`), detected at runtime. (#10)

### Patch Changes

- Updated dependencies [7b80cb3]
  - aimatey-types@0.4.0

## 0.3.0

### Minor Changes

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

- c7693ac: Complete non-streaming tool-calling support. The OpenAI backend now sends `tools`/`tool_choice`,
  converts assistant `tool_use` blocks to `tool_calls`, expands `tool_result` blocks into
  `role: 'tool'` messages, and parses `tool_calls` from responses (malformed arguments degrade to
  `{}`). The Anthropic backend now sends `tools`/`tool_choice`. Frontend adapters accept
  `tools`/`tool_choice` in their native formats and round-trip tool calls and tool results through
  the IR. OpenAI streaming requests now request usage accounting via `stream_options.include_usage`.

### Patch Changes

- e7df1d0: Remove vestigial `aimatey-backend` runtime dependency from `aimatey-frontend` (frontend adapters
  never imported it). Document `StreamToolUseChunk` delta semantics and add an optional `index` field
  identifying the tool call's position within the assistant message.
- Updated dependencies [dae4d01]
- Updated dependencies [e7df1d0]
- Updated dependencies [2912b7d]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
- Updated dependencies [58ebc03]
  - aimatey-types@0.3.0
  - aimatey-utils@0.3.0
