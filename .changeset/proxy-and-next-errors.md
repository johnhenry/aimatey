---
"@johnhenry/aimatey-cli": patch
"@johnhenry/aimatey-frontend": patch
"@johnhenry/aimatey-react-nextjs": patch
---

Four errors that clients got in the wrong way:

- Stop sequences that are neither a string nor a list of strings, such as `stop: 5`, are an error of the request in the OpenAI, Anthropic, Gemini and Ollama formats. The CLI proxy answers with 400, no longer with 500.
- In the Gemini format, an error has the status of the provider in `code`. A 404 had `"code": 500` in the body.
- `createChatHandler()` keeps the text of an error that `transformChunk` throws on the server. The browser gets a general text, also in a stream, and the error is logged or goes to `onError`.
- `createChatHandler()` answers a request without messages with 400, also when `transformRequest` or `toRequest` leaves none. A stream had status 200 and then broke.
