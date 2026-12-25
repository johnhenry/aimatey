---
'@johnhenry/aimatey-backend': patch
---

`FireworksAIBackendAdapter.executeStream` now reports token usage. Fireworks sends it in a last chunk after `finish_reason`; the adapter had already emitted its `done` chunk by then and dropped it. The `done` chunk is now emitted when the stream ends.
