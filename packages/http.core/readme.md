# @johnhenry/aimatey-http-core

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-http-core.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-http-core)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-http-core.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.http.core@0.3.1`.

Core HTTP utilities shared across integrations

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-http-core
```

## Updating

`npm update` keeps the old versions: before 1.0, `^0.15.0` does not include 0.16.0. Install the new
ones by name, all that you use in one command:

```bash
npm install @johnhenry/aimatey-http-core@latest \
  @johnhenry/aimatey-core@latest \
  @johnhenry/aimatey-backend@latest \
  @johnhenry/aimatey-frontend@latest
```

Add every other aimatey package of your application to the same command, for example
`@johnhenry/aimatey-middleware`. If one stays old, a second `@johnhenry/aimatey-core` can stay too.

Do not update only this package. npm then installs a second `@johnhenry/aimatey-core` beside your
old one, without a warning, and your `Bridge` is still the old one. TypeScript then says that your
`Bridge` "is missing the following properties", such as `checksClientFields`, and `CoreHTTPHandler`
refuses it, unless you set `providerTools: true`. `npm ls @johnhenry/aimatey-core` shows which
versions you have; there should be one.

## Quick Start

```typescript
import { CoreHTTPHandler } from '@johnhenry/aimatey-http-core';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY })
);

const handler = new CoreHTTPHandler({
  bridge,
  timeout: 30000,
});

// Framework-agnostic: adapt your server's request/response to the generic shape,
// or use one of the @johnhenry/aimatey-http adapters, which wrap this class.
await handler.handle(genericRequest, genericResponse);
```

## API Reference

### CoreHTTPHandler

Framework-agnostic HTTP handler. The adapters in `@johnhenry/aimatey-http`
(Express, Fastify, Hono, Koa, Node, Deno) are thin wrappers around it.

```typescript
new CoreHTTPHandler(options: CoreHandlerOptions)
handler.handle(req: GenericRequest, res: GenericResponse): Promise<void>
handler.dispose(): void
```

#### CoreHandlerOptions

| Option | Type | Description |
|--------|------|-------------|
| `bridge` | `Bridge` | Required. The bridge that executes requests. |
| `cors` | `CORSOptions \| boolean` | Which pages of other origins may use the handler, for example `{ origin: ['https://app.example.com'] }`. Default: none, they get a 403. `true` allows every website, without credentials. |
| `allowedHosts` | `string[]` | Host names of a server that is only for your computer or network; `[]` for localhost. Other names get a 403, which stops DNS rebinding. Default: not checked. |
| `providerTools` | `boolean` | Let clients use what is up to the owner of the key: tools that the provider runs, such as web search and code execution, files of the workspace by `file_id`, and fields that change the price or where the data goes, such as `service_tier`, `store: true` and `inference_geo`. Default `false`: they are left out with a warning, and only fields of `parameters.custom` that are known to be harmless are sent. With either setting, `metadata.principal` of the body is left out: only your server can say who the caller is. |
| `validateAuth` | `GenericAuthValidator` | Authentication callback. |
| `onError` | `GenericErrorHandler` | Custom error handling. If it sends nothing, the client gets the built-in answer, with the status that it set, if that is 400 or higher. A status of 300 to 399 with a `Location` header is sent as a redirect. If it answers later, it has to return a promise that waits for its answer (`return save(error).then(...)`, or `async` with `await`); otherwise the client gets the built-in answer, and a later write to the response of the server fails with an error, which can end a Node.js process if nobody catches it. If it uses `res.raw`, it has to answer itself. It gets the full error, also for one in a stream that has begun: `res.headersSent` is `true` then, and what it sends is ignored. One that counts requests or errors counts those too. |
| `answerFailedOnError` | `boolean` | When `onError` throws: log the error and send the built-in answer, with a general text. Default `false`: `handle()` rejects with that error. It also rejects, with either setting, when the headers are already sent. Always catch the promise of `handle()`; in Node.js an unhandled rejection ends the process. |
| `headers` | `Record<string, string>` | Extra response headers. |
| `timeout` | `number` | Request timeout in milliseconds. |
| `pathPrefix` | `string` | Prefix applied to all routes. |
| `rateLimit` | `GenericRateLimitOptions` | Rate limiting configuration. |
| `routes` | `RouteConfig[]` | Custom route table. |
| `health` | `{ enabled: boolean; path?: string }` | Health-check endpoint. |
| `metrics` | see `src/types.ts` | Metrics endpoint. |
| `embeddings` | see `src/types.ts` | Embeddings endpoint. |

