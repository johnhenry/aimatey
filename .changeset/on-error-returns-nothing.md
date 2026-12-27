---
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
"@johnhenry/aimatey-react-nextjs": minor
---

An `onError` that only logs no longer leaves the request without an answer.

- `createChatHandler()`: if `onError` returns nothing, the browser gets the same answer as without it. The type allows that now.
- The HTTP handlers: if `onError` sends nothing, the client gets the built-in answer. If it only sets a status of 400 or higher, that answer has this status and a general text.
- An `onError` that uses the response of the server, with `res.raw` or directly, has to answer itself, as before. The handler sends nothing beside it, so one that takes `res.raw` only to log still leaves the request without an answer.
- An `onError` that answers later has to return a promise that waits for that. Without one, the built-in answer now goes out first, and code that then writes to the response of the server directly fails.
- A response object of your own needs the new method `watch()` for this. Without it, all is as before.
