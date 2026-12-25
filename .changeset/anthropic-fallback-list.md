---
'@johnhenry/aimatey-backend': patch
---

`DEFAULT_ANTHROPIC_MODELS`, the list `listModels()` falls back to when Anthropic's models API cannot be reached, now has Claude Fable 5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5 and the 5.5 / 5.1 models, with the limits on Anthropic's models page (Opus 5 and Opus 4.8 are 1M context and 128K output, not 200K and 64K). The id `claude-opus-4.5-20251124` was not an Anthropic model id and is now `claude-opus-4-5-20251101`; Claude Sonnet 4.5 is removed because it was retired on 2026-11-30. The adapter's default model does not change (#340).
