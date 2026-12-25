---
'@johnhenry/aimatey-backend': patch
---

Streams of ten more adapters report token usage on the `done` chunk: AI21, Azure OpenAI, Cerebras, Cloudflare, DashScope, DeepInfra, Mistral, Perplexity, Together AI and xAI (#341). The Azure OpenAI, Cloudflare, DashScope and xAI adapters now ask for it with `stream_options: { include_usage: true }`; Azure OpenAI only with `apiVersion` 2024-09-01-preview or later, because older versions do not have the parameter, and the adapter's default version is older. The `done` chunk is emitted when the provider ends the stream instead of at its finish reason.
