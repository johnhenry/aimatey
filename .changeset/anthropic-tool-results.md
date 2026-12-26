---
"@johnhenry/aimatey-backend": patch
---

The second turn of a tool loop works with `AnthropicBackendAdapter` for clients of every format (#489). Results that came as messages with the role `tool`, as those of the OpenAI, Gemini and Ollama frontends and of `createChat()` do, were sent with that role, which the Messages API does not have.

- They are in a `user` message now, and the results of parallel calls are in one, as Anthropic requires.
- In a message with results and text, the results come first.
- A result with `isError` has `is_error: true`.
