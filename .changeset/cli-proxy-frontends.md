---
"@johnhenry/aimatey-cli": minor
---

Tools work through `ai-matey proxy` (#525). Requests and answers go through the frontend adapter of the `--format` now.

- `tools`, `tool_choice`, `thinking`, `cache_control`, tool calls and their results, images and documents reach the backend. Before, the proxy left them out without a warning, or passed them on in a form that backends do not read.
- A stream has the format of the client. Before, every stream had that of OpenAI, also with `--format anthropic`, and calls of tools were missing in it.
- With `--format gemini`, the model and the wish for a stream come from the URL. With `--format ollama`, `/api/chat` is streamed unless the request has `stream: false`, as in Ollama.
- An error has the format of the client, and the status of the provider with its `Retry-After`. Before, each one was a 500. A provider that cannot be reached is a 502.
- Some requests get a 400 now, with a text that says what is wrong. Before, they went to the provider: an empty list of messages, a value of the wrong type such as `temperature: "0.5"` or `stream: "true"`, the old role `function`, tools of the type `custom`, a file by `file_id`, and content that the adapter does not know. Numbers out of the limits still go to the provider, which decides.
- An empty system message is left out.
- An unknown `--format` is an error at the start, not for each request.
