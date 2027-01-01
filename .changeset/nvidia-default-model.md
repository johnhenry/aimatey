---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
"@johnhenry/aimatey-cli": patch
---

**Changed default model of `NVIDIABackendAdapter`** (#642): a request without a model now goes to `nvidia/nemotron-3.5-lightning-30b-a3b`. Before, it was `meta/llama-3.1-8b-instruct`, which NVIDIA stopped supporting on 2026-08-25 and no longer lists. `recommendedModel('nvidia')` and `ai-matey create-backend` offer the new model too.

- The new model can think before it answers. A low `maxTokens` can then end the answer before its text starts.
- To choose another model, set `defaultModel`, for example `new NVIDIABackendAdapter({ apiKey, defaultModel: 'qwen/qwen4-35b-a3b' })`.
- **If you run your own NIM** with `baseURL` and relied on the old default, set `defaultModel: 'meta/llama-3.1-8b-instruct'`.
- The files that `create-backend` wrote earlier do not change: look at their `defaultModel`.
