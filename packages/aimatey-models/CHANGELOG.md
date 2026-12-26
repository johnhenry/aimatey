# @johnhenry/aimatey-models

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
