---
'@johnhenry/aimatey-react-nextjs': minor
'@johnhenry/aimatey-types': minor
'@johnhenry/aimatey-core': minor
'@johnhenry/aimatey-utils': minor
---

`transformChunk` of `createChatHandler()` for Next.js gets the text of the answer with every frontend, before the frontend converts it (#457).

- **OpenAI, Anthropic, Gemini, Ollama and Generic frontends:** it was never called, without an error. If your route sets it, for example to filter the answer, it starts to work now.
- **Mistral frontend:** it got the whole event (`data: {...}` and a blank line) and had to return one. Now it gets only the text. A function that takes the event apart has to be changed: `(event) => event.replace(...)` on the text still works, one that parses the JSON does not.
- **Chrome AI frontend, and your own frontend that yields the text as a string or in `content`:** it still gets the text. If your frontend adds something to the text, the function no longer sees that part.

For every other use there is `bridge.chatStream(request, { transformText })`, which this uses, and `transformStreamText()` in `aimatey-utils`.
