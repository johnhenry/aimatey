---
"@johnhenry/aimatey-core": patch
"@johnhenry/aimatey-middleware": patch
---

A stream whose deadline (`signal: AbortSignal.timeout(ms)`) passes always ends with an error for the client, also when the backend just ends or goes on. A timeout that a backend throws as it is counts as `PROVIDER_TIMEOUT` in `stream:error` and in the statistics.

The cost tracking middleware does not take `gpt-35-turbo`, Azure's name for GPT-3.5, for a new model.
