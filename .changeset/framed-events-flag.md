---
'@johnhenry/aimatey-frontend': patch
'@johnhenry/aimatey-types': patch
'@johnhenry/aimatey-react-nextjs': patch
'@johnhenry/aimatey-http-core': patch
---

`createChatHandler()` for Next.js sends the stream of `MistralFrontendAdapter` as valid SSE. It wrapped each event again as a JSON string and added a second `data: [DONE]`, so `useChat` showed nothing. It now follows `yieldsFramedEvents`, as the HTTP handlers do.

`yieldsFramedEvents` of `MistralFrontendAdapter` has the type `boolean`, not `true`. A subclass whose `fromIRStream()` yields raw text has to set it to `false`. Otherwise its text is sent as events, now in the Next.js handler too, and a model could write events of its own. The docs say what the flag promises.
