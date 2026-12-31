# @johnhenry/aimatey-http

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-http.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-http)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-http.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.http@0.3.1`.

HTTP framework adapters for Aimatey - Universal AI Adapter System.

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-http
```

## Updating

`npm update` keeps the old versions: before 1.0, `^0.15.0` does not include 0.16.0. Install the new
ones by name, all that you use in one command:

```bash
npm install @johnhenry/aimatey-http@latest \
  @johnhenry/aimatey-core@latest \
  @johnhenry/aimatey-backend@latest \
  @johnhenry/aimatey-frontend@latest
```

Add every other aimatey package of your application to the same command, for example
`@johnhenry/aimatey-middleware`. If one stays old, a second `@johnhenry/aimatey-core` can stay too.

Do not update only this package. npm then installs a second `@johnhenry/aimatey-core` beside your
old one, without a warning, and your `Bridge` is still the old one. TypeScript then says that your
`Bridge` "is missing the following properties", such as `checksClientFields`, and the handlers
refuse it, unless you set `providerTools: true`. `npm ls @johnhenry/aimatey-core` shows which
versions you have; there should be one.

## Overview

This package provides HTTP framework integrations for serving Aimatey bridges as API endpoints. Supports multiple popular Node.js and edge frameworks.

## Included Adapters

- **Express** - Express.js middleware
- **Fastify** - Fastify handler
- **Hono** - Hono middleware (works on edge)
- **Koa** - Koa middleware
- **Node** - Native Node.js HTTP handler
- **Deno** - Deno HTTP handler

For core HTTP utilities (auth, CORS, rate limiting), see [`@johnhenry/aimatey-http-core`](https://www.npmjs.com/package/@johnhenry/aimatey-http-core).

## Web pages of other origins

By default a request from a page of another origin gets a 403 before the backend runs, because the server
uses your API keys. Requests from the server's own pages, SDKs and other servers are not affected. Allow
the origins of your apps with the `cors` option:

```typescript
ExpressMiddleware(bridge, { cors: { origin: ['https://app.example.com'] } });
```

`cors: true` allows every website that a user of the server visits. For a server that is only for your
own computer, also set `allowedHosts: []`, so that a website cannot reach it under a name of its own. See
[the API documentation](../../docs/api.md#web-pages-of-other-origins),
also for WebSockets and reverse proxies.

## Usage

### Express

```typescript
import express from 'express';
import { ExpressMiddleware } from '@johnhenry/aimatey-http';
import { Bridge } from '@johnhenry/aimatey-core';

const app = express();
const bridge = new Bridge(frontend, backend);

app.use(express.json());
app.use('/v1/chat/completions', ExpressMiddleware(bridge));
app.listen(3000);
```

### Fastify

```typescript
import Fastify from 'fastify';
import { FastifyHandler } from '@johnhenry/aimatey-http';

const fastify = Fastify();

fastify.post('/v1/chat/completions', FastifyHandler(bridge));
await fastify.listen({ port: 3000 });
```

### Hono

```typescript
import { Hono } from 'hono';
import { HonoMiddleware } from '@johnhenry/aimatey-http';

const app = new Hono();

app.post('/v1/chat/completions', HonoMiddleware(bridge));
```

### Node.js Native HTTP

```typescript
import http from 'http';
import { NodeHTTPListener } from '@johnhenry/aimatey-http';

http.createServer(NodeHTTPListener(bridge)).listen(3000);
```

### Koa

```typescript
import Koa from 'koa';
import bodyParser from 'koa-bodyparser';
import { KoaMiddleware } from '@johnhenry/aimatey-http';

const app = new Koa();
app.use(bodyParser());
app.use(KoaMiddleware(bridge));
app.listen(3000);
```

### Deno

```typescript
import { DenoHandler } from '@johnhenry/aimatey-http';

Deno.serve(DenoHandler(bridge));
```

### When the client disconnects

All adapters stop the request to the provider as soon as the client disconnects,
with or without streaming, and `onError` is not called for it. To finish an
answer that nobody is waiting for, call the bridge yourself, outside of the
handler.

### What a client sees of an error

For a 5xx it is the text of the status. For a 4xx and for an error in a stream it is the message of the error,
which can be the one of the provider, with accounts, users, projects, addresses in a private network and rests of
keys masked. The log or `onError` gets the full error, also for one in a stream that has begun.

Patterns never find everything. For people that you do not know, show `userMessage` instead, a fixed sentence that
is in the body of every error. To send nothing else, make the answer in `onError`; if it
sends nothing, the client gets the built-in answer. If it answers later, it has to return a promise that waits for its
answer (`return save(error).then(...)`, or `async` with `await`); otherwise the client gets the built-in answer, and a
later write to the response of the server fails with an error, which can end a Node.js process if nobody catches it.
An error in a stream
has only the masked message: these handlers cannot send the fixed sentence there. For that, answer the stream in a route
of your own, with `describeError` of `bridge.chatStream()` and `toUserMessage()` of `@johnhenry/aimatey-errors`.

## API Reference

See the TypeScript definitions for detailed API documentation.

## License

MIT - see [LICENSE](./LICENSE) for details.
