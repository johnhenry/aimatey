# @johnhenry/aimatey-backend

## 0.24.1

### Patch Changes

- da8bf47: The readme links to a table of the `decide()` adapters that were never tested against the real service, what is not confirmed in each, and how to test it with your own key (#166). No code changes.

## 0.24.0

### Minor Changes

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

- 6684c8d: **Long inputs for OpenAI are split by tokens too** (#654). OpenAI takes at most 300,000 tokens in one embedding request. Before, only the number of texts was kept, so 2,048 texts with 150 tokens each were refused.
  - The tokens are estimated: one for two bytes of UTF-8, 0.7 for each byte of Chinese, and about one for each byte of digits, emoji, Greek and Cyrillic capitals, phonetic letters and scripts such as Armenian, Georgian, Hebrew, Amharic, Burmese and Telugu. That leaves a margin for normal text in most languages and for code, so English texts can go out in more requests than needed.
  - Old Chinese texts with rare characters, Base64, chemical formulas, and single characters with spaces between them have more tokens than estimated. Set a lower `maxBatchSize` for them.
  - An adapter of your own can set `capabilities.maxEmbeddingTokens`. The adapters for other providers do not have it, and neither has the OpenAI adapter with your own `baseURL`.

- 7910d6b: `MistralBackendAdapter` and models that think (#635):
  - The thinking of an answer is kept in `metadata.mistral` of the message, also in a stream, and goes back to Mistral in the next request, as Mistral advises. Keep the whole message in a history for that. It adds input tokens. Thinking is left out, with a `content-redacted` warning, when the model, the system prompt, the tools, an earlier message or the answer itself changed since, or when the answer has nothing but thinking because it was cut off.
  - `reasoning_effort` of an OpenAI client, for example through `ai-matey proxy`, reaches the Mistral models that have such a setting, as the nearest value that the model takes. Mistral Large 4 refuses `none`, `minimal` and `xhigh`, so it gets `low`, `low` and `high`.
  - `content` of the exported type `MistralMessage` can be a list of chunks (`MistralContentChunk`).

  The caching middleware takes `parameters.custom.reasoning_effort` into its key: two requests with a different effort no longer share an answer. The validation middleware lets an answer pass that has nothing but the thinking of a Mistral model, as it does for Claude.

- 9616f7c: **Breaking: the adapters of three services that no longer exist are removed** (#640, #325).

  | Removed                      | Subpath           | The service ended | Use instead                                                                  |
  | ---------------------------- | ----------------- | ----------------- | ---------------------------------------------------------------------------- |
  | `AnyscaleBackendAdapter`     | `./anyscale`      | 2024-08-01        | `OpenAIBackendAdapter` with the `baseURL` of your own deployment at Anyscale |
  | `GitHubModelsBackendAdapter` | `./github-models` | 2026-07-30        | the adapter of the model's own provider, or `OpenRouterBackendAdapter`       |
  | `InceptionBackendAdapter`    | `./inception`     | 2026-12-28        | the adapter of another provider                                              |

  All three were deprecated and warned on their first request. Their types (such as `GitHubModelsRequest`) went with them. The model registry of `@johnhenry/aimatey-utils` no longer has `mercury-decide`. The model catalog (`@johnhenry/aimatey-models`) keeps its entries for the three providers as a record: the models of Inception are `retired` there.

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
  - @johnhenry/aimatey-models@0.8.1
  - @johnhenry/aimatey-errors@0.8.1

## 0.23.0

### Minor Changes

- 11408bc: **Changed default model of `FireworksAIBackendAdapter`**: a request without a model now goes to `accounts/fireworks/models/deepseek-v4p1-flash-1214`, a newer release of DeepSeek V4.1 Flash. `recommendedModel('fireworks')` and `ai-matey create-backend` offer it too. Compared with `deepseek-v4p1-flash`, the default until now:
  - **Price**: half, 0.15 / 0.60 USD per 1M tokens, and 0.003 instead of 0.006 for cached input.
  - **The same**: tools, images as input, a context of 1,048,576 tokens, and serverless.
  - **Different**: the answers, because it is another release. DeepSeek says that it calls several tools in one turn to save round trips, so your code must be able to handle more than one tool call in an answer.

  To keep the old model, set `defaultModel: 'accounts/fireworks/models/deepseek-v4p1-flash'`. It is still served, and stays in the catalog as `legacy`.

- c482e81: **`embed()` no longer sends OpenAI's `text-embedding-3-small` to other providers** (#643). What an adapter's own `embed()` sends for a request that names its model does not change, except that NVIDIA's gets the `inputType`. Without a model:
  - `NVIDIABackendAdapter` uses `nvidia/nemotron-3.5-embed-1b`. NVIDIA lists it on its hosted API, but not as a free endpoint. The adapter also understands `inputType` now: `'query'` is sent as NVIDIA's `input_type: 'query'`, every other one as `'passage'`, and `truncate` as `END` or `NONE`. If the request does not say what the text is for, the default model gets `'passage'`, and the response has a warning in `metadata.warnings`.
  - `LMStudioBackendAdapter` throws a `ValidationError`, because the models are those that you loaded. If a request without a model worked for you, name it now.
  - `OmniRouteBackendAdapter` does not change: OmniRoute knows `text-embedding-3-small`, and sends it to OpenAI if you connected it.
  - `DeepSeekBackendAdapter`, `GroqBackendAdapter`, `InceptionBackendAdapter`, `MoonshotBackendAdapter` and `SambaNovaBackendAdapter` throw an `AdapterError` with the code `UNSUPPORTED_FEATURE`. These providers have no embeddings (SambaNova: only SambaStack has them). If a server of your own at `baseURL` has some, `adapter.embed()` works when you name the model. `bridge.embed()` and the router refuse these adapters, as before.

  **A router no longer goes on to the next backend if an embedding request lacks the model that a backend needs.** This concerns LM Studio and Together. With LM Studio first and OpenAI second, a request without a model now fails with the `ValidationError` of LM Studio, and nothing is sent to OpenAI. So texts meant for a local model do not reach a cloud because of a missing setting. If the local backend is down or its circuit is open, the router still uses the next one. To keep texts local, do not add a cloud backend. With Together first, such a request was answered by the next backend until now: name a model that your backends have, or put a backend with a default first. This error does not count for the circuit breaker. All other errors lead to the next backend as before.

  `POST /v1/embeddings` of the HTTP server passes `input_type` on: `"query"` as `inputType: 'query'`, `"passage"` as `'document'`. Before, it was dropped.

  Except for OmniRoute, `estimateEmbedCost()` returns `null` in these cases. Before, it was OpenAI's price. If you extend `OpenAIBackendAdapter` for another provider, override `defaultEmbedModel`, or set `capabilities.embeddings: false`.

- 4c255c8: **Changed default model of `NVIDIABackendAdapter`** (#642): a request without a model now goes to `nvidia/nemotron-3.5-lightning-30b-a3b`. Before, it was `meta/llama-3.1-8b-instruct`, which NVIDIA stopped supporting on 2026-08-25 and no longer lists. `recommendedModel('nvidia')` and `ai-matey create-backend` offer the new model too.
  - The new model can think before it answers. A low `maxTokens` can then end the answer before its text starts.
  - NVIDIA's hosted API is for development and tests. For production you need an [NVIDIA AI Enterprise](https://docs.api.nvidia.com/nim/docs/product) licence.
  - To choose another model, set `defaultModel`, for example `new NVIDIABackendAdapter({ apiKey, defaultModel: 'nvidia/nemotron-3-ultra-550b-a55b' })`.
  - **If you run your own NIM** with `baseURL` and relied on the old default, set `defaultModel: 'meta/llama-3.1-8b-instruct'`.
  - The files that `create-backend` wrote earlier do not change: look at their `defaultModel`.

### Patch Changes

- Updated dependencies [11408bc]
- Updated dependencies [b2a8b87]
- Updated dependencies [c482e81]
- Updated dependencies [4c255c8]
  - @johnhenry/aimatey-models@0.8.0
  - @johnhenry/aimatey-utils@0.17.0
  - @johnhenry/aimatey-types@0.18.1

## 0.22.0

### Minor Changes

- 8098c61: `InceptionBackendAdapter` is deprecated (#637). Inception says that its API [stops serving requests after 2026-12-28](https://docs.inceptionlabs.ai/support/wind-down).
  - The adapter prints a warning on the first request, also for `decide()`, and will be removed in the next major version. Use the adapter of another provider. Inception names no replacement.
  - The catalog marks `mercury-3` as `retired`, and so the new entries `mercury-2.5` and `mercury-2`. `recommendedModel('inception')` returns `undefined`. Before, it was `mercury-3`. The adapter still sends `mercury-3` for a request without a model.
  - `OpenRouterBackendAdapter` no longer names `inception/mercury-decide` in `capabilities.decisionModels`: OpenRouter lists no Mercury model any more.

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

- 8c21474: **Changed recommendations and a changed default model** (#265).
  - `recommendedModel('mistral')` and `recommendedModel('mistral', 'best')` return `mistral-large-4-0`. Before, it was `mistral-medium-3-5`, which Mistral deprecated on 2026-10-31 and retires on 2027-04-30.
  - `MistralBackendAdapter` uses `mistral-large-4-0` for a request without a model, at 0.70 / 2.10 USD per 1M tokens. Before, it was `mistral-small-2501`, which Mistral retired on 2025-11-30. Mistral Large 4 always thinks before it answers, and the thinking counts as output tokens: a short answer costs more and takes longer than with a small model, and a low `maxTokens` can end it before the text starts.
    - To choose another model, set `defaultModel`, for example `new MistralBackendAdapter({ apiKey, defaultModel: 'mistral-small-2603' })`.
    - To make it think less, send `parameters.custom.reasoning_effort: 'low'`. `MistralBackendAdapter` now passes this on, as `FireworksAIBackendAdapter` does.
  - `recommendedModel('openrouter')` returns `anthropic/claude-sonnet-5.6`, and `best` returns `anthropic/claude-opus-5.6`, at the same prices as 5.5. The default model of `OpenRouterBackendAdapter` does not change. Bedrock stays with 5.5.
  - To keep the models that were recommended before, use their ids, for example `getModel('mistral', 'mistral-medium-3-5')` or `getModel('openrouter', 'anthropic/claude-sonnet-5.5')`. They are still served.
  - Status: Mistral Medium 3.5 and Large 3 are `deprecated`, with their dates and `mistral-large-4-0` as `successor`. Claude Sonnet 5.5 and Opus 5.5 of OpenRouter are `legacy`, as they are for Anthropic.

  Before you take the new Claude models: Anthropic has a data retention requirement for Claude Opus 5.6, and adaptive thinking is always on for Claude Sonnet 5.6.

### Patch Changes

- 860fd8b: Readme: says which `decide()` adapters were not tested against the real service yet: TypeSafe, OpenRouter, Perplexity, Inception and Together AI (#166).
- 664d0d9: A stream of a Mistral model that thinks, such as Mistral Large 4 or `mistral-large-latest`, had `[object Object]` in its text. Mistral sends a list of chunks there until the answer starts. Now the stream has the text of the answer, from its first word, and not the thinking. This also holds for the other adapters with the format of OpenAI, for example `OpenAIBackendAdapter` with the `baseURL` of a server that passes on Mistral's format. `AI21BackendAdapter` also reads such a list without a stream.
- Updated dependencies [8098c61]
- Updated dependencies [912c214]
- Updated dependencies [8c21474]
- Updated dependencies [6edca15]
- Updated dependencies [61353bf]
- Updated dependencies [1d15a3c]
  - @johnhenry/aimatey-models@0.7.0
  - @johnhenry/aimatey-errors@0.8.0
  - @johnhenry/aimatey-utils@0.16.0

## 0.21.0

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

- aed1e92: `AzureOpenAIBackendAdapter` uses the API version `2024-10-21` when you set none, and no longer `2024-02-15-preview` (#508).

  `2024-10-21` is the generally available version that Azure's reference documents. The old preview probably refuses `toolChoice: 'required'`. A stream now also reports its token usage, because the adapter asks for it from version `2024-09-01-preview` on. This was not tested against Azure, only with simulated answers.

  To keep the old version, set it:

  ```ts
  new AzureOpenAIBackendAdapter({ ...config, apiVersion: '2024-02-15-preview' });
  ```

- 4a965fa: `timeout` of a backend now limits chat requests (#437). It was documented for them, but only the list of models used it.

  It limits the whole answer of `execute()`, and a stream until its first event. The request ends with a retryable `PROVIDER_TIMEOUT`, so a `Router` goes to the next backend. Without `timeout`, or with `0`, there is no limit, as before. `embed()` and `decide()` do not use it.

  **If you set `timeout` today**, requests that take longer now fail. Raise it or remove it if you have long answers.
  - `maxRetries` is deprecated. No backend ever used it. Use `createRetryMiddleware()` of `aimatey-middleware`.
  - Cohere and AWS Bedrock send the `start` chunk of a stream when the first data has come, as the other backends do. So a router also goes to the next backend when the connection breaks before that.

- 2818071: A model can have a second price for typed decisions, and `gpt-6-luna` has both (#194).
  - `ModelRegistryEntry` has the optional field `decisionPricing`. `estimateDecisionCost()` and `createDecisionCostTrackingMiddleware()` use it; without it, `pricing` is for both. `getDecisionPricingInfo(id)` reads it.
  - `gpt-6-luna` had no price. Chat costs $0.10 for input, $0.50 for output and $0.01 for cached input per 1M tokens; decisions cost the same without a charge for output.
  - A decision that a chat model emulated is booked at the chat price.

- a7a96c5: `AnyscaleBackendAdapter` is deprecated, and the catalog has no tool limit for OpenRouter any more (#203).
  - Anyscale removed its shared API on 2024-08-01, so requests to the default URL fail. The adapter prints a warning on the first request and will be removed in the next major version. For a model that you deployed at Anyscale, use `OpenAIBackendAdapter` with its `baseURL`.
  - `limitsFor('openrouter')` had a `maxTools` of 128 without a source. The tool calling guide of OpenRouter names no maximum. If you relied on it, set your own limit.

### Patch Changes

- 59e2d23: The backends have no private method `resolveModel()` any more, so a subclass of `OpenAIBackendAdapter` or another backend can have a method of its own with that name. Since 0.20.1, that was a type error in TypeScript, and in JavaScript it replaced the one of the backend.
- Updated dependencies [b182427]
- Updated dependencies [4a965fa]
- Updated dependencies [f6fd492]
- Updated dependencies [2818071]
- Updated dependencies [a7a96c5]
- Updated dependencies [a090c4b]
- Updated dependencies [fc870ed]
- Updated dependencies [d62956d]
  - @johnhenry/aimatey-utils@0.15.0
  - @johnhenry/aimatey-types@0.18.0
  - @johnhenry/aimatey-models@0.6.0
  - @johnhenry/aimatey-errors@0.7.0

## 0.20.1

### Patch Changes

- c024395: When a server names no model in its answer, the client gets the model that was asked for, as with Bedrock, Cohere and Replicate. Until now it got the name of the adapter, such as `groq-backend`. This is so for all chat backends of `aimatey-backend`, plain and in a stream; the metadata has it as `provenance.requestedModel`.

  An answer also no longer has the model of an earlier one, when a program uses the metadata of that for a new request.

## 0.20.0

### Minor Changes

- e273b37: A client no longer gets the name of the adapter, such as `aws-bedrock-backend`, as the `model` of an answer from Bedrock, Cohere or Replicate, whose APIs do not name the model (#586). It gets the model that was asked for: the one of the request, after a router may have changed it, or the default of the backend. For an ARN of Bedrock it is only the last part, without the number of the account. Clients of the Mistral and Ollama formats got `mistral-small` or `unknown`.

  An ARN as the model of Bedrock is now one segment of the address, with its `/` encoded as the API wants it. An ARN that you encoded yourself stays as it is.

  In the IR it is `provenance.requestedModel`. `provenance.servedModel` stays empty for these, as it says what the provider reported. `resolveModelName()` of `aimatey-types` reads both.

- 8bfaf94: The Bedrock backend sends `output_config.effort` of an Anthropic client to Claude (#584). Other models still do not get it, with a warning. Other fields of `output_config` are not sent either, and have a warning of their own.

  **Requests can fail that worked before:** an effort that the model refuses, such as `max` for a model without it, or any effort for a model that has none, now fails the request. Before, the backend ignored the effort, with a warning. The same goes for an application inference profile of a model other than Claude, as its ARN does not say which model it is. Leave the effort out there.

### Patch Changes

- 3601dfd: The Bedrock backend encodes a `/` in a model id also when another part of the id is encoded already, so that the id is always one segment of the address.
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

- Updated dependencies [e273b37]
- Updated dependencies [246ffc1]
  - @johnhenry/aimatey-types@0.17.0
  - @johnhenry/aimatey-errors@0.6.0
  - @johnhenry/aimatey-utils@0.14.1

## 0.19.0

### Minor Changes

- 6e3b6f8: An Anthropic client gets the citations of an answer from the Anthropic backend (#575), plain and in a stream, where each text is a block of its own then, as the API has it. When the client sends the answer back with the next request, they go along. Before, the answer came without them.

  In the IR they are in `providerMetadata.anthropic.citations` of a text block, and a stream has them in `metadata` chunks. The content of an answer with one text is a list and not a string if that text has citations. Other clients and providers get the text as before. `mapContentText()` of `aimatey-utils`, which the redaction of the validation middleware uses, changes the quotes in citations too. With `transformText` of the `Bridge`, an answer has no citations, as they quote the text from before.

- 1e0c9dc: The Bedrock backend sends `parameters.custom.thinking` to Claude, as the Anthropic backend does, so the `thinking` of an Anthropic client arrives too. Other models still do not get it, with a warning.

  **Requests can fail that worked before:** a thinking setting that the model refuses, such as `type: 'enabled'` for a model that only has `adaptive`, now fails the request. Before, the backend ignored the setting, with a warning. The same goes for an application inference profile of a model other than Claude, as its ARN does not say which model it is. Leave the setting out there.

- a0f034e: The Bedrock backend keeps the thinking of Claude (#498). It was dropped before, so in a tool loop Claude lost the reasoning behind its call. It is in the same place as with the Anthropic backend, `metadata.anthropic` of the message, so keep the whole message in a history. An Anthropic client gets and sends it as blocks of its own API, in streams too, and a conversation can go on with the other of the two backends.

  Thinking is left out, with a warning, when the system prompt, the tools or the messages before it changed, as newer models refuse it then. The reasoning of other models on Bedrock is not kept, as it has no signature.

### Patch Changes

- Updated dependencies [6e3b6f8]
  - @johnhenry/aimatey-utils@0.14.0

## 0.18.0

### Minor Changes

- f92cd00: Tools that Anthropic defines and the client runs go from an Anthropic client to the Anthropic backend (#554): bash, the text editor, memory, and computer and browser use, in any dated version and with all their settings. Calls and results keep their `toolset_name`, in streams too. As with other fields of Anthropic, they are sent only to Anthropic's own address, or with `clientFields: true`; other backends leave them out with a warning. Tools that Anthropic runs, such as web search, are still left out.

  The Anthropic backend also takes the usage of a stream that has it only at its end, as some compatible servers do.

- f3c2b23: Prompt caching on Bedrock (#523): the `cache_control` marks of an Anthropic client become `cachePoint` blocks for Claude 4 and later and for Amazon Nova, with a lifetime of an hour where the model has it. A mark for the whole request goes to the newer Claude models, which cache by themselves then. A mark that cannot be sent gives a warning. Writing to the cache costs more than plain input, and reading from it less.

  `usage.promptTokens` of the Bedrock backend now has the input that was read from the cache or written to it, as with the Anthropic backend, and `usage.details` has the parts.

  In the types, an entry of `BedrockRequest.system`, of `toolConfig.tools` and of a message can now be a `cachePoint`.

- e8eb21f: Images reach more models:
  - Ollama gets PNG, JPEG and WebP images in `images`, for its models with vision (#505). Before, the model got a note such as `[Image: attachment (image/png)]`. A GIF, an image by URL and one in the result of a tool are still a note, with a warning. A model without vision may refuse a request with an image. `capabilities.multiModal` is now `true`.
  - Claude and Amazon Nova on Bedrock get the images in the results of tools (#504). Other models there still get a note, with a warning.

- b784e7e: Fields of OpenAI and Anthropic clients that aimatey has no place for are no longer dropped in silence (#532).
  - Each such field that does not reach the provider has a warning in `metadata.warnings` of the answer, for example for `n` and `logprobs`.
  - From an OpenAI client to the OpenAI backend: `metadata`, `parallel_tool_calls`, `prompt_cache_key`, `prompt_cache_retention`, `reasoning_effort`, `safety_identifier`, `service_tier`, `store`, `verbosity`, `strict` of a tool, and `detail` of an image.
  - From an Anthropic client to the Anthropic backend: `disable_parallel_tool_use`, `inference_geo`, `output_config`, `service_tier`, `metadata.user_id`, and `strict` of a tool. The schema in `output_config.format` goes to every provider.
  - Both backends send them only to the provider's own address. With another `baseURL`, set the new option `clientFields: true` for a proxy to that provider.
  - Each backend has a warning for `topK`, `seed`, `frequencyPenalty`, `presencePenalty`, `user` and `custom.thinking` when it does not send them. There is none for a lost `cache_control`, which has no effect on the answer.
  - Tools that Anthropic defines, such as web search, are left out with a warning. Before, they were sent without their type, which is an error.
  - The caching middleware tells requests apart by those of these fields that change the answer, and by the schema for the answer.

- a9a8586: Streams say which model answered (#533). The `start` chunk has the model that the provider names in `metadata.provenance.servedModel`, as a plain answer does. So `message_start` for Anthropic clients, and `model` for OpenAI clients, no longer have the name of the backend, such as `anthropic-backend`. AWS Bedrock, Cohere and Replicate do not name a model in their streams.

  For this, the `start` chunk comes with the first event of the provider, no longer with its headers. With a model that has to think or load first, that is later than before. The Hugging Face backend no longer sends a `start` chunk for a request that fails before the answer, as the others do.

- fdcc8f8: - OpenAI's regional hosts, such as `eu.api.openai.com`, count as OpenAI: with them as `baseURL`, `clientFields` and `decisions` of the OpenAI backend are on by default, and audio is checked for the formats that OpenAI takes.
  - A plain answer without `usage` no longer fails with the Mistral, Fireworks, AWS Bedrock and Anthropic backends, nor a stream of the Anthropic one. Its `usage` is `undefined`, so it is now optional in the types of these answers.
  - The Mistral backend sends `stopSequences`, as `stop`. Replicate cannot, and has a warning.
  - The Mistral frontend passes `stop` on, and refuses a `content` that is neither text nor a list.

### Patch Changes

- 7fc1886: AWS Bedrock:
  - Tool names and ids that AWS refuses, such as `files.read` or one of more than 64 characters, are replaced in the request, and answers have the original name (#506). Before, AWS refused the whole request.
  - A request that has tool calls in its messages and offers no tools gets a `tool-unsupported` warning, as the calls are sent as text (#507).
  - A `baseURL` that is not a URL gives `NETWORK_ERROR`, as with the other backends, and no longer `PROVIDER_ERROR` (#566).

- Updated dependencies [f92cd00]
- Updated dependencies [b784e7e]
- Updated dependencies [3e151fc]
  - @johnhenry/aimatey-utils@0.13.0

## 0.17.0

### Minor Changes

- 016b544: The Gemini backend and those with OpenAI's format read how much of the prompt came from the provider's cache (#541). As with the Anthropic backend, the numbers are in `usage.details`: `cache_read_input_tokens`, and `cache_creation_input_tokens` where the provider names it. So the clients of the frontends get them too, for example from OpenAI to OpenAI.

  **The cost of such requests changes.** The cost tracking middleware counted cached input as normal input. It now takes `cachedInputCostPer1M` for it, and `cacheWriteCostPer1M` for input written to the cache; without that price it is 1.25 times the normal one for Anthropic (as before, 2 times for an hour) and for OpenAI from GPT-5.6 on, as they document it, and the normal one for all others.

- 28f8ccb: `chat()` throws the same codes in every backend when there is no answer, and those of streams (#538):

  |                                            | Code               | Class           | `isRetryable` |
  | ------------------------------------------ | ------------------ | --------------- | ------------- |
  | The provider cannot be reached             | `NETWORK_ERROR`    | `NetworkError`  | `true`        |
  | The connection breaks in the answer        | `NETWORK_ERROR`    | `NetworkError`  | `true`        |
  | A deadline passes, `AbortSignal.timeout()` | `PROVIDER_TIMEOUT` | `ProviderError` | `true`        |
  | The caller cancels the request             | `STREAM_CANCELLED` | `StreamError`   | `false`       |
  | `baseURL` is no URL                        | `NETWORK_ERROR`    | `AdapterError`  | `false`       |

  **This can change what your code catches.** Before, all of these were a `ProviderError` with `PROVIDER_ERROR` and `isRetryable: true`; only the OpenAI backend, those that extend it, Anthropic and Hugging Face had a `NetworkError` for a provider that cannot be reached. A check with `instanceof ProviderError` no longer finds a connection that failed, nor a request that was cancelled. Middleware for retries no longer repeats a request that was cancelled.

### Patch Changes

- Updated dependencies [016b544]
- Updated dependencies [87117e4]
  - @johnhenry/aimatey-types@0.16.1
  - @johnhenry/aimatey-utils@0.12.1

## 0.16.0

### Minor Changes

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

- 1d0e4e1: `OpenAIBackendAdapter` sends audio of the type `audio/mpeg` as `mp3`, and `audio/x-wav` or `audio/wave` as `wav` (#529). It sent `mpeg` and `x-wav`, which the API refuses. The API takes no other formats, so for those the model gets a note, and the client a warning. Another server behind `baseURL` still gets them, as some take more: `audio/ogg` as `ogg`, `audio/x-flac` as `flac`, `audio/mp4` as `m4a`.

  `GeminiBackendAdapter` sends each name of WAV as `audio/wav`. `OpenAIFrontendAdapter` uses the same names in answers.

  New in `aimatey-utils`: `audioFormat(mediaType)`, which returns `'mp3'`, `'wav'` or `undefined`.

- 3befd06: `createErrorFromHttpResponse()` keeps the `Retry-After` of a provider for every status, such as 503 and 529, in `details.retryAfter` (in ms). Before, only a 429 had it. The `error` chunk of a stream has it in the same place.
- Updated dependencies [1d0e4e1]
- Updated dependencies [28d1ba4]
- Updated dependencies [3befd06]
- Updated dependencies [e62fbd1]
  - @johnhenry/aimatey-utils@0.12.0
  - @johnhenry/aimatey-errors@0.5.9

## 0.15.0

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

- 00f4964: `AnthropicBackendAdapter` sends all system messages of a conversation (#521). Before, it sent only the first one, and left out the others without a warning. **The prompt gets longer for conversations with several system messages**, and Claude gets all of them.
- eb6f9bc: `AWSBedrockBackendAdapter` sends an image with its own format (#504): `png`, `jpeg`, `gif` or `webp`, from the media type. Before, each image was sent as `png`. An image of another type becomes a note, with a `content-type-unsupported` warning.
- a7cf2f8: `AnthropicBackendAdapter` goes on when the caller did not keep the `metadata` of one answer in the middle of a conversation. The API refuses thinking with a gap in it, so every later request had a 400. Now the thinking before the gap is left out.
- Updated dependencies [00f4964]
- Updated dependencies [a7cf2f8]
- Updated dependencies [91e49ed]
  - @johnhenry/aimatey-types@0.16.0
  - @johnhenry/aimatey-utils@0.11.0
  - @johnhenry/aimatey-errors@0.5.8

## 0.14.0

### Minor Changes

- 607e327: Clients of the Anthropic format keep the thinking of Claude (#495). `thinking` and `redacted_thinking` blocks of an answer reach the client, streamed too, and go back to the API unchanged and in their places, which a tool loop needs. Before, they were dropped from answers, and sent as JSON text from a history. The `thinking` setting of a request is now sent on as well; it was dropped before.

  In the IR the blocks are opaque, in `metadata.anthropic` of the message, so `createChat()` and other code that keeps the whole message keeps them too. In a stream they are `metadata` chunks with the new field `providerMetadata`. Other adapters ignore both. Without the Anthropic frontend, set `parameters.custom.thinking` to configure thinking.

  `@johnhenry/aimatey-utils` has the helpers `isAnthropicThinking()`, `takeAnthropicThinking()` and `restoreAnthropicThinking()`.

  Newer models refuse thinking when the system prompt, the tools or a message before it changed. `AnthropicBackendAdapter` records what each answer was made with, and leaves out thinking that no longer fits, for example after `historyLimit` cut the history. A `content-redacted` warning says so.

  `Router` can still fall back after a long thinking, and `createCachingMiddleware()` has the `thinking` setting in its key.

- b2e2621: Tools work with `AWSBedrockBackendAdapter` (#491). `tools` and `toolChoice` are sent as `toolConfig`, calls and results as `toolUse` and `toolResult`, and the calls of the model come back as `tool_use`, streamed too, with the finish reason `tool_calls`. `capabilities.tools` is `true`. Before, the tools were dropped without a warning, the calls of the model too, and the calls and results of a conversation went out as the JSON of our own format.

  A request without tools, or with `toolChoice: 'none'`, has no `toolConfig`. The calls and results in its messages are then written as text. Some models of Bedrock have no tools, or only without streaming, and most of the Claude models refuse the choices `required` and a named tool: AWS answers with an error then.

  The catalog says that the Claude models of `aws-bedrock` have tools.

- 5ef173c: `Bridge` accepts messages with documents, audio and video (#501). Its check of a request knew only text, images, tool calls and results, and refused the other content types of the IR with "Invalid content block type".

  A backend whose provider does not take such content writes a note such as `[Document: a.pdf (application/pdf)]` in its place, and adds a `content-type-unsupported` warning to `metadata.warnings` of the response, or of the `start` chunk of a stream. Before, most backends wrote the whole block as JSON into the prompt, with the base64 of the file, and Replicate left it out silently. This also goes for images with Ollama, which got them as JSON, and with Mistral, AI21, Hugging Face and Replicate, which left them out. Bedrock takes no image by URL, and got one without data; it gets the note too.

  `@johnhenry/aimatey-utils` has the helpers `contentToNote()`, `isMediaContent()` and `stringifyWithoutFiles()`.

- 7cbad5b: Tools work with `AzureOpenAIBackendAdapter` and `CloudflareBackendAdapter` (#490). `tools` and `toolChoice` are sent, the calls of the model come back as `tool_use`, streamed too, and `capabilities.tools` is `true`. Before, the tools were dropped with a warning, and the calls and results of a conversation went out as the JSON of our own format in a text, with the role `tool` and no `tool_call_id`.

  The backends whose provider has no tools (Perplexity, Replicate, and the retired Anyscale and GitHub Models) write the calls and results as text that a model can read, for example `[Called time: {"zone":"UTC"}]` and `[Result of time: noon]`. They have a warning of the category `tool-unsupported` for that and for dropped `tools`, also at the start of a stream.

  The catalog no longer has `unsupportedTools` for `azure-openai` and `cloudflare`.

- 5f3dd3e: `ReplicateBackendAdapter` has a setting for how long to wait for a prediction, `maxWaitMs` (new type `ReplicateConfig`). The default is 60 seconds, as before. A model that is not warm can need longer to start, and then a request could never succeed: it was canceled after a minute each time.

  When the time is up and Replicate is still starting the model, the error is now `MODEL_LOADING` instead of `PROVIDER_ERROR`, as the Ollama backend does. It can still be retried, and the circuit breaker of a router no longer counts it as a failure.

  The time that the polls themselves take now counts too, so a slow connection does not make the wait longer than the setting.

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

- Updated dependencies [607e327]
- Updated dependencies [85247d7]
- Updated dependencies [b2e2621]
- Updated dependencies [5ef173c]
- Updated dependencies [203aa1b]
- Updated dependencies [b5a066b]
- Updated dependencies [7cbad5b]
- Updated dependencies [ac3a33f]
  - @johnhenry/aimatey-types@0.15.0
  - @johnhenry/aimatey-utils@0.10.0
  - @johnhenry/aimatey-models@0.5.1
  - @johnhenry/aimatey-errors@0.5.7

## 0.13.3

### Patch Changes

- 5e78284: The second turn of a tool loop works with `AnthropicBackendAdapter` for clients of every format (#489). Results that came as messages with the role `tool`, as those of the OpenAI, Gemini and Ollama frontends and of `createChat()` do, were sent with that role, which the Messages API does not have.
  - They are in a `user` message now, and the results of parallel calls are in one, as Anthropic requires.
  - In a message with results and text, the results come first.
  - A result with `isError` has `is_error: true`.

## 0.13.2

### Patch Changes

- 5c8c858: OpenAI-style backends report a stream that ends in the middle of an event (`data: {"cho`) as `STREAM_INTERRUPTED`, which is worth a retry, and no longer as `STREAM_PARSE_ERROR`, which is not. A cut between two events was already reported this way, and so was a cut in an event of the Anthropic, Gemini, Ollama and Bedrock backends. An event that is complete but not JSON is still a `STREAM_PARSE_ERROR`.
- Updated dependencies [ac141ae]
- Updated dependencies [179b4e1]
  - @johnhenry/aimatey-types@0.14.1
  - @johnhenry/aimatey-utils@0.9.2

## 0.13.1

### Patch Changes

- 8aec91b: `GitHubModelsBackendAdapter`: a stream with an error event, with a frame that cannot be read, or that ends early now ends with an `error` chunk. Before, it ended without `done` and without an error, so a cut answer looked complete. The `done` chunk now has the token usage when the server sends it.
- 62befd8: A stream that fails with an error event in Mistral's format, `data: {"object":"error","message":...}`, now ends with a `PROVIDER_ERROR` that has the message, `type` and `code` of the provider. Before, the event was ignored, and the error only said that the stream was interrupted. It can still be retried, unless the event has the status of a permanent error.
- d950930: Comments in the source and the types use the full package names (`@johnhenry/aimatey-core`, not `aimatey-core`).
- 139f657: `ReplicateBackendAdapter`: `executeStream()` now waits for the prediction, like `execute()`, and gives its output as one chunk. Before, it gave the JSON of the prediction as the text of the answer, and a failed prediction looked like a complete answer. A failed or canceled prediction now ends the stream with an error.

  An abort now takes effect at once while the adapter waits for a prediction, and the prediction is canceled at Replicate, also when the adapter gives up after 60 polls. This applies to `execute()` too. A prediction that has ended at the last poll is no longer reported as timed out.

- 22896ee: A stream of the Anthropic, Gemini, Ollama and Bedrock backends that has a frame which is not JSON now ends with a `STREAM_PARSE_ERROR`, as with the OpenAI-style backends. Before, the frame was logged and left out, so an answer with a part missing looked complete. Empty lines, comments that keep the connection open and `[DONE]` are skipped as before, now without a warning. A body that ends in the middle of a frame stays a `STREAM_INTERRUPTED`, which can be retried.
- Updated dependencies [99f1b4f]
  - @johnhenry/aimatey-types@0.14.0
  - @johnhenry/aimatey-errors@0.5.6
  - @johnhenry/aimatey-utils@0.9.1

## 0.13.0

### Minor Changes

- f75eaba: `estimateCost()` of the backend adapters takes prices from the model registry and the model catalog (`@johnhenry/aimatey-models`, a new dependency without dependencies of its own). The adapters had price tables of their own, most of them for old models and some wrong, such as `gpt-5.6-terra` on Azure.
  - More models have an estimate, and `overrideModelPricing()` works for all of these adapters.
  - The result is `null` when no price is known. Groq, Mistral, NVIDIA, Hugging Face and Cloudflare returned a rough number, or 0, for any model or some models before.
  - Mistral's estimate now has the output too.
  - With the `cost-optimized` strategy, the router puts a backend without an estimate after those with one (see the changes of the router). `overrideModelPricing()` sets a price, except for NVIDIA and Hugging Face.
  - A request without a model is estimated with the default model that the adapter sends. Before, it had no estimate with most of these adapters.
  - The import of a single adapter, such as `@johnhenry/aimatey-backend/mistral`, grows by up to 15 KB gzipped, because it now has the registry and the catalog; the whole package grows by about 11 KB.
  - The catalog has `json: false` for Llama 3.1 on Bedrock and for `meta-llama/llama-3.1-70b-instruct` on OpenRouter, which do not have structured outputs.

- 7ae0f80: `estimateCost()` of the OpenAI, Anthropic and DeepSeek adapters has the output too, as the other adapters do (#413). Before, it counted only the input, so the `cost-optimized` router took Claude Opus 5.6 for cheaper than Gemini 3.8 Flash.
  - The result is higher than before. A limit or a report that is built on it changes.
  - The result is `null` for a model without a known price. Before, it was a rate of 1.25 (OpenAI, DeepSeek) or 1.00 (Anthropic) per 1M tokens for any name. This is also the case for a server of your own behind the OpenAI adapter; `overrideModelPricing()` sets its price.
  - An adapter of your own that extends `OpenAIBackendAdapter` for another provider: give it an `estimateCost()`, or set the prices of its models with `overrideModelPricing()`.
  - Catalog: new field `pricingUnlistedOn` for models whose price the provider no longer lists: `grok-build-0.1` and `mistral-medium-3-5`. Their prices are the last known.

### Patch Changes

- acf081e: `estimateCost()` of the Gemini adapter returns an estimate at the listed price of the model, not `null` (#411). So the `cost-optimized` router can compare Gemini with other backends.
- a820d69: Gemini: an error in a stream that comes as plain JSON is also found when `error` is not the first key of the object, and when the object is an element of an array with more elements. Before, its message was lost, and the stream ended in a retryable `STREAM_INTERRUPTED`.
- 91e1952: The router no longer counts a request without a cost estimate as free (`trackCost: true`).
  - `cost-optimized` chooses among the backends with a known cost first. A backend that has answered requests, but none with a known cost, comes after them. Before, it counted as 0 and got all requests. A backend without requests is still tried first.
  - `totalCost` and `averageCost` of the backend statistics are `undefined`, not 0, when no answered request had a known cost. `averageCost` is the average of the successful requests with a known cost. Before, failed requests and requests without an estimate counted as 0.
  - The metric `ai_matey_backend_cost_usd_total` has no sample for a backend when its cost is unknown or not tracked. Before, it was 0.
  - `estimateCost()` of the Ollama adapter returns 0, not `null`, so a local Ollama still comes first.

- Updated dependencies [5beef75]
- Updated dependencies [f75eaba]
- Updated dependencies [1512ac0]
- Updated dependencies [a47740e]
- Updated dependencies [990ada6]
- Updated dependencies [62710fd]
- Updated dependencies [7ae0f80]
- Updated dependencies [91e1952]
  - @johnhenry/aimatey-models@0.5.0
  - @johnhenry/aimatey-utils@0.9.0
  - @johnhenry/aimatey-types@0.13.1

## 0.12.0

### Minor Changes

- c08e994: `AWSBedrockBackendAdapter` reads the binary event stream that Bedrock sends (#387). Before, a stream from AWS had only the `start` chunk: no text, no `done` and no `error`.
  - `done` has the token usage. It comes after the `metadata` event, or at the end of the body.
  - An error that Bedrock sends inside the stream is an `error` chunk with `statusCode` and `retryable`. `throttlingException`, `internalServerException`, `serviceUnavailableException` and `modelStreamErrorException` can be retried.
  - A stream that ends before `messageStop`, or that has a wrong checksum, ends in an `error` chunk with the code `STREAM_INTERRUPTED`.
  - Lines of JSON, which some proxies send, are still read. A body that is not declared as an event stream is recognized by its first byte.
  - The request asks for `application/vnd.amazon.eventstream` in its `Accept` header, instead of `application/json`.

  Gemini: a stream error that is printed over several lines keeps its message and its code.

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

- dc6a781: `HuggingFaceBackendAdapter`: a consumer that stops a stream at the `start` chunk no longer leaves a listener on its signal.

  0.11.0 fails on runtimes without `AbortSignal.any()`, such as the Edge runtime of Next.js, when a stream is given a signal; 0.12.0 has the fix, and a range of `^0.11.0` does not take it in.

- 2d5e955: The packages no longer need `AbortSignal.any()`, which the Edge runtime of Next.js does not have when it runs locally (#388). There, since backend 0.11.0, a stream with a signal ended in an error chunk.

  New in `aimatey-utils`: `linkSignals(...signals)` combines signals into one, keeps the reason, and has `release()`, which removes its listeners from them when the work has ended.

- Updated dependencies [2d5e955]
  - @johnhenry/aimatey-utils@0.8.1

## 0.11.0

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

- 410d3dc: **Behaviour change:** the OpenAI-style adapters no longer report an answer as `stop` when its finish reason says that it failed or was cut off (#362).
  - A stream that ends with `insufficient_system_resource` or `aborted` (DeepSeek), `network_error` (Z.ai), `abort` (vLLM) or an upper-case `ERROR` ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`. Its message has the reason.
  - `execute()` returns such an answer with its text and with `finishReason: 'error'`, or `'cancelled'` for `abort`. The finish reason `error` itself, which Mistral documents, is now `'error'` too.
  - `model_context_window_exceeded` (Z.ai) is `length`, and so is `model_length` for every adapter, not only Mistral. `sensitive` (Z.ai) is `content_filter`.
  - `content_filter` stays `content_filter` in every OpenAI-style adapter. Before, only OpenAI, the adapters built on it, and Hugging Face reported it; the others, Azure OpenAI and OpenRouter among them, gave `stop`. **Clients of the Anthropic and Mistral frontends** therefore now get `null` for such an answer, where they got `end_turn` or `stop`, because these frontends have no value for it.
  - Exception: a stream of the GitHub Models adapter, whose service was retired, ends in `done` with `error` or `cancelled` instead of an `error` chunk.
  - A reason that is not known is still `stop`.
  - New: `mapOpenAICompatFinishReason`.

- 040073f: **Behaviour change:** the Gemini adapter sends its API key in the `x-goog-api-key` header instead of the `?key=` query parameter, so that the key is no longer in the URLs that proxies and servers log. Google's API accepts both.
  - **If you set `baseURL` to your own proxy, check how it gets the key.** A proxy that reads, checks or replaces `?key=` must do that with the `x-goog-api-key` request header. A proxy that forwards only certain headers must also forward this one. If browsers call the proxy from another origin, its `Access-Control-Allow-Headers` must list it.
  - If `headers` in the config has its own `x-goog-api-key`, it replaces `apiKey` for chat requests and for `listModels()`. `embed()` and `healthCheck()` always send `apiKey`, as before.

- e3a5016: Streams of eleven more adapters report token usage on the `done` chunk: AI21, Anyscale, Azure OpenAI, Cerebras, Cloudflare, DashScope, DeepInfra, Mistral, Perplexity, Together AI and xAI (#341). Four of them now send a new request parameter, `stream_options: { include_usage: true }`: Azure OpenAI, Cloudflare, DashScope and xAI. Azure OpenAI sends it only with `apiVersion` 2024-09-01-preview or later, because older versions do not have the parameter, and the adapter's default version is older. The `done` chunk of these adapters now comes when the provider ends the stream, not at its finish reason.

  A stream that breaks after the finish reason (connection reset, malformed line, provider error) now ends in `done`, for every adapter that reads an OpenAI-style stream and for Cohere, because the answer is complete and a retry would pay for it again. The new optional field `interrupted` of the `done` chunk says what happened. It still ends in `error` when more of the answer had followed the finish reason, when another choice was not finished, or when the arguments of a tool call are not valid JSON. When more text followed the finish reason and `[DONE]` comes without another one, `done` has `interrupted` too. With the eleven adapters above, a provider that sends the finish reason but never ends the stream is waited for 30 seconds at most, unless more text follows. `[DONE]` ends the stream without waiting for the connection to close. The finish reason `error` no longer counts as a normal end.

  On Bun before 1.3.14, which sends a request again by itself when a reused connection is reset, a stream in which a second response follows the first now ends in `error` instead of doubled text.

### Patch Changes

- 1cdf328: The Anthropic, AWS Bedrock, Gemini, GitHub Models and Ollama adapters no longer yield `error` after `done` when the connection is lost, or for Anthropic an error event arrives, once the answer is complete.
- c031f26: Stopping a stream early now closes the connection to the provider. Before, after a `break` in the loop, or after a malformed line or an error event, the connection stayed open: the provider could keep generating, and a Node process could stay alive. Every backend adapter that sends an HTTP request now aborts it when its stream ends for any reason, also when the consumer stops at the `start` chunk, before any text. The Chrome AI adapter cancels its prompt stream when the consumer stops.
- c76f13b: Streams that end early or in an unusual way.
  - **OpenAI-style adapters, several choices:** whether a tool call was cut by the token limit or a content filter is now decided by the finish reason of its own choice, not by the last one in the stream. Before, half a tool call with `tool_calls` could end in `done` because another choice ended with `length`.
  - **OpenAI-style adapters and Cohere:** an answer that the token limit or a content filter cut in the middle of a tool call stays `done` when the connection breaks after the finish reason, with `interrupted`, as for every other complete answer. Before, it was a retryable error.
  - **Anthropic, Gemini and Ollama:** a body that ends before the last event of the answer now ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`. Before, there was no last chunk. A last line without a newline is now read.
  - **Anthropic:** nothing follows an `error` event any more. Before, a `done` or a second `error` could.
  - **Gemini and Ollama:** an error that the provider sends in the stream, and a prompt that Gemini blocked, end in an `error` chunk with code `PROVIDER_ERROR` and the provider's message.

- Updated dependencies [08aab3d]
- Updated dependencies [e3a5016]
- Updated dependencies [e28da2b]
  - @johnhenry/aimatey-utils@0.8.0
  - @johnhenry/aimatey-types@0.13.0
  - @johnhenry/aimatey-errors@0.5.5

## 0.10.4

### Patch Changes

- cd7e413: `DEFAULT_ANTHROPIC_MODELS`, the list `listModels()` falls back to when Anthropic's models API cannot be reached, now has Claude Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5 and the 5.5 / 5.1 models, with the limits on Anthropic's models page (Opus 5 and Opus 4.8 are 1M context and 128K output, not 200K and 64K). The id `claude-opus-4.5-20251124` was not an Anthropic model id and is now `claude-opus-4-5-20251101`; Claude Sonnet 4.5 is removed because it was retired on 2026-11-30. The adapter's default model does not change (#340).
- 459f31b: `AnthropicBackendAdapter.listModels()` reads `GET /v1/models` (all pages, cached) and returns `source: 'remote'`. It falls back to the built-in list if the API cannot be read, except with `forceRefresh`, which throws. Adds `invalidateModelCache()` (#205).
- ddfa7f8: The Anthropic adapter no longer sends `temperature`, `top_p` or `top_k` to Claude Opus 5.x, Fable 5.x and Haiku 5.5, which answer HTTP 400 when they are set. It leaves them out and adds a warning to the response, as it already did for Opus 4.7, Opus 4.8 and Sonnet 5 (#344). `executeStream` now has that warning too, in the metadata of its `start` chunk; before, a stream dropped the parameters without saying so. Claude Mythos Preview, which has the same limit, is covered as well.
- 8b628ab: The AWS Bedrock adapter no longer sends `temperature` or `topP` to Claude 4.7 and later, which reject them. It leaves them out and adds the same warning as the Anthropic adapter, to the response of `execute` and to the `start` chunk of `executeStream` (#349).

  Claude 4.5 and 4.6 answer HTTP 400 when a request has both `temperature` and `top_p`. The Anthropic and Bedrock adapters now send `temperature` and leave out `top_p` in that case, with a warning. A request with only one of them is sent as before.

- 76217e8: `GitHubModelsBackendAdapter` and the `@johnhenry/aimatey-backend/github-models` subpath are deprecated: GitHub retired GitHub Models on 2026-07-30, so requests to the default URL fail. The first request prints one `console.warn` per process. Nothing else changes; the adapter will be removed in the next major version (#203).
- c33d28a: **Behaviour change:** `executeStream` on the OpenAI adapter and the adapters that extend it (Groq, DeepSeek, NVIDIA, LM Studio, Moonshot, SambaNova, Inception, OmniRoute) now ends with a retryable `STREAM_INTERRUPTED` error when the body sends `data: [DONE]` but no `finish_reason`. Before, that counted as a complete answer with `finishReason: 'stop'`, so an answer cut by a gateway looked complete. The other OpenAI-style adapters already did this. If your server never sends a `finish_reason`, treat an `error` chunk with code `STREAM_INTERRUPTED` as the end of the stream and use the content received so far. The message of that error no longer says that `[DONE]` was missing. A last chunk that has a `finish_reason` but no `delta` is now read instead of skipped.
- 8a6354e: `FireworksAIBackendAdapter.executeStream` now reports token usage. Fireworks sends it in a last chunk after `finish_reason`; the adapter had already emitted its `done` chunk by then and dropped it. The `done` chunk is now emitted when the stream ends.
- 92eecd4: Errors, stream error chunks and warnings about a failed request no longer repeat its credentials:
  - An API key or custom header with a line break in it made the runtime's error quote the whole value. The error now names the header and says what to check.
  - Errors of the runtime no longer quote the request URL, only its scheme and host. If `baseURL` is not a valid HTTP URL, or has an `@` after its host (which can be a part of a password that is not percent-encoded), the error keeps its type and code, and its message names the option instead of quoting it.
  - If the provider repeats a credential of the request in an HTTP error, a stream error, a `decide()` error or data that cannot be read, it is replaced by `[REDACTED]`. That covers `Authorization`, cookies, headers whose names say that they hold a key, token or secret, and the user name, password and query parameters of the URL, as they are or in the usual escapes of URLs and JSON. It does not cover values shorter than six characters, the path of the URL, or a credential that the provider sends back in another encoding.
  - The class, code and retryability of the adapter's error do not change, with one exception: on Bun, an answer with status 200 and an empty body now gives the same error as on Node and Deno.
  - `LiteRtLmBackendAdapter` names a model file that it cannot fetch without the user name, password and query of its URL.

- 44ecf2e: The Anthropic and AWS Bedrock adapters send only `temperature` to Claude Opus 4.1 when a request has both `temperature` and `top_p`, and add a warning, as they do for Claude 4.5 and 4.6. Anthropic's release notes say that Opus 4.1 accepts one of the two, not both.
- ba569cb: **Behaviour change:** `executeStream` on the Cerebras, DashScope, DeepInfra, Fireworks, Mistral and AI21 adapters no longer hides a failed stream (#197). An in-stream error event (`data: {"error": ...}`) now ends the stream with an `error` chunk (`PROVIDER_ERROR`, with the provider's message), a `data:` line that is not JSON ends it with `STREAM_PARSE_ERROR`, and a body that ends without a `finish_reason` ends it with a retryable `STREAM_INTERRUPTED`. Before, these streams skipped the bad frame or ended with no `done` and no `error`, so a cut answer looked complete; callers with retry or fallback will now see the failure. To keep a partial answer, treat an `error` chunk with code `STREAM_INTERRUPTED` as the end of the stream and use the content received so far. Complete streams are unchanged, except that a stream gets one `done` chunk, for the first `finish_reason`.
- def1eed: **Behaviour change:** `executeStream` on the Azure OpenAI, Perplexity and Anyscale adapters no longer hides a failed stream (#197). An in-stream error event (`data: {"error": ...}`) now ends the stream with an `error` chunk (`PROVIDER_ERROR`, with the provider's message), a `data:` line that is not JSON ends it with `STREAM_PARSE_ERROR`, and a body that ends without a `finish_reason` ends it with a retryable `STREAM_INTERRUPTED`. Before, these streams skipped the bad frame or ended with no `done` and no `error`, so a cut answer looked complete; callers with retry or fallback will now see the failure. To keep a partial answer, treat an `error` chunk with code `STREAM_INTERRUPTED` as the end of the stream and use the content received so far. Complete streams are unchanged, except that a stream gets one `done` chunk, for the first `finish_reason`.

  `GitHubModelsBackendAdapter` is not changed: the service was retired on 2026-07-30 (#203).

- 27b1438: **Behaviour change:** `executeStream` on the Together AI, OpenRouter, Hugging Face, Cohere and Cloudflare adapters no longer hides a failed stream (#197). An in-stream error event (`data: {"error": ...}`) now ends the stream with an `error` chunk (`PROVIDER_ERROR`, with the provider's message), a `data:` line that is not JSON ends it with `STREAM_PARSE_ERROR`, and a body that ends without a `finish_reason` (`message-end` for Cohere) ends it with a retryable `STREAM_INTERRUPTED`. Before, these streams skipped the bad frame or ended with no `done` and no `error`, so a cut answer looked complete; callers with retry or fallback will now see the failure. To keep a partial answer, treat an `error` chunk with code `STREAM_INTERRUPTED` as the end of the stream and use the content received so far. Complete streams are unchanged, except that a stream gets one `done` chunk, for the first `finish_reason`.

  Hugging Face already reported all three cases and Cohere a cut stream, but as an `error` chunk with code `StreamError` and `details.errorCode` `STREAM_ERROR`. They now use the codes above, and a cut stream is marked `details.retryable: true`.

- c87c6c3: `XAIBackendAdapter.executeStream` no longer hides a failed stream. An in-stream error event (`data: {"error": ...}`) now ends the stream with an `error` chunk (`PROVIDER_ERROR`, with the provider's message), a `data:` line that is not JSON ends it with `STREAM_PARSE_ERROR`, and a body that ends without a `finish_reason` ends it with a retryable `STREAM_INTERRUPTED` instead of ending with no `done` chunk at all. This is the behaviour `OpenAIBackendAdapter` got in #195. Both adapters now read the body with one shared, exported helper, `readOpenAICompatSSE` (with `streamFailureChunk` and `streamInterruptedFailure`), which also accepts `data:` lines without a space after the colon. The other adapters with their own SSE loop are not changed yet (#197).
- Updated dependencies [459f31b]
- Updated dependencies [03d3f62]
- Updated dependencies [83bbe43]
- Updated dependencies [1f92b79]
- Updated dependencies [670a752]
- Updated dependencies [06a993d]
  - @johnhenry/aimatey-types@0.12.0
  - @johnhenry/aimatey-utils@0.7.2
  - @johnhenry/aimatey-errors@0.5.4

## 0.10.3

### Patch Changes

- 3945d75: The AWS Bedrock adapter merges adjacent same-role messages into one, because the Converse API rejects a conversation that does not alternate between user and assistant. `generateObject` / `streamObject` with `messages` can produce two `user` messages in a row.
- dea27df: OpenAI backend: send `max_completion_tokens` instead of `max_tokens` to every current OpenAI chat family, not just gpt-5 and the o-series. `gpt-6-luna` (and gpt-6.1-sol, gpt-6-astra) rejected `max_tokens` with a 400, so any call with `maxTokens` set failed. `requiresMaxCompletionTokens(model)` now treats the legacy families (gpt-3.x, gpt-4.x) as the exception and any `gpt-N` with N >= 5 or `o<N>` model as modern, so the next family needs no change. Names that are not OpenAI families (Llama, Mistral, `gpt-oss`, ...) keep `max_tokens`, so OpenAI-compatible servers are unaffected. Closes #292.
- Updated dependencies [3945d75]
- Updated dependencies [274bc8c]
  - @johnhenry/aimatey-utils@0.7.0
  - @johnhenry/aimatey-types@0.11.0
  - @johnhenry/aimatey-errors@0.5.3

## 0.10.2

### Patch Changes

- Updated dependencies [2c0700d]
- Updated dependencies [211dc02]
  - @johnhenry/aimatey-types@0.10.0
  - @johnhenry/aimatey-errors@0.5.2
  - @johnhenry/aimatey-utils@0.6.4

## 0.10.1

### Patch Changes

- Updated dependencies [2c26308]
- Updated dependencies [2c26308]
  - @johnhenry/aimatey-types@0.9.0
  - @johnhenry/aimatey-errors@0.5.1
  - @johnhenry/aimatey-utils@0.6.3

## 0.10.0

### Minor Changes

- 3a31c05: Stop dropping request options on the way through:
  - Ollama backend: `responseFormat` is now native (sent as Ollama's `format` JSON Schema instead of a prompt instruction), and `seed`, `frequencyPenalty`, `presencePenalty` and `parameters.custom.repeatPenalty` (as `repeat_penalty`) are forwarded.
  - OpenAI frontend: `response_format` (`json_schema`, `json_object`) maps to `responseFormat`, and `top_k` maps to `parameters.topK`.
  - Middleware: importing the package root no longer breaks bundlers (esbuild, webpack, Vite) when the optional OpenTelemetry peers aren't installed.

## 0.9.0

### Minor Changes

- b77cb17: Cohere adapter moves from the legacy `/v1/chat` to the v2 Chat API (`/v2/chat`), with native tool calling (#215).
  - `capabilities.tools` is now `true`: `tools` / `toolChoice` map to v2 function tools, assistant `tool_calls` become `tool_use` blocks (an optional leading text block, then one block per call), and IR `tool_use` / `tool_result` history is sent as assistant `tool_calls` and `role: 'tool'` messages with `tool_call_id`. Streamed `tool-call-start` / `-delta` / `-end` events become `tool_use` chunks (`id`, `name`, `inputDelta`, `index`) and the `done` message holds the assembled `tool_use` blocks with `finishReason: 'tool_calls'`. The model's `tool_plan` is not surfaced.
  - `toolChoice`: v2 only supports forcing or forbidding tools, so `'required'` sends `REQUIRED`, `'none'` sends `NONE`, `'auto'` is the default, and `{ name }` sends `REQUIRED` with only that tool offered.
  - Breaking for 0.x: the wire format changed. Requests send a `messages` array (system, user, assistant, tool) instead of `message` / `chat_history` / `preamble`, so the last message no longer has to be from the user. `CohereRequest`, `CohereResponse` and the stream event types are now the v2 shapes. Streaming is real SSE (`content-delta`, `tool-call-*`, `message-end`) instead of newline-delimited JSON, and usage now reaches the final `done` chunk. `seed` is now sent (`supportsSeed: true`) and up to 5 stop sequences are allowed. `finish_reason` `ERROR` and `TIMEOUT` now map to `'error'` (they were `'stop'`); `STOP_SEQUENCE` maps to `'stop'` and `TOOL_CALL` to `'tool_calls'`.
  - Removed: the v1-only `connectors` option (`parameters.custom.connectors`) is no longer sent; v2 has no connectors. `parameters.custom.documents` and citations (`metadata.custom.citations`, and `citations` on the `done` chunk) keep working.
  - `baseURL` migration: the default is now `https://api.cohere.com/v2`. A custom `baseURL` ending in `/v1` (including the old `https://api.cohere.ai/v1`) is rewritten to `/v2`; a bare origin such as a proxy gets `/v2` appended; any other path is used as given. `listModels()` and `healthCheck()` still call the v1 `/models` and `/check-api-key` endpoints, and `embed()` is unchanged.
  - The default model is now `command-r7b-12-2024` when neither `parameters.model` nor `defaultModel` is set (v2 requires a model).

- f0bb17c: Keep the provider's request id on HTTP errors (#213). `createErrorFromHttpResponse` now puts the id from `x-request-id`, `request-id` (Anthropic), `x-amzn-requestid` / `x-amzn-request-id` (AWS), `x-ms-request-id` or `apim-request-id` (Azure) on `error.details.requestId`, and stream `error` chunks carry it in `error.details.requestId`. New `extractRequestId(headers)` export. Replicate's HTTP errors now also receive the response headers.
- 338d5a8: Native function calling for the Gemini backend adapter (#214). IR tools map to `tools[].functionDeclarations`, `toolChoice` maps to `toolConfig.functionCallingConfig` (`AUTO` / `ANY` / `NONE`, plus `allowedFunctionNames` for a named tool), `functionCall` parts become `tool_use` blocks (finish reason `tool_calls`), and `tool_result` blocks become `functionResponse` parts with the function name resolved from the earlier `tool_use`. Gemini sends no call ids, so `call_<n>` ids are generated. Streamed calls are assembled into `tool_use` chunks and `done` message blocks like the other adapters. `capabilities.tools` is now `true` and the tool-unsupported warning is gone.

  `ToolUseContent` and the `tool_use` stream chunk gain an optional, backward-compatible `providerMetadata` field. Gemini keeps its `thoughtSignature` at `providerMetadata.gemini.thoughtSignature` and echoes it on the `functionCall` part when the block is sent back; other adapters ignore it.

  Fix: `executeStream` now calls `streamGenerateContent` with `alt=sse`. Without it Gemini returns a JSON array, so no `data:` lines were parsed and streaming yielded no content.

- ba9e690: Hugging Face adapter moves to the Inference Providers router's OpenAI-compatible chat completions (#216), with native tool calling.
  - Requests go to `https://router.huggingface.co/v1/chat/completions` with a `messages` array (the flattened `inputs` prompt and the legacy `api-inference.huggingface.co` text-generation endpoint are gone). Streaming is now real SSE, with usage on the final chunk, instead of one blocking response split in two. Authenticate with a Hugging Face token that has the "Inference Providers" permission.
  - `capabilities.tools` is now `true`: `tools` / `toolChoice`, blocking `tool_calls`, streamed tool-call fragments and `tool_use` / `tool_result` history work through the shared OpenAI-compatible helpers. Capabilities also change to `streaming: true`, `supportsSeed`, `supportsFrequencyPenalty`, `supportsPresencePenalty` true (sent natively) and `maxStopSequences: 4`; `topK` is no longer sent.
  - Breaking for 0.x: the wire format changed. `temperature: 0` is now sent as-is (the old greedy/`do_sample` mapping and the `repetition_penalty` mapping are removed), and `HuggingFaceRequest` / `HuggingFaceResponse` are now the chat completions shapes.
  - Custom `baseURL` migration: `https://api-inference.huggingface.co` is mapped to the router; a bare origin such as a dedicated Inference Endpoint (`https://xyz.endpoints.huggingface.cloud`) gets `/v1` appended (text-generation-inference serves chat completions at `/v1/chat/completions`); a URL that already has a path (`.../v1`) is used as given. Endpoints that only expose the old `/models/<id>` prompt API must stay on the previous release.

### Patch Changes

- Updated dependencies [f0bb17c]
- Updated dependencies [338d5a8]
  - @johnhenry/aimatey-errors@0.5.0
  - @johnhenry/aimatey-types@0.8.0
  - @johnhenry/aimatey-utils@0.6.2

## 0.8.0

### Minor Changes

- 5652650: Native tool calling for more OpenAI-compatible adapters (#207). Together AI, Fireworks, Mistral, xAI, Cerebras, DashScope, DeepInfra, Inception and AI21 now declare `capabilities.tools: true` and map `request.tools` / `toolChoice` to function schemas, blocking `tool_calls` to `tool_use` blocks, streamed tool-call fragments (assembled by index) to `tool_use` stream chunks and the final `done` message, and `tool_use` / `tool_result` history to assistant `tool_calls` and `role: 'tool'` messages. The mapping is shared (`buildOpenAICompatToolFields`, `convertIRMessageToOpenAICompat`, `buildOpenAICompatResponseMessage`, `ToolCallAssembler`, exported from `shared`) and the OpenRouter adapter now uses it too. AI21 sends `tools` only, since its docs do not list `tool_choice`. The OpenAI adapter (and the adapters built on it) no longer fails on a `content: null` reply that carries `tool_calls`.

## 0.7.0

### Minor Changes

- ec7f8e8: HTTP failures keep what the provider said. `createErrorFromHttpResponse` now puts the provider's own message (parsed from the response body, credentials redacted) in `error.message` and on the new `error.providerMessage`, keeps the status on the new `error.statusCode` and the redacted body on `error.details.responseBody`, and accepts the response headers so `RateLimitError.retryAfter` (ms) is parsed from `Retry-After`/`retry-after-ms`. 400 stays a non-retryable `ValidationError`, 404/410 about a model is `UNSUPPORTED_MODEL`, 5xx stays retryable. Every backend adapter now rethrows any `AdapterError` unchanged instead of re-wrapping a 401/403/429/400 as a retryable `PROVIDER_ERROR` (retry middleware no longer retries a bad key), and a failed stream's `error` chunk carries `details` (`errorCode`, `retryable`, `statusCode`, `providerMessage`, `retryAfter`) (#193).

### Patch Changes

- Updated dependencies [ec7f8e8]
  - @johnhenry/aimatey-errors@0.4.0
  - @johnhenry/aimatey-types@0.7.1
  - @johnhenry/aimatey-utils@0.6.1

## 0.6.0

### Minor Changes

- fa0705f: OpenRouter adapter: tool calling. `fromIR` maps `tools`, `toolChoice`, `tool_use` and `tool_result`; `toIR` and `executeStream` return `tool_calls` as `tool_use` blocks (streamed argument fragments are assembled by index, and the `done` chunk now waits for the trailing usage chunk). `capabilities.tools` is now `true`, and the `tool-unsupported` warning is gone for OpenRouter (#200).

## 0.5.1

### Patch Changes

- 4889afb: OpenAI-compatible streaming no longer hides failures. An in-stream `error` event, a malformed `data:` frame, or a body that ends with neither `finish_reason` nor `[DONE]` now ends the stream with an `error` chunk (`PROVIDER_ERROR`, `STREAM_PARSE_ERROR`, `STREAM_INTERRUPTED`) instead of a normal `done`. A final `data: [DONE]` with no trailing newline is also handled.

## 0.5.0

### Minor Changes

- ed1278a: Typed-decision backends share one System One client. New `buildSystemOneRequest`, `parseSystemOneResponse`, `postSystemOne` and `decideViaSystemOne` (plus the `SYSTEMONE_DIALECTS` table and `SystemOneDialect` type) handle the `systemone`, `openrouter`, `vercel-evaluate`, `cloudflare` and (unverified) `openai-decisions` wire dialects: `type` present or inferred, `legend` ignored, object or array score probabilities, optional `probabilities`/`confidence` left absent, snake- and camelCase usage, and a missing answer throws a `ProviderError` naming the question. Responses are checked with `validateDecisionResponse` and its findings land on `metadata.warnings`. `TypeSafeBackendAdapter` is refactored onto it with unchanged behavior.

  `OllamaBackendAdapter` gains `decide()` over `/v1/systemone` (base64 images, `parameters.custom.keepAlive`; a `url` image source throws), declares `decisions`, `decisionTypes`, `decisionLimits` (64 questions, 255 options, 26 levels), `decisionImages` and `decisionModels`, and `listModels()` marks decision models (`nimble`, `tev1`, `kev`, `clef`, `strands-decider`, `laya`) with `metadata.kind: 'decision'`; see `isOllamaDecisionModel`.

  New decision-only `SystemOneBackendAdapter` for self-hosted Kev, Strands Decider, `laya[serve]` and Nimble servers, Vercel AI Gateway and OpenRouter.

- 902e408: `decide()` on four more hosted backends, all through the shared System One client. `CloudflareBackendAdapter` answers with Clef / Clef-flash at Workers AI's `/ai/run/@cf/cloudflare/<model>` (derived from `accountId` or an `/ai/v1` `baseURL`; `@cf/cloudflare/clef` aliases map to the short name, other models are rejected; images go as base64 data URLs, at most 4; the `result` envelope and Workers-binding shapes both parse; a `success: false` envelope surfaces as an error). `OpenRouterBackendAdapter` uses `/api/alpha/decisions` (new `decisionsEndpoint: 'systemone'` falls back to `/api/v1/systemone`), passing `parameters.custom.provider` / `trace` / `session_id` / `user` and mapping `id`, `provider` and `usage.cost`. `PerplexityBackendAdapter` uses `/v1/decisions` with `pplx-decider-v1-27b`. `InceptionBackendAdapter` serves Mercury Decide at `<baseURL>/systemone` (unverified native endpoint). Each declares `decisions`, `decisionTypes`, `decisionModels`, `decisionImages` and (Cloudflare, OpenRouter) `decisionLimits`. New `estimateSystemOneCost()` helper and `imageFormat: 'data-url'` option on the client; the `cloudflare` dialect now also sends `model` in the body.
- 5936850: `TogetherAIBackendAdapter` implements `decide()` for Together's Tev1 models (`together/Tev1-4B-experimental`, `together/Tev1-0.8B-experimental`). Tev1 is not a System One API: each question is one chat-completions call (fixed system prompt, a JSON user message of `state` / `question` / `options`, `temperature: 0`, `logprobs` with `top_logprobs: 24`) and the model answers one letter, A to X. Questions run concurrently, 4 at a time by default (`parameters.custom.concurrency`).
  - `choice` is native (2 to 24 options; more throws a `ProviderError` naming the question). `noul` and `score` are emulated on the same protocol with neutral option keys (`0`/`1`, `0`..`N-1`) to avoid option-name bias, and each emulated answer carries a warning.
  - `probabilities` are the softmax of the first token's `top_logprobs` over the valid option letters (letters missing from it get 0), `confidence` is `1 - H(p) / ln(n)`. When Together returns no logprobs the answer has neither, plus a warning.
  - Capabilities: `decisions`, `decisionTypes: ['choice']`, `decisionsEmulatedTypes: ['noul', 'score']`, `decisionLimits: { maxChoiceOptions: 24 }`, `decisionModels`, `decisionImages: false`. `estimateDecisionCost()` reads the registry ($0.042 per 1M input tokens).

- 63bf805: The Ollama adapter now supports tool calling (#168). `capabilities.tools` is `true`; `request.tools` is forwarded to `/api/chat` as `tools`, `message.tool_calls` becomes IR `tool_use` content with `finishReason: 'tool_calls'` (a call without a server-supplied id gets the deterministic id `call_<index>`), and IR `tool_use` / `tool_result` blocks in the history are sent back as assistant `tool_calls` and `role: 'tool'` messages (with `tool_name` when resolvable). Streamed tool calls are emitted as `tool_use` chunks and assembled on the `done` chunk. `toolChoice: 'none'` withholds the tools; `'required'` and a forced tool name have no Ollama equivalent and add a `parameter-unsupported` warning.
- 59f7fbe: `OpenAIBackendAdapter.decide()` speaks OpenAI's Decisions API (`POST /v1/decisions`, preview): `input` plus a `questions` array of `choice` / `predicate` / `score`, answers matched by `name`, probabilities as `{ value, probability }` arrays. It is on by default for api.openai.com and opt-in elsewhere with the new `decisions: true` config (`OpenAIBackendAdapterConfig`); the OpenAI-compatible adapters (Groq, LM Studio, OmniRoute, ...) keep not offering `decide()`. Images are sent as `data:` URLs (a `url` source throws), and an object `state` is sent as JSON text. New exports: `buildOpenAIDecisionsRequest`, `parseOpenAIDecisionsResponse`. The API enforces 2 to 255 choices, 2 to 10 levels and 200 questions, declared in `decisionLimits`.

  Removed the never-shipped, unverified `'openai-decisions'` dialect from `SystemOneBackendAdapter` / `SYSTEMONE_DIALECTS` (and the `predicate` / `rubric` answer-type aliases); OpenAI's wire format is not System One, so use `OpenAIBackendAdapter` instead.

### Patch Changes

- a75dfb1: Every shipped adapter now sets `IRProvenance.locality` on the hop it adds (#174). Cloud providers declare `'external'`. The OpenAI-compatible family (including LM Studio and OmniRoute), Ollama and the System One adapters derive it from the resolved base URL: `'same-host'` for loopback or a unix socket, `'external'` otherwise, with `servedBy` set to the URL's `host[:port]`. `native-apple`, `native-laya`, `native-node-llamacpp` and the in-browser adapters declare `'in-process'`; `native-model-runner` stamps `'same-host'` (its runner is a child process) on whatever its subclasses build. The function backend takes an optional `locality` config, since only its author knows what the function does.

  Warm-up signals: Ollama reports `MODEL_LOADING` for a 503 "loading model" and for a deadline that expired while `/api/ps` shows the model not resident (also in-band on a stream); `native-model-runner` reports it for a request that arrives while `start()` is still waiting for the process; `native-node-llamacpp` reports it for a request that arrives while another request's load is running, and no longer loads the model twice in that case.

- 3a3c98b: The Together decision adapter computes `confidence` with the shared `decisionConfidence` from `@johnhenry/aimatey-utils` (same value as before).
- b74fe24: `TypeSafeBackendAdapter.decide()` now throws a `ProviderError` naming the question when the provider omits an answer, instead of silently skipping it and handing the caller an `answers` map with a hole in it. (The old comment claiming validation happened upstream was wrong; nothing upstream validated.)
- e853983: `TypeSafeBackendAdapter` maps `usage.output_tokens` and `usage.cost` onto `usage.outputTokens` and `usage.cost` (`usage.details.cost` is kept for one release), sets `response.provider`, declares `decisionTypes`, `decisionLimits` (255 options, 10 levels, 32,000 state tokens, 0 images) and `decisionImages: false`, and tolerates answers without `probabilities` / `confidence`. Images on a request are dropped with a `capability-unsupported` warning rather than silently. Its `jev-1.13.0` model registration moved from the constructor into the registry seed in `@johnhenry/aimatey-utils`, which now also carries the other decision models.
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

## 0.4.0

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

## 0.3.2

### Patch Changes

- 778276a: Refresh the default OpenAI/Anthropic/Gemini model catalogs and add current-generation Azure OpenAI pricing entries.

  **Retired/retiring model IDs removed from `DEFAULT_OPENAI_MODELS`**: `gpt-4o`, `gpt-4o-mini`,
  `gpt-4-turbo`, `gpt-3.5-turbo` are all on OpenAI's own retirement schedule (some already
  unreachable, the rest by Oct/Dec 2026). Replaced with `gpt-6-astra`, OpenAI's current flagship,
  alongside the existing `gpt-5.6-sol`/`terra`/`luna` tier.

  **`DEFAULT_ANTHROPIC_MODELS` updated to the current lineup**: added `claude-fable-5-1` (current
  top tier), `claude-opus-5`, and `claude-haiku-4-5-20251001` (used elsewhere in this adapter as the
  runtime default, but was missing from this catalog entirely - a real inconsistency). Removed
  confirmed-retired snapshots: `claude-3-5-sonnet-20241022` (retired 2025-10-28),
  `claude-3-5-haiku-20241022` (retired 2026-02-19), `claude-sonnet-4-20250522` and
  `claude-opus-4.1-20250805` (both deprecated/retiring). `claude-opus-4.5-20251124` and
  `claude-sonnet-4.5-20250929` are kept since they're still served, one generation behind current.

  **`DEFAULT_GEMINI_MODELS`**: removed `gemini-2.0-flash`/`gemini-2.0-flash-lite` (shut down
  2026-06-01 per Google's own migration guidance). `gemini-3-pro` renamed to `gemini-3.1-pro`,
  the current agentic/coding flagship. Left `gemini-2.5-flash`/`gemini-2.5-pro` in place -
  Google's own deprecation page has flip-flopped on a 2.5 shutdown date, so removing them now would
  be guessing, not verifying.

  **Azure OpenAI's `estimateCost()` pricing table**: added entries for `gpt-6-astra` and the
  `gpt-5.6-*` family. The existing `gpt-4o`/`gpt-4-turbo`/etc. entries and the `gpt-4o` default
  deployment-name fallback are deliberately left alone - Azure deployment IDs are arbitrary names
  the resource owner chose, not a selectable provider model list, so an older deployment may well
  still be named `gpt-4o` long after OpenAI's own API retires that name (same reasoning already
  documented in the provider-default-model-fixes changeset).

  Not touched: Mistral's default catalog. Research on Mistral's exact current model IDs was
  aggregator-sourced rather than verified against Mistral's own docs, so no changes were made there
  rather than guess.

## 0.3.1

### Patch Changes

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

## 0.3.0

### Minor Changes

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

### Patch Changes

- 7368d9a: Stop caller-supplied headers overwriting AWS Bedrock's computed SigV4 material (#103).

  ## Auth failed open

  `getHeaders()` ended with:

  ```ts
  return { ...headers, ...this.config.headers };
  ```

  `this.config.headers` was spread **last**, so any caller-supplied header won over the ones
  signing had just computed -- `Authorization`, `X-Amz-Date` and `X-Amz-Security-Token`
  included. A caller who set any of them replaced the SigV4 material _after_ the signature had
  been calculated over the real values. The request then failed with a generic AWS signature
  error that points nowhere near `config.headers`, so the cause was invisible from the call
  site.

  ## Precedence is now explicit

  Lowest to highest:
  1. transport defaults (`Content-Type`, `Accept`)
  2. `config.headers` from the caller
  3. the computed SigV4 material

  ```ts
  return { ...defaultHeaders, ...this.config.headers, ...authHeaders };
  ```

  The auth headers are built into their own object so they can be applied after the caller's,
  rather than being mixed into the defaults before them.

  **Caller headers still beat the transport defaults.** That is deliberate. The reported defect
  is about auth, and demoting `config.headers` beneath _everything_ -- which the minimal
  one-line reversal would have done -- would silently remove `Content-Type` / `Accept`
  overrides that work today and are none of signing's business.

  **When no AWS credentials are configured, nothing changes.** The auth object is empty, so a
  caller supplying their own `Authorization` (a fronting proxy, a sidecar signer) still gets it
  through. There is no signature to protect in that case.

  | config                            | before                           | after                   |
  | --------------------------------- | -------------------------------- | ----------------------- |
  | creds + caller `Authorization`    | caller's wins, AWS rejects it    | computed signature wins |
  | creds + caller `X-Amz-Date`       | caller's wins, signature invalid | computed date wins      |
  | creds + caller `X-Custom-*`       | passed through                   | passed through          |
  | creds + caller `Accept`           | caller's wins                    | caller's wins           |
  | no creds + caller `Authorization` | caller's wins                    | caller's wins           |

  ## Scope

  The signed set remains `host` + `x-amz-date` (+ the session token when present), and caller
  headers are still not part of it. That is legal SigV4 -- you sign what you declare in
  `SignedHeaders` -- and is unchanged here. The defect was the override, not the coverage.

  Header names differing only in case (`authorization` vs `Authorization`) are still not
  normalized; `Record<string, string>` can hold both and `fetch` would collide them on the
  wire. That is a separate surface from the precedence bug fixed here.

  `patch`, not `minor`: the only behaviour that changes is a combination that could not have
  worked -- a caller overriding the signature material while the adapter was signing produced
  an AWS rejection, not a working request.

- Updated dependencies [f8266bf]
- Updated dependencies [07842f9]
- Updated dependencies [9ac5666]
- Updated dependencies [2ef419e]
- Updated dependencies [5596299]
- Updated dependencies [5596299]
  - @johnhenry/aimatey-types@0.4.0
  - @johnhenry/aimatey-utils@0.3.0
  - @johnhenry/aimatey-errors@0.2.1

## 0.2.0

### Minor Changes

- f8df89f: Make AWS Bedrock's SigV4 signing spec-correct and browser-safe (#38).

  Issue #38 reported that the Bedrock adapter's `Authorization` header was a
  placeholder with no computed signature. Real signing landed in #45, so the
  headline defect was already fixed; verifying it turned up two further
  problems, both fixed here and both now pinned by AWS's own published
  `aws-sig-v4-test-suite` vectors (12 cases, copied verbatim from the suite
  rather than generated by this implementation).
  - **Canonical header values were not fully normalized.** SigV4 requires
    leading/trailing whitespace to be trimmed _and_ runs of internal whitespace
    collapsed to a single space; the signer only trimmed. Any signed header
    containing repeated spaces or a folded continuation line therefore produced
    a signature AWS would reject. AWS's `get-header-value-trim` vector
    (`"a   b   c"` must canonicalize to `"a b c"`, collapsing inside quotes too)
    and `get-header-value-multiline` both failed before this change. Bedrock
    itself only signs `host`, `x-amz-date` and `x-amz-security-token`, none of
    which carry such values in practice, so this was a latent defect in the
    exported signer rather than a live Bedrock outage.
  - **The signer imported `node:crypto`.** Because
    `packages/backend/src/index.ts` re-exports the Bedrock provider, that import
    landed in the module graph of _every_ `@johnhenry/aimatey-backend` consumer,
    breaking browser, webview, Capacitor/Electron-renderer and edge bundles
    where bundlers externalize `crypto` and `createHmac` is `undefined` at
    runtime -- the same failure mode as #48. Signing now uses the Web Crypto API
    (`globalThis.crypto.subtle`), available in Node 18+, browsers, Deno, Bun and
    edge runtimes, and raises a clear `ProviderError` where it is absent instead
    of failing obscurely. A test asserts the provider source imports no `node:`
    builtin, so this cannot silently regress.

  **Breaking:** because Web Crypto is async, the exported `signAwsRequestV4()`
  now returns `Promise<SigV4SignResult>` instead of `SigV4SignResult`. It shipped
  synchronously in 0.1.1, so direct callers must add `await`. This is why the
  bump is `minor` rather than `patch`: on a 0.x package `minor` is the breaking
  bump. The adapter's own callers were already `await`-ing `getHeaders()`, so
  adapter behaviour is unchanged apart from the two fixes above. Streaming
  (`/converse-stream`) is signed over its own path, and is covered by a test.

### Patch Changes

- a505d09: Count multi-part message content, and stop re-multiplying a dollar amount, in `estimateCost()` (#40, #41)

  The fixes themselves landed in `eb34ba4` without a changeset, so they would
  have shipped with no version bump and no changelog line despite changing every
  number `estimateCost()` returns. This records them.

  **Multi-part content was priced as if it were empty (#40).** Seventeen provider
  adapters (`ai21`, `anyscale`, `aws-bedrock`, `azure-openai`, `cerebras`,
  `cloudflare`, `cohere`, `deepinfra`, `fireworks`, `inception`, `mistral`,
  `moonshot`, `openrouter`, `perplexity`, `sambanova`, `together-ai`, `xai`)
  counted input tokens with `typeof msg.content === 'string' ? msg.content : ''`.
  Any message whose `content` is an array of blocks — which is every message
  carrying an image, and any message split into multiple text blocks — collapsed
  to the empty string, so its input tokens were counted as zero. The output-token
  half of the estimate was unaffected, so the symptom was not a zero cost but a
  silently _partial_ one: the entire prompt vanished from the bill while the
  completion still showed up.

  ```ts
  const req = {
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'a'.repeat(1800) },
          { type: 'image', source: { type: 'url', url: '...' } },
        ],
      },
    ],
    parameters: { model: 'jamba-instruct', maxTokens: 1024 },
  };
  await ai21.estimateCost(req);
  // before: 0.0007168  (450 input tokens dropped)
  // after:  0.0009418  (identical to the same text sent as a plain string)
  ```

  All seventeen now route through the existing `estimateTokens()` helper in
  `packages/backend/src/shared.ts`, which already walked structured content
  blocks correctly — the same helper `openai` and `anthropic` were using. No new
  abstraction was introduced: the shared helper predates the bug, and the
  seventeen call sites were simply not using it.

  **Groq and NVIDIA multiplied dollars by a per-token rate (#41).** Both took
  `super.estimateCost()` — `OpenAIBackendAdapter`'s, which returns a **dollar
  amount** — and fed it in as a token count:

  ```ts
  const estimatedInputTokens = (await super.estimateCost(request)) || 0;
  const inputCost = (estimatedInputTokens * 1000 * 0.05) / 1_000_000;
  ```

  A dollars-per-million-tokens rate applied to a dollar figure is dimensionally
  meaningless, and the `* 1000` made it worse rather than cancelling. For a
  450-token prompt Groq reported `$0.1024` against a true `$0.0001249` — 820x
  over. Both adapters now call `estimateTokens(request)` directly, like every
  other adapter, and no longer call `super.estimateCost()` at all.

  Because the unit confusion came from a bare `number` crossing a boundary,
  `shared.ts` already carries the antidote and it is worth preferring at new call
  sites: `estimateCost(inputTokens, outputTokens, rates: CostRates)`, whose
  `CostRates` fields are named `inputPer1M` / `outputPer1M` so the rate's unit is
  visible at the call site rather than implied by a comment.

  Consumers who route on cost are affected beyond the reported number:
  `Router` accrues `estimateCost()` output per backend, so cost-optimised routing
  was choosing between wrong figures — understated for any vision or multi-block
  request, and wildly overstated for Groq.

  Tests: `tests/unit/backend-estimate-cost-multipart.test.ts` (7 cases, including
  a source-level sweep asserting no provider file has regressed to the string-only
  check) and `tests/unit/groq-nvidia-estimate-cost.test.ts` (5 cases). Reverting
  either fix fails 4 and 2 of those respectively.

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

- 700469b: Express greedy decoding to Hugging Face the way Hugging Face spells it, instead of
  sending a `temperature` it rejects (#93).

  `packages/backend/src/providers/huggingface.ts` contradicted itself inside a single
  object literal. For `temperature: 0` it computed `do_sample: false` — **correctly**,
  since that is how greedy decoding is expressed for this provider — and then sent
  `temperature: 0` alongside it, which is exactly what the provider rejects. So the IR's
  deterministic setting, and the one callers reach for most deliberately, was the one
  that hard-failed on a provider the library advertises as supported.

  **What text-generation-inference actually does**, read from its source rather than from
  its docs:
  - **`temperature` is validated unconditionally.** `router/src/validation.rs` does
    `let temperature = temperature.unwrap_or(1.0); if temperature <= 0.0 { return
Err(ValidationError::Temperature) }` — "`temperature` must be strictly positive".
    That check runs before and independently of `do_sample`, so `do_sample: false` does
    **not** excuse the zero: the request fails validation in the router and never reaches
    the model. An _omitted_ temperature defaults to `1.0` and passes.
  - **`top_p`/`top_k` are neither rejected nor ignored under `do_sample: false` — they
    override it.** TGI's server picks its decoding strategy in
    `server/text_generation_server/utils/tokens.py`:

    ```python
    has_warpers = (
        (temperature is not None and temperature != 1.0)
        or (top_k is not None and top_k != 0)
        or (top_p is not None and top_p < 1.0)
        or (typical_p is not None and typical_p < 1.0)
    )
    sampling = do_sample or has_warpers
    self.choice = Sampling(seed, device) if sampling else Greedy()
    ```

    `sampling = do_sample or has_warpers`, so any `top_k != 0` or `top_p < 1.0` silently
    _promotes_ the request back to `Sampling()` however explicitly `do_sample: false` was
    set. The batched `HeterogeneousNextTokenChooser` promotes the same way, per request
    (`do_sample = [sample or x != 0 for x, sample in zip(top_k, do_sample)]`). Sending
    them on a greedy request would therefore have defeated the greedy request.

  **The fix.** An explicit `temperature: 0` now omits `temperature`, `top_p` and `top_k`
  together and sends `do_sample: false`. TGI's own defaults for the three absent fields
  (`1.0`, `1.0`, `0`) collapse `has_warpers` to `false`, so `do_sample` is what decides,
  and the request decodes greedily as asked. Greedy decoding is one payload _shape_ for
  this provider, not three independent parameters, which is why the three fields are
  dropped as a unit.

  Only an explicit `temperature: 0` counts as greedy intent. An unset temperature already
  omitted `temperature`, and still forwards `top_p`/`top_k` exactly as before — it is not
  a request to decode greedily, so that path is deliberately untouched.

  **Why `patch`.** This follows #87 (`backend: patch`, "no request that previously worked
  changes behaviour") and #89 (`http: patch` for a code path that had never worked at
  all). The reasoning holds exactly here: every request whose payload changes is one with
  `temperature: 0`, and every such request is refused by TGI's router today with
  `ValidationError::Temperature`, so none of them can be working. Requests with a positive
  temperature, and requests with no temperature at all, are byte-identical on the wire.
  The only outcomes that change are failures becoming successes. Unlike #87 this adds no
  public API, so there is no `utils` bump to go with it.

  **Why the transform stayed in the adapter.** #87 put `normalizeRepetitionPenalty()` in
  `parameter-normalizer.ts` despite having one caller, because the neighbouring
  `normalizePenalty()` was an active trap that would silently reproduce the bug. That
  justification does not transfer. This change is not a value transform that a second
  adapter could reach for wrongly — it is a decision about which keys to omit from a
  text-generation-inference payload, and `huggingface.ts` is the only adapter in the repo
  that emits that `{ inputs, parameters }` envelope. Hoisting a one-provider protocol
  detail into shared utils would invent an abstraction with no second caller and no
  sibling to disambiguate it from, so the logic lives at its one call site with the
  provider behaviour documented beside it.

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

> Previously published as `ai.matey.backend`, last unscoped version `0.9.0`.

## 0.9.0

### Minor Changes

- de73756: Fix missing, stale, and non-lite default models across the backend provider adapters.

  **Missing/broken defaults** (adapter had no sensible fallback at all):
  - `NVIDIABackendAdapter` and `LMStudioBackendAdapter` set no `defaultModel`, so an unspecified
    request silently inherited `OpenAIBackendAdapter`'s `gpt-5.6-terra` fallback via subclassing - a
    model neither NVIDIA NIM nor a local LM Studio server serves. Now default to
    `meta/llama-3.1-8b-instruct` and `local-model` respectively.
  - `HuggingFaceBackendAdapter` had no fallback at all (sent an empty model string). Now defaults to
    the ungated `Qwen/Qwen3.5-9B` (Meta's Llama repos require accepting a gated license, which would
    break a default that's supposed to "just work").
  - `OllamaBackendAdapter`'s `fromIR` ignored `config.defaultModel` entirely and always fell back to
    the retired `llama2`. Now respects `config.defaultModel` and falls back to `llama3.2`.

  **Retired model IDs** (still accepted the old default, but the model itself is gone):
  - `AnyscaleBackendAdapter` / `ReplicateBackendAdapter`: Llama 2 (2023) → Llama 3.1/3 8B Instruct.
  - `PerplexityBackendAdapter`: `llama-3.1-sonar-small-128k-online` (retired when Perplexity renamed
    to the plain `sonar` family) → `sonar`.
  - `AWSBedrockBackendAdapter`: `anthropic.claude-3-haiku-20240307-v1:0` (2024) →
    `global.anthropic.claude-haiku-4-5-20251001-v1:0`. The bare Haiku 4.5 model ID 400s on Bedrock
    ("on-demand throughput isn't supported for this model") - it must go through the `global.`
    cross-region inference profile.

  **Mid-tier → lite-tier bumps** (default worked fine, but pointed at the balanced/flagship tier
  instead of the provider's cheaper lite tier - verified live against each platform's current docs
  on 2026-08-01, not assumed):
  - OpenAI: `gpt-5.6-terra` (balanced) → `gpt-5.6-luna` (fast, low-cost tier).
  - Anthropic: `claude-sonnet-5` → `claude-haiku-4-5-20251001` (lightweight tier; also updates the
    `estimateCost()` fallback rate from a Sonnet-tier $3.00/1M to Haiku's actual $1.00/1M).
  - Groq: `llama-3.3-70b-versatile` → `llama-3.1-8b-instant` (Groq's cheapest/fastest tier).
  - DashScope: `qwen3.7-plus` (mid) → `qwen3.7-flash` (budget tier).

  **Deliberately left unchanged** (no reliable lite alternative found):
  - xAI's `grok-4.5` - xAI's own docs describe it as "the most intelligent and fastest model," with
    no distinct cheaper tier confirmed live in the current model lineup.
  - Together AI's `deepseek-ai/DeepSeek-V4-Pro` - `DeepSeek-V4-Flash` exists on other platforms but
    Together AI's own blog still lists it as "coming soon," not yet live there.
  - Azure OpenAI's `gpt-4o` deployment-name guess - Azure deployment IDs are arbitrary names the
    resource owner chose, not a selectable provider model list, so there's no reliable lite
    equivalent to guess at.
  - Mistral, Cohere, AI21, Cerebras, Cloudflare, GitHub Models, OpenRouter, Fireworks, DeepInfra,
    Gemini, Moonshot, DeepSeek, SambaNova, Inception - already default to their smallest documented
    tier.

## 0.8.2

### Patch Changes

- 18abe46: Add `OmniRouteBackendAdapter` for [OmniRoute](https://github.com/diegosouzapw/OmniRoute), a
  self-hosted AI gateway fronting 290+ providers (90+ free) behind one OpenAI-compatible endpoint.
  Extends `OpenAIBackendAdapter` (same pattern as `LMStudioBackendAdapter`), since OmniRoute
  speaks the OpenAI wire format verbatim. Defaults to `http://localhost:20128/v1` and the special
  `auto` model (lets OmniRoute pick a healthy provider from your configured pool); no API key is
  required for local/keyless-free usage. `estimateCost()` returns `null` since the actual routed
  provider/cost isn't knowable from the request alone.

## 0.8.1

### Patch Changes

- 248ce3d: Add two new backend provider adapters:
  - `GitHubModelsBackendAdapter` - GitHub Models, an OpenAI-compatible gateway free to any GitHub
    account (rate limits scale with Copilot subscription tier), fronting models from OpenAI, Meta,
    DeepSeek, Mistral, Microsoft, and Cohere. Defaults to `openai/gpt-4o-mini` (the most generously
    rate-limited tier). `estimateCost()` returns `null` since usage is metered against Copilot rate
    limits, not billed per-token.
  - `DashScopeBackendAdapter` - Alibaba Cloud Model Studio's OpenAI-compatible mode, hosting the
    Qwen model family. Defaults to `qwen3.7-plus` and the international (Singapore)
    `dashscope-intl.aliyuncs.com` endpoint; override `baseURL` for mainland China deployments.
    `estimateCost()` returns `null` - DashScope pricing isn't consistently published across
    regions/models in English-language docs.

  Both follow the same OpenAI-compatible-passthrough pattern as `together-ai`/`fireworks`/
  `openrouter`: `structuredOutput: 'fallback'` and `tools: false` (with a warning) rather than
  claiming native tool-calling support that isn't actually mapped.

## 0.8.0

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

### Patch Changes

- Updated dependencies [5b44733]
  - aimatey-utils@0.5.0

## 0.7.2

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

## 0.7.1

### Patch Changes

- f460203: Fix two backend adapter bugs:
  - `OpenAIBackendAdapter` now sends `max_completion_tokens` instead of `max_tokens` for
    gpt-5.x and o1/o3/o4 reasoning-model families, which reject `max_tokens` outright. (#19)
  - 10 adapters (Azure OpenAI, Cerebras, Cloudflare, DeepInfra, Fireworks, Gemini, Mistral,
    OpenRouter, Together AI, xAI) previously advertised `capabilities.tools: true` while
    silently dropping any `request.tools`/`toolChoice` - they now correctly report
    `tools: false` and surface a `tool-unsupported` `IRWarning` instead of silent data loss.
    Full native tool-calling support for these adapters remains a follow-up. (#17)

## 0.7.0

### Minor Changes

- b69566f: Add `responseFormat` to the IR request for per-provider structured/schema-constrained
  output. `IRChatRequest.responseFormat` (`{ type: 'json_schema', schema, strict? }`) reuses
  the existing `JSONSchema` type. OpenAI, Anthropic, Gemini, and their OpenAI-compatible
  inheritors (Groq, DeepSeek, Inception, Moonshot, NVIDIA, LM Studio, SambaNova) map it to
  their native structured-output mechanism; all other backends emulate it via prompt
  injection and best-effort JSON extraction. `IRCapabilities.structuredOutput` and
  `response.metadata.custom.responseFormatEnforced` let callers tell which path was used.
  (#16)

### Patch Changes

- Updated dependencies [b69566f]
  - aimatey-types@0.5.0

## 0.6.0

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

## 0.5.0

### Minor Changes

- Three new backend adapters: Inception Labs (`InceptionBackendAdapter`), Moonshot AI
  (`MoonshotBackendAdapter`), and SambaNova (`SambaNovaBackendAdapter`), all OpenAI-compatible with
  subpath exports (`aimatey-backend/inception`, `/moonshot`, `/sambanova`). (#12) These adapters do
  not advertise embeddings support (`capabilities.embeddings: false`) since their embeddings
  endpoints are absent or unverified.

## 0.4.0

### Minor Changes

- d9e1489: July 2026 provider refresh. DeepSeek: V4 generation (`deepseek-v4-flash`/`deepseek-v4-pro`, 1M
  context, 384K output) with image input enabled — the adapter now advertises `multiModal` and
  defaults to `deepseek-v4-flash`; `deepseek-chat`/`deepseek-reasoner` marked deprecated (provider
  retires them 2026-07-24). Registry adds `claude-sonnet-5` (1M context), `gemini-3.5-flash`,
  `gemini-3.1-pro-preview`, `grok-4.3`, `grok-4.20` variants, and `grok-build-0.1`; capability
  inference recognizes the claude-5 and deepseek-v4 families; xAI default model updated off the
  retired `grok-beta`.

### Patch Changes

- Updated dependencies [d9e1489]
  - aimatey-utils@0.4.0

## 0.3.0

### Minor Changes

- dae4d01: Embeddings support: `bridge.embed()` / `router.embed()` with batch chunking, dimension
  normalization, and an embed middleware chain; provider implementations for OpenAI, Mistral,
  Gemini, Cohere, Ollama, Together, Fireworks, DeepInfra, NVIDIA, and LM Studio; caching and
  cost-tracking embedding middleware.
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
- Updated dependencies [2912b7d]
- Updated dependencies [78731bb]
- Updated dependencies [b7e2312]
- Updated dependencies [58ebc03]
  - aimatey-types@0.3.0
  - aimatey-utils@0.3.0

## 0.2.1

### Patch Changes

- Fix default models for Anthropic and Groq backends
  - Changed Anthropic default model from claude-3-5-sonnet-20241022 to claude-3-haiku-20240307 (more widely available)
  - Added Groq default model llama-3.3-70b-versatile (was inheriting invalid gpt-3.5-turbo)

  These changes fix backend failures when model is not explicitly specified.
