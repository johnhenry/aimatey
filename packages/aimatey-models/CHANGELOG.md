# @johnhenry/aimatey-models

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
