---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-frontend': patch
'@johnhenry/aimatey-utils': minor
---

**Behaviour change:** a tool call whose arguments are not a JSON object is no longer delivered with the input `{}`, so a tool never runs with input that the model did not send (#361).

- A stream with such a call ends in an `error` chunk with code `STREAM_INTERRUPTED` and `retryable: true`, also when the provider ends the stream normally. Before, it ended in `done`. `execute()` throws a retryable `ProviderError`.
- If the token limit or a content filter cut the answer, it stays `done` (or a response) with its finish reason, and the call that was cut is left out of the message.
- A tool without arguments is not affected: no arguments, blank text, `null` and `{}` are still the input `{}`.
- Arguments that are an object instead of text are accepted, for every adapter: Mistral documents both, and some servers send `{}` for a tool without arguments. Ollama also takes text.
- Several tool calls in a stream without an `index` are now all delivered by the OpenAI adapter and those built on it. Before, all but one were lost.
- `accumulatorToMessage` and the Ollama and Gemini frontends leave such a call out.
- New in `aimatey-utils`: `parseToolArguments`; in `aimatey-backend`: `toolArgumentsText`. `safeParseJSON` in `aimatey-backend` is unchanged.

The `tool_use` chunks still have the raw text of the arguments, for callers that repair it.
