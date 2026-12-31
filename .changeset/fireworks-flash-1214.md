---
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-models": minor
"@johnhenry/aimatey-cli": patch
---

**Changed default model of `FireworksAIBackendAdapter`**: a request without a model now goes to `accounts/fireworks/models/deepseek-v4p1-flash-1214`, a newer release of DeepSeek V4.1 Flash. `recommendedModel('fireworks')` and `ai-matey create-backend` offer it too. Compared with `deepseek-v4p1-flash`, the default until now:

- **Price**: half, 0.15 / 0.60 USD per 1M tokens, and 0.003 instead of 0.006 for cached input.
- **The same**: tools, images as input, a context of 1,048,576 tokens, and serverless.
- **Different**: the answers, because it is another release. DeepSeek says that it calls several tools in one turn to save round trips, so your code must be able to handle more than one tool call in an answer.

To keep the old model, set `defaultModel: 'accounts/fireworks/models/deepseek-v4p1-flash'`. It is still served, and stays in the catalog as `legacy`.
