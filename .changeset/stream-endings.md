---
'@johnhenry/aimatey-backend': patch
---

Streams that end early or in an unusual way.

- **OpenAI-style adapters, several choices:** whether a tool call was cut by the token limit or a content filter is now decided by the finish reason of its own choice, not by the last one in the stream. Before, half a tool call with `tool_calls` could end in `done` because another choice ended with `length`.
- **OpenAI-style adapters and Cohere:** an answer that the token limit or a content filter cut in the middle of a tool call stays `done` when the connection breaks after the finish reason, with `interrupted`, as for every other complete answer. Before, it was a retryable error.
- **Anthropic, Gemini and Ollama:** a body that ends before the last event of the answer now ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`. Before, there was no last chunk. A last line without a newline is now read.
- **Anthropic:** nothing follows an `error` event any more. Before, a `done` or a second `error` could.
- **Gemini and Ollama:** an error that the provider sends in the stream, and a prompt that Gemini blocked, end in an `error` chunk with code `PROVIDER_ERROR` and the provider's message.
