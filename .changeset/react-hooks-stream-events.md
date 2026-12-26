---
'@johnhenry/aimatey-react-core': patch
'@johnhenry/aimatey-react-stream': patch
'@johnhenry/aimatey-utils': patch
---

`useChat`, `useCompletion` and `useObject` no longer lose text of a streamed answer (#456).

- **Events that the network cuts.** An event that arrived in two pieces was dropped, without an error. Now each event is read whole, wherever the body is cut.
- **Errors.** An event that says that the answer failed was skipped, and so was the start of an event at the end of a broken body, so a part of an answer looked like all of it. What your app sees differently: `onError` is called and `error` is set where `onFinish` got a short answer before. The text up to there stays, unless `useChat` has `keepLastMessageOnError: false`. An event of your own server that has both text and a non-empty `error` now counts as an error.
- **All frontends.** The hooks understood only the events of the OpenAI and Mistral frontends. With the Anthropic, Gemini, Ollama, Chrome AI and Generic frontends the answer stayed empty. Now they read these too, also as one JSON object per line, which our HTTP handlers send for `/api/chat`. In a stream of your own server (`{ content }`, `{ text }`, ...) they are not read.
- A message with another `role` than `assistant`, such as the question sent back, is not shown.
- Events after `data: [DONE]` are not read any more.

`parseSSEStream()` of `aimatey-react-stream` accepts the line break `\r\n`. The events of the Gemini frontend, which have it, came out as one event at the end. A `\r` alone is not a line break, for the hooks neither.
