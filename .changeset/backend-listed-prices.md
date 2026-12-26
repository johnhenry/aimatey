---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-models': patch
---

`estimateCost()` of the backend adapters takes prices from the model registry and the model catalog (`@johnhenry/aimatey-models`, a new dependency without dependencies of its own). The adapters had price tables of their own, most of them for old models and some wrong, such as `gpt-5.6-terra` on Azure.

- More models have an estimate, and `overrideModelPricing()` works for all of these adapters.
- The result is `null` when no price is known. Groq, Mistral, NVIDIA, Hugging Face and Cloudflare returned a rough number, or 0, for any model or some models before.
- Mistral's estimate now has the output too.
- With the `cost-optimized` strategy, the router counts a request without an estimate as free, as before. That is now the case for these providers when the price is not known. `overrideModelPricing()` sets one, except for NVIDIA and Hugging Face.
- A request without a model is estimated with the default model that the adapter sends. Before, it had no estimate with most of these adapters.
- The import of a single adapter, such as `@johnhenry/aimatey-backend/mistral`, grows by up to 15 KB gzipped, because it now has the registry and the catalog; the whole package grows by about 11 KB.
- The catalog has `json: false` for Llama 3.1 on Bedrock and for `meta-llama/llama-3.1-70b-instruct` on OpenRouter, which do not have structured outputs.
