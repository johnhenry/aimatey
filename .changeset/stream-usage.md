---
'@johnhenry/aimatey-backend': patch
---

Streams of ten more adapters report token usage on the `done` chunk: AI21, Azure OpenAI, Cerebras, Cloudflare, DashScope, DeepInfra, Mistral, Perplexity, Together AI and xAI (#341). The Azure OpenAI, Cloudflare, DashScope and xAI adapters now ask for it with `stream_options: { include_usage: true }`; Azure OpenAI only with `apiVersion` 2024-09-01-preview or later, because older versions do not have the parameter, and the adapter's default version is older. The `done` chunk is emitted when the provider ends the stream instead of at its finish reason.

A stream that breaks after the finish reason (connection reset, malformed line, provider error) now ends in `done` with the complete answer, not in `error`, for every adapter that reads an OpenAI-style stream and for Cohere. A provider that sends the finish reason but never ends the stream is waited for two seconds at most.
