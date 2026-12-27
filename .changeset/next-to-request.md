---
"@johnhenry/aimatey-react-nextjs": minor
---

`createChatHandler()` for Next.js works with every chat frontend (#530).

- New option `toRequest(body, request)`: it makes the whole request, in the format of the frontend, and can be async. The Gemini, Generic, Ollama generate and Chrome AI frontends need it, as every request failed with them. Without it, the handler now throws an error that names the option: when it is created, or for a bridge from a function at the first request, which then gets a 500 without details. It is also the way to send fields such as `tools`. Pick the fields of the browser one by one: `...body` would pass all of them. It does not work together with `transformRequest`.
- `maxTokens` works now, also in `createChatAction()`. It had no effect with any frontend. **From this version on, the value that the browser sends counts.** To limit it, set `maxTokens` in `transformRequest`.
- `temperature` works with the Ollama frontend too.