### What a client sees of an error

For a 5xx, `message` is only the text of the status. For a 4xx and for an error in a stream it is the text
of the error, which can be the one of the provider. Accounts, users, projects, addresses in a private
network and rests of keys are masked in it. The log or `onError` gets the full error.

Patterns never find everything. For people that you do not know, show `userMessage` instead, a fixed sentence
that is in the body of every error. To send nothing else, make the answer in `onError`.
An error in a stream has only the masked message: this handler cannot send the fixed sentence there.

### Stream framing

Streamed answers are framed the way each API's clients expect, picked from
the request path by `detectStreamFraming(url, query)`:

| Path | Framing | Content-Type | End |
|------|---------|--------------|-----|
| `/chat/completions` (and anything unrecognised) | SSE `data:` lines | `text/event-stream` | `data: [DONE]` |
| `/messages` | named SSE events (`event: message_start` ...) | `text/event-stream` | `message_stop` event |
| `…:streamGenerateContent?alt=sse` | SSE `data:` lines | `text/event-stream` | nothing |
| `…:streamGenerateContent` without `alt=sse` | one JSON array | `application/json` | `]` |
| `/api/chat`, `/api/generate` | NDJSON, one object per line | `application/x-ndjson` | nothing |

The chunks of a frontend that sets `yieldsFramedEvents` (Mistral) are complete SSE
events already. They are sent as they are, with the framing `framed`, whatever the
path is. From any other frontend a string is data, and is sent as JSON. A subclass of
such a frontend that yields raw text has to set `yieldsFramedEvents` to `false`.

Whether a request streams also follows its API (`requestWantsStream(url, body)`):
`stream: true` in the body for OpenAI and Anthropic, the URL for Gemini
(`:streamGenerateContent`), and anything but `stream: false` for Ollama, whose
default is to stream. For Gemini URLs the handler copies the model named in
the URL (`geminiModelFromURL(url)`) into the body when the body has none.

The handler waits for the first chunk before it starts a stream. A request
that fails before anything was produced (rate limit, bad key, unknown model)
gets a normal error response with its HTTP status and the API's error body,
so the official SDKs raise their typed errors; a failure later in the stream
ends it with the API's in-band error event. (This uses
`Bridge.chatStream(request, { throwBeforeFirstChunk: true })`.)

A custom `GenericResponse` receives the framing as `stream(generator, { framing })`
and can build the wire text with `createStreamFramer(framing)` (`contentType`,
`frame(chunk)`, `end()`).

### Client disconnects

When the client disconnects, the handler stops the provider request, with or
without streaming, also while the provider is silent. It takes this from
`signal`, an optional `AbortSignal` on `GenericResponse`. A custom response
without it is still served, but a disconnect is then noticed only when the next
chunk is written. For a Node.js `ServerResponse`, `createDisconnectSignal(res)`
makes the signal.

### Utilities

Request parsing (`parseRequest`, `extractBearerToken`, `getClientIP`), response
formatting (`sendJSON`, `sendError`, `sendSSEChunk`, `sendText`), CORS
(`handleCORS`, `handlePreflight`, `isPreflight`, `normalizeCORSOptions`),
authentication validators, and `RateLimiter` are all exported from this package.
See `src/index.ts` for the full list.

## License

MIT - see [LICENSE](./LICENSE) for details.
