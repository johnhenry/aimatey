---
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
"@johnhenry/aimatey-react-nextjs": minor
---

An `onError` that only logs no longer leaves the request without an answer.

- `createChatHandler()`: if `onError` returns nothing, the browser gets the same answer as without it. The type allows that now.
- The HTTP handlers: if `onError` sends nothing, the client gets the built-in answer. An `onError` that answers later has to return a promise that waits for that; until now, some servers waited for it without one. A response object of your own needs the new field `answered` for this.
- Koa: an answer that `onError` sent before it threw an error is kept.
