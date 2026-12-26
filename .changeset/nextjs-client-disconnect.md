---
'@johnhenry/aimatey-react-nextjs': minor
---

When the client disconnects, the handler of `createChatHandler` cancels the request to the provider, with and without streaming (#367). Before, the provider went on to the end of an answer that nobody read.

- `createSSEResponse` and `createStreamingResponse` close the stream that they read when the client disconnects. To also stop a provider that has not answered yet, pass `request.signal` to the bridge: `bridge.chatStream(body, { signal: request.signal })`.
- A request without streaming whose client is gone is answered with status 499, and `onError` is not called for it.
- `createChatAction` is unchanged: Next.js does not tell a server action that the client is gone.
