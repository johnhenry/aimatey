---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-models': patch
---

`estimateCost()` of the backend adapters takes prices from the model registry and the model catalog (`@johnhenry/aimatey-models`, a new dependency without dependencies of its own). The adapters had price tables of their own, most of them for old models and some wrong, such as `gpt-5.6-terra` on Azure.

- More models have an estimate, and `overrideModelPricing()` works for all of these adapters.
- The result is `null` when no price is known. Groq, Mistral, NVIDIA, Hugging Face and Cloudflare returned a rough number, or 0, for any model or some models before.
- Mistral's estimate now has the output too.
- With the `cost-optimized` strategy, the router counts a request without an estimate as free, as before. That is now the case for these providers when the price is not known. `overrideModelPricing()` sets one, except for NVIDIA and Hugging Face.
