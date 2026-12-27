---
"@johnhenry/aimatey-cli": minor
---

Tools work through `ai-matey proxy` (#525). Requests and answers go through the frontend adapter of the `--format` now.

- `tools`, `tool_choice`, `thinking`, `cache_control`, tool calls and their results, images and documents reach the backend. Before, the proxy left them out without a warning, or passed them on in a form that backends do not read.
- A stream has the format of the client. Before, every stream had that of OpenAI, also with `--format anthropic`, and calls of tools were missing in it.
- With `--format gemini`, the model and the wish for a stream come from the URL. With `--format ollama`, `/api/chat` is streamed unless the request has `stream: false`, as in Ollama.
- An error has the format of the client, and the status of the provider with its `Retry-After`. Before, each one was a 500. A request that is not valid gets a 400; that includes one with an empty list of messages, or with a message whose text is empty.
- An unknown `--format` is an error at the start, not for each request.
