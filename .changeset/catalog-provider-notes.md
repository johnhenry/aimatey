---
'@johnhenry/aimatey-models': patch
---

The catalog notes for Perplexity, Anyscale, Replicate and Cloudflare Workers AI are now checked against each provider (`verifiedOn` and `sources` are set). Perplexity ended support for Sonar Chat Completions on 2026-09-27 but still serves synchronous and streaming requests; Anyscale's shared API was removed on 2024-08-01. No models or limits change (#203).
