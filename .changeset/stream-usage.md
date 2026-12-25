---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-types': minor
---

Streams of eleven more adapters report token usage on the `done` chunk: AI21, Anyscale, Azure OpenAI, Cerebras, Cloudflare, DashScope, DeepInfra, Mistral, Perplexity, Together AI and xAI (#341). Four of them now send a new request parameter, `stream_options: { include_usage: true }`: Azure OpenAI, Cloudflare, DashScope and xAI. Azure OpenAI sends it only with `apiVersion` 2024-09-01-preview or later, because older versions do not have the parameter, and the adapter's default version is older. The `done` chunk of these adapters now comes when the provider ends the stream, not at its finish reason.

A stream that breaks after the finish reason (connection reset, malformed line, provider error) now ends in `done`, for every adapter that reads an OpenAI-style stream and for Cohere, because the answer is complete and a retry would pay for it again. The new optional field `interrupted` of the `done` chunk says what happened. It still ends in `error` when more of the answer had followed the finish reason, when another choice was not finished, when chunks of a second response follow in the same stream (Bun 1.2 repeats a request by itself when a reused connection is reset), or when the arguments of a tool call are not valid JSON. A provider that sends the finish reason but never ends the stream is waited for two seconds at most, and `[DONE]` ends the stream without waiting for the connection to close. The finish reason `error` no longer counts as a normal end.
