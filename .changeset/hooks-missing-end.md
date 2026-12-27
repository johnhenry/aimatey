---
"@johnhenry/aimatey-react-core": minor
---

`useChat`, `useCompletion` and `useObject` report an answer that stopped between two events. If a stream has shown a format that always has an end (OpenAI, Mistral, Anthropic, Ollama or our generic one) and this end is missing, `onError` is called and `error` is set, not `onFinish`: "The answer was cut off". Until now, such an answer counted as complete. The text up to there stays, as for other errors.

A server that writes `{ content }`, `{ text }` or `choices` by hand need not send an end, as before.
