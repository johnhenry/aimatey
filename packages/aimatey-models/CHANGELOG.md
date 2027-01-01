# @johnhenry/aimatey-models

## 0.8.1

### Patch Changes

- 694c2d3: Models that their providers shut down are now `retired` in the catalog, each with the replacement its provider names (#265):
  - OpenAI: `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5-pro`, `o3`, `o3-pro` and `o3-mini`.
  - Google: `gemini-4-argon`, `gemini-2.5-pro` and `gemini-2.5-flash`. Google sends their requests to the replacement, so they now have its price.
  - xAI: `grok-build-0.1`, without a replacement.

  The prices of OpenAI, Gemini, xAI, DeepSeek and Mistral were read again on 2027-01-01. None of the current models changed. OpenAI's models with a higher price above 272K input tokens now say so in `pricingNote`.

## 0.8.0

### Minor Changes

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

### Patch Changes

- b2a8b87: The prices of Gemini 3.8, 3.7 and 3.6 Flash that Google announced for 2027-01-01 are now the only ones in the data: 1.50 / 7.50 USD per 1M tokens, 0.15 for cached input. Since `@johnhenry/aimatey-models` 0.5.0 and `@johnhenry/aimatey-utils` 0.9.0, the packages switch to them on that day by themselves (#265); older versions keep the old price. The difference is `catalog.json`: its `pricing` has the new price, without a `priceChange`.

## 0.7.0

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

## 0.6.0

### Minor Changes

- a7a96c5: `AnyscaleBackendAdapter` is deprecated, and the catalog has no tool limit for OpenRouter any more (#203).
  - Anyscale removed its shared API on 2024-08-01, so requests to the default URL fail. The adapter prints a warning on the first request and will be removed in the next major version. For a model that you deployed at Anyscale, use `OpenAIBackendAdapter` with its `baseURL`.
  - `limitsFor('openrouter')` had a `maxTools` of 128 without a source. The tool calling guide of OpenRouter names no maximum. If you relied on it, set your own limit.

- d62956d: A new version of a known model no longer takes the price of the old one (#400).
  - `getModelEntry()` takes an unknown id for a known model only when it is a snapshot of it: the known id with a date, `-latest` or `-preview` after it. Before, every longer id matched, so a new `claude-opus-5-9` would have had the price of `claude-opus-5`. Now it has no entry, price, context window or capabilities until you add it with `registerModels()`. The same goes for ids such as `gemini-2.0-flash-001`.
  - `createCostTrackingMiddleware()` still uses its rate for the provider when a model has no price.
  - The catalog has GPT-6.3 Astra, GPT-6.2 Astra and Sol, GPT-6.1 Terra, Gemini Helium, Gemini 4 Neon and Hydrogen, Mistral 5 Flash and Nano, Kimi K3.1 Pro (also high speed) and Kimi K3.2 Flash.
  - `recommendedModel()` follows the pages of the providers. OpenAI: `default` is `gpt-6.2-sol`, `best` is `gpt-6.3-astra`. Gemini: `default` is `gemini-helium`. Moonshot: `default` and `best` are `kimi-k3.1-pro`, `fast` is `kimi-k3.2-flash`. The models they replace are `legacy`, and Kimi K2.6 and K2.7 Code are `deprecated`. The default models of the backends do not change.

## 0.5.1

### Patch Changes

- b2e2621: Tools work with `AWSBedrockBackendAdapter` (#491). `tools` and `toolChoice` are sent as `toolConfig`, calls and results as `toolUse` and `toolResult`, and the calls of the model come back as `tool_use`, streamed too, with the finish reason `tool_calls`. `capabilities.tools` is `true`. Before, the tools were dropped without a warning, the calls of the model too, and the calls and results of a conversation went out as the JSON of our own format.

  A request without tools, or with `toolChoice: 'none'`, has no `toolConfig`. The calls and results in its messages are then written as text. Some models of Bedrock have no tools, or only without streaming, and most of the Claude models refuse the choices `required` and a named tool: AWS answers with an error then.

  The catalog says that the Claude models of `aws-bedrock` have tools.

- 7cbad5b: Tools work with `AzureOpenAIBackendAdapter` and `CloudflareBackendAdapter` (#490). `tools` and `toolChoice` are sent, the calls of the model come back as `tool_use`, streamed too, and `capabilities.tools` is `true`. Before, the tools were dropped with a warning, and the calls and results of a conversation went out as the JSON of our own format in a text, with the role `tool` and no `tool_call_id`.

  The backends whose provider has no tools (Perplexity, Replicate, and the retired Anyscale and GitHub Models) write the calls and results as text that a model can read, for example `[Called time: {"zone":"UTC"}]` and `[Result of time: noon]`. They have a warning of the category `tool-unsupported` for that and for dropped `tools`, also at the start of a stream.

  The catalog no longer has `unsupportedTools` for `azure-openai` and `cloudflare`.

## 0.5.0

### Minor Changes

- a47740e: Gemini 3.6, 3.7 and 3.8 Flash cost 1.50 / 7.50 per 1M input / output tokens, cached input 0.15, from 2027-01-01 (0.75 / 3.75 / 0.075 before). The registry and the catalog return the price of the current day (UTC), so this needs no further release.
  - New field `priceChange` of a catalog model: the announced price and its first day. `getModel()` and the other functions already return the right `pricing`. If you read `catalog.json` yourself, compare the date.

### Patch Changes

- 5beef75: The note of AI21 in the catalog says which page has the output limit.
- f75eaba: `estimateCost()` of the backend adapters takes prices from the model registry and the model catalog (`@johnhenry/aimatey-models`, a new dependency without dependencies of its own). The adapters had price tables of their own, most of them for old models and some wrong, such as `gpt-5.6-terra` on Azure.
  - More models have an estimate, and `overrideModelPricing()` works for all of these adapters.
  - The result is `null` when no price is known. Groq, Mistral, NVIDIA, Hugging Face and Cloudflare returned a rough number, or 0, for any model or some models before.
  - Mistral's estimate now has the output too.
  - With the `cost-optimized` strategy, the router puts a backend without an estimate after those with one (see the changes of the router). `overrideModelPricing()` sets a price, except for NVIDIA and Hugging Face.
  - A request without a model is estimated with the default model that the adapter sends. Before, it had no estimate with most of these adapters.
  - The import of a single adapter, such as `@johnhenry/aimatey-backend/mistral`, grows by up to 15 KB gzipped, because it now has the registry and the catalog; the whole package grows by about 11 KB.
  - The catalog has `json: false` for Llama 3.1 on Bedrock and for `meta-llama/llama-3.1-70b-instruct` on OpenRouter, which do not have structured outputs.

- 990ada6: Limits that the providers document: xAI takes up to 1,000 tools in a request (the catalog said 128), and the maximum output of `gpt-oss-120b` on Cerebras, `jamba-mini`, `mercury-3` and Groq's `llama-3.1-8b-instant`, and the context window of `qwen3.7-flash`, are now in the catalog.
- 62710fd: Model prices, read from the pricing pages of OpenAI, Anthropic, Google, Mistral, DeepSeek, xAI and Moonshot on 2026-12-25:
  - New in the registry: the current Claude, GPT-6, Gemini 4, Grok, Mistral, DeepSeek and Kimi models. Some of them took the price of an older model with a similar id, such as `claude-opus-5-6` (5 / 25 instead of 4 / 20) and `grok-4.7` (3 / 15 instead of 2 / 6).
  - `gpt-5.6-sol` is 5 / 30 on OpenAI's page (4 / 20 before).
  - `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are billed at the price of `deepseek-flash`, 0.30 / 1.20.
  - Cache rates for `gemini-3.5-flash-lite`, `gemini-3.1-pro-preview` and `gemini-2.5-flash-lite`.
  - `mistral-large-latest` is Mistral Large 4.
  - A model of another size or purpose without an entry, such as a `-pro`, `-tts` or `-image` model, has no price. Before, it took the price of the model without that suffix.
  - The catalog has prices for the Kimi models and `gpt-5.3-codex`.

- 7ae0f80: `estimateCost()` of the OpenAI, Anthropic and DeepSeek adapters has the output too, as the other adapters do (#413). Before, it counted only the input, so the `cost-optimized` router took Claude Opus 5.6 for cheaper than Gemini 3.8 Flash.
  - The result is higher than before. A limit or a report that is built on it changes.
  - The result is `null` for a model without a known price. Before, it was a rate of 1.25 (OpenAI, DeepSeek) or 1.00 (Anthropic) per 1M tokens for any name. This is also the case for a server of your own behind the OpenAI adapter; `overrideModelPricing()` sets its price.
  - An adapter of your own that extends `OpenAIBackendAdapter` for another provider: give it an `estimateCost()`, or set the prices of its models with `overrideModelPricing()`.
  - Catalog: new field `pricingUnlistedOn` for models whose price the provider no longer lists: `grok-build-0.1` and `mistral-medium-3-5`. Their prices are the last known.

## 0.4.0

### Minor Changes

- 2e79fb2: **Changed recommendation:** `recommendedModel('anthropic', 'default')` now returns `claude-sonnet-5-6` (was `claude-sonnet-5-5`) and `recommendedModel('anthropic', 'best')` returns `claude-opus-5-6` (was `claude-opus-5-5`), at the same list prices. `fast` stays `claude-haiku-5-5`. Claude Sonnet 5.5, Claude Opus 5.5 and Claude Fable 5.1 are now `legacy`, as on Anthropic's model pages on 2026-12-23, with Sonnet 5.6, Opus 5.6 and Fable 5.2 as `successor`; `successorOf()` follows the longer chain and `mergeLiveModels()` sorts them after the current models. They are still served and `isDeprecated()` is still false for them. To keep the previous models, use their ids directly, for example `getModel('anthropic', 'claude-sonnet-5-5')`.

  Check two things before you take the new recommendation: Anthropic has a data retention requirement for Claude Opus 5.6 (organizations that cannot meet it should stay on `claude-opus-5-5`), and adaptive thinking is always on for Claude Sonnet 5.6, while on Sonnet 5.5 up-front thinking can be turned off.

### Patch Changes

- 4e0a58c: Anthropic: add Claude Fable 5.2 (8 / 40 / cache 0.20 USD per 1M tokens), Claude Opus 5.6 (4 / 20 / 0.20) and Claude Sonnet 5.6 (2 / 10 / 0.10), each with a 1M context window and 128K output, read from Anthropic's pricing and models pages on 2026-12-23. The recommended Anthropic models and the status of the 5.5 / 5.1 models are not changed.
- 03d3f62: The catalog notes for Perplexity, Anyscale, Replicate and Cloudflare Workers AI are now checked against each provider (`verifiedOn` and `sources` are set). Perplexity ended support for Sonar Chat Completions on 2026-09-27 but still serves synchronous and streaming requests; Anyscale's shared API was removed on 2024-08-01. No models or limits change (#203).
- e9a899a: The generated catalog lists `pricingAsOf` in a consistent place for eleven models. No value changes. In the repository, `npm run generate` now replays the inputs of the last live refresh, so an offline run no longer drops live-derived data (#235).
- 132f9e0: GitHub Models: the catalog note now says that GitHub retired the service on 2026-07-30 (with the documentation page as source and `verifiedOn` 2026-12-23) instead of saying its models come from the live list. No models or limits are added, because there is no longer a service to curate.
- 214a990: Prices and model status read again on 2026-12-24 (#265).
  - Groq: `openai/gpt-oss-120b` is now 0.33 / 0.71 USD per 1M tokens (was 0.15 / 0.60) and `openai/gpt-oss-20b` 0.17 / 0.36 (was 0.075 / 0.30).
  - AWS Bedrock: prices now come from AWS's own price list (global inference profiles, standard tier), and Claude Fable 5.2, Opus 5.6 and Sonnet 5.6 are added.
  - OpenRouter: Claude Fable 5.2, Opus 5.6 and Sonnet 5.6 are added, and the 5.5 models have their cached-input price.
  - Mistral: Mistral Large 4 has its price (0.70 / 2.10 / cache 0.07), and its id is corrected from `mistral-large-4` to `mistral-large-4-0`, the id on Mistral's model page.
  - Anthropic: Claude Opus 4.5 is deprecated (retires 2027-01-22) and Claude Sonnet 4.5 is retired (2026-11-30).
  - AI21, Cerebras, DashScope, DeepInfra, Inception, SambaNova and xAI: prices unchanged, dates updated. `grok-build-0.1` is no longer on xAI's page, so its price keeps its old date.

  No recommended model changes.

## 0.3.2

### Patch Changes

- b9ecb2c: Gemini 4 Argon: standard-tier price is now input 4 / output 20 / cache 0.20 USD per 1M tokens (doubled on 2026-12-01, re-verified 2026-12-06). The expired `pricingEffectiveUntil` note is removed.
- 049885e: Gemini: add Gemini 4 Carbon (4 / 20 / 0.20 per 1M tokens) and make it the recommended `best` model. Gemini 4 Argon is now `deprecated` with `retiresOn` 2026-12-15 and `successor` gemini-4-carbon: Google routes its API requests to Carbon from that date. Gemini 2.5 Pro's successor is now Carbon. Gemini 3.5 Flash-Lite gains its cached-input price (0.03). Prices re-verified on 2026-12-06 for the current Gemini, Anthropic, OpenAI and DeepSeek models (`pricingAsOf`).

## 0.3.1

### Patch Changes

- dc6538f: Refresh model catalog (2026-11-02).

## 0.3.0

### Minor Changes

- 9c9687e: Add recommended tool-calling models, verified against each provider's own docs, for AI21 (`jamba-mini`), Cerebras (`gpt-oss-120b`), DashScope (`qwen3.7-flash`), DeepInfra (`deepseek-ai/DeepSeek-V4-Flash-0731`), Fireworks (`accounts/fireworks/models/kimi-k2-instruct-0905`), Inception (`mercury-3`), NVIDIA NIM (`meta/llama-3.1-8b-instruct`), SambaNova (`gpt-oss-120b`) and Together AI (`deepseek-ai/DeepSeek-V4-Pro`), with context windows and pricing where published.

## 0.2.0

### Minor Changes

- 4e95e38: Add recommended models for Cohere (`command-a-plus-05-2026`, fast: `command-r7b-12-2024`) and Hugging Face (`Qwen/Qwen3.5-9B`), both tool-calling capable, so consumers no longer show an empty default.

## 0.1.0

### Minor Changes

- a05563d: New data-only package `@johnhenry/aimatey-models`: per provider and model status (current, legacy, deprecated, retired with dates and a successor), recommended defaults, capabilities, context and output limits, and pricing with `pricingAsOf`. Includes `mergeLiveModels`, `successorOf`, `isDeprecated`, `recommendedModel` and `limitsFor`, a generator script, staleness and missing-default checks, and a weekly GitHub Action that opens a refresh PR. Anthropic is on the Claude 5 family (Sonnet 5.5 default); OpenAI on GPT-6; Gemini on 4 Argon / 3.8 Flash.
