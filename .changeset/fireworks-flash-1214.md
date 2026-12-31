---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
"@johnhenry/aimatey-cli": patch
---

**Changed default model of `FireworksAIBackendAdapter`**: a request without a model now goes to `accounts/fireworks/models/deepseek-v4p1-flash-1214`, a newer release of DeepSeek V4.1 Flash at 0.15 / 0.60 USD per 1M tokens. That is half the price of `deepseek-v4p1-flash`, the default until now. `recommendedModel('fireworks')` and `ai-matey create-backend` offer the new model too. To keep the old one, set `defaultModel: 'accounts/fireworks/models/deepseek-v4p1-flash'`; it is still served and stays in the catalog as `legacy`.
