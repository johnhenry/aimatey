---
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-react-nextjs": minor
---

A provider that takes too long is now answered with 504 by all handlers, as long as the status can still be set (#619).

- `CoreHTTPHandler` and the handlers of `@johnhenry/aimatey-http` answer an error with the code `PROVIDER_TIMEOUT` with 504, also for a stream that has sent nothing yet. Before, it was 504, 503 or 500, depending on where the time ran out.
- `createChatHandler()` answers such an error with 504 for a request with `stream: false`. Before, it was 500.
- A stream of `createChatHandler()` or `handleStreamingRequest()` has status 200 from the start, so the error comes in the stream, as before.
