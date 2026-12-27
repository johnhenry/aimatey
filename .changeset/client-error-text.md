---
"@johnhenry/aimatey-errors": minor
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-http": minor
"@johnhenry/aimatey-react-nextjs": minor
"@johnhenry/aimatey-cli": minor
"@johnhenry/aimatey-backend": patch
---

Error texts for clients no longer name accounts, users or internal servers of the operator, and errors in a stream reach the log.

**What clients could see before.** The text of a provider's error went to the client as it was. It can have the number of an AWS account, the name of an IAM user or role, ids of organizations and projects, addresses in a private network, and the last characters of a key. Whole keys were taken out already. This was so in:

- `ai-matey proxy`, `createChatHandler()` of `aimatey-react-nextjs` and the WebSocket handler, for every error.
- The HTTP handlers (Node, Express, Fastify, Hono, Koa, Deno), for the statuses 400, 401 and 429 and an unknown model. For 403 and 5xx the client got only the text of the status.
- All of them, and `handleStreamingRequest()` of `aimatey-http-core`, for an error in a stream that had begun.

For answers with an error status it was so since `aimatey-backend` 0.7.0, for errors in a stream in all versions. If people that you do not know use your server, the readmes of `aimatey-react-nextjs` and `aimatey-http` say how to show only a fixed sentence.

**Now**

- These ids, addresses and rests of keys are masked. Model names, parameters, limits and request ids stay. `maskIdentifiers()` of `aimatey-errors` does it for your own code.
- The log or `onError` gets the full error, also for one in a stream that has begun, which nothing reported before. `onError` of the HTTP and Next.js handlers is called for these too, so a function that counts requests or errors now counts them as well. What it answers is not used then, and `res.headersSent` is `true`.
- `handleStreamingRequest()` writes the full error to `console.error`.
- With `onError` set, `createChatHandler()` gives it an error of `transformChunk` in a stream too, and no longer writes that to the console.
- An error in a stream has only the codes, the status, the request id and the retry fields as its `details` for the client.
- `createChatHandler()`: the option `onlyUserMessages` sends only a fixed sentence for the kind of the error, also in a stream. Without it, `userMessage` has that sentence next to `error`.
- `chatStream()` takes `describeError`, which gives the text for an error in the stream. If you pass its stream to `createStreamingResponse()` or `createSSEResponse()`, add it: without it, the client still gets the full text of the provider.
- In an id of a Bedrock model with a `%XX` in it, all other special characters are encoded too, not only `/`.
- Warnings of the Bedrock backend name an ARN only by its last part.
