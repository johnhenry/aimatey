---
"@johnhenry/aimatey-cli": patch
"@johnhenry/aimatey-frontend": patch
"@johnhenry/aimatey-react-nextjs": patch
---

Three errors that clients got in the wrong way:

- Stop sequences that are neither a string nor a list of strings, such as `stop: 5`, are an error of the request in the OpenAI, Anthropic, Gemini and Ollama formats. The CLI proxy answers with 400, no longer with 500.
- In the Gemini format, an error has the status of the provider in `code`. A 404 had `"code": 500` in the body.
- `createChatHandler()` keeps the text of an error that `transformChunk` throws on the server. The browser gets a general text, also in a stream, and the error is logged or goes to `onError`.
