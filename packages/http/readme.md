# @johnhenry/aimatey-http

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-http.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-http)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-http.svg)](LICENSE)

> **Note:** Previously published as `aimatey-http@0.3.1`.

HTTP framework adapters for Aimatey - Universal AI Adapter System.

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-http
```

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

const middleware = new ExpressMiddleware({ bridge });
app.post('/v1/chat/completions', middleware.handler());
```

### Fastify

```typescript
import Fastify from 'fastify';
import { FastifyHandler } from '@johnhenry/aimatey-http';

const fastify = Fastify();
const handler = new FastifyHandler({ bridge });

fastify.post('/v1/chat/completions', handler.handler());
```

### Hono

```typescript
import { Hono } from 'hono';
import { HonoMiddleware } from '@johnhenry/aimatey-http';

const app = new Hono();
const middleware = new HonoMiddleware({ bridge });

app.post('/v1/chat/completions', middleware.handler());
```

### Node.js Native HTTP

```typescript
import http from 'http';
import { NodeHTTPListener } from '@johnhenry/aimatey-http';

const listener = new NodeHTTPListener({ bridge });
const server = http.createServer(listener.handler());
```

### Deno

```typescript
import { DenoHandler } from '@johnhenry/aimatey-http';

const handler = new DenoHandler({ bridge });
Deno.serve(handler.handler());
```

### When the client disconnects

All adapters stop the request to the provider as soon as the client disconnects,
with or without streaming, and `onError` is not called for it. To finish an
answer that nobody is waiting for, call the bridge yourself, outside of the
handler.

## API Reference

See the TypeScript definitions for detailed API documentation.

## License

MIT - see [LICENSE](./LICENSE) for details.
