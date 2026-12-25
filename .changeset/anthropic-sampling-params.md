---
'@johnhenry/aimatey-backend': patch
---

The Anthropic adapter no longer sends `temperature`, `top_p` or `top_k` to Claude Opus 5.x, Fable 5.x and Haiku 5.5, which answer HTTP 400 when they are set. It leaves them out and adds a warning to the response, as it already did for Opus 4.7, Opus 4.8 and Sonnet 5 (#344). `executeStream` now has that warning too, in the metadata of its `start` chunk; before, a stream dropped the parameters without saying so. Claude Mythos Preview, which has the same limit, is covered as well.
