---
'@johnhenry/aimatey-http-core': minor
'@johnhenry/aimatey-http': minor
'@johnhenry/aimatey-cli': minor
'@johnhenry/aimatey-react-nextjs': minor
'@johnhenry/aimatey-utils': minor
---

Security: web pages of other origins can no longer use a server without being allowed to. Before, any website that a user visited could send requests to a server that the user's browser can reach, also on localhost, and with most handlers read the answers.

**You have to change something** if a web page of another origin, port or subdomain uses your server: list its origin. The 403 answer and the server's log say what to set.

- `@johnhenry/aimatey-http`, `@johnhenry/aimatey-http-core`: CORS is off by default. A request from a page of another origin gets a 403 before the backend runs, whatever its content type. Set `cors: { origin: ['https://app.example.com'] }`. A CORS middleware of your own before the handler also works, and decides: with `app.use(cors())`, which allows every website, your server stays open, so give it a list of origins. `cors: false` now turns CORS off, also in `createSimpleListener()`, `createLoggingListener()` and `createSecureListener()`; the first two have a new parameter for the `cors` option.
- `cors: true` and `'*'` still allow every website, now without `Access-Control-Allow-Credentials`. `origin: ['*']` means the same. Before, it sent back the origin of the request, with credentials.
- `createWebSocketHandler()` and `attachWebSocketServer()` close connections of pages of other origins, when they get the upgrade request (`ws` passes it). New options `allowedOrigins` and `allowedHosts`, and `isWebSocketRequestAllowed()` for a check before the upgrade, which Deno and Bun need.
- `ai-matey proxy`: no CORS headers by default, and a 403 for pages. New options `--cors-origin` and `--allowed-host`. The proxy answers only to `localhost`, IP addresses, the value of `--host` and the names of `--allowed-host`.
- `createChatHandler()` of `@johnhenry/aimatey-react-nextjs`: a 403 for pages of other origins. New options `allowedOrigins` and `allowedHosts`. CORS headers in `next.config.js` do not allow an origin.
- New option `allowedHosts` for the HTTP handlers: for a server on localhost, `allowedHosts: []` refuses requests under any other name, so that a website cannot reach it with DNS rebinding. Off by default.
- WebSocket: a client could end the server process with an invalid message. Each message is now checked, and an invalid one gets an answer of the type `error`.
- WebSocket: `maxConcurrentStreams` did not count streams with the same `id`, and most of them went on after the connection was closed. An `id` that is in use is now refused, and a closed connection stops all its streams.
- An error in your `onError` is logged, and no longer ends the process of a WebSocket server. The handlers for Node, Hono, Deno and Next.js then send the built-in answer with a general text, or end the response when `onError` has sent the headers. With Express, Fastify and Koa the error goes to the error handling of the framework, as before. `CoreHTTPHandler` has the new option `answerFailedOnError` for this, off by default.
- Next.js: `onError` can be async.
- The log of a body that is not JSON no longer has control characters of the client in it.
- An origin in the `cors` option can have a slash at the end. A regular expression throws an error when the handler is created. A function has to return `true`; the promise of an async function is a no, and so is an error in it, which is logged once.
- `allowedHosts` and `--allowed-host` have to be names without scheme, port or path; other values throw an error when the server is created.
- `ai-matey proxy`: a stream that fails in the middle ends with an `error` event and no longer ends the process.
- Fastify streams have the headers that were set on the reply, such as those of CORS.
- `normalizeCORSOptions(undefined)` returns `null`, not options for every origin.
- New in `@johnhenry/aimatey-utils`: `checkRequestOrigin()`, `createRequestGuard()`, `isAllowedHost()`, `isAllowedOrigin()`, `normalizeOrigins()`, `normalizeHosts()`, `escapeControlCharacters()`, `allowsEveryOrigin()` and `originNotAllowedMessage()`.

Requests that do not come from a web page (SDKs, curl, other servers) and requests of the server's own pages work as before, except those that reach `ai-matey proxy` under another name (`host.docker.internal`, `my-mac.local`, a tunnel): start it with `--allowed-host`. Keep the `Host` header in a reverse proxy, or list the public origin; Chromium's WebSockets need this also on https.
