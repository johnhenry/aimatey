# @johnhenry/aimatey-react-nextjs

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-react-nextjs.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-react-nextjs)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-react-nextjs.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.react.nextjs@0.2.2`.

Next.js App Router integration for AI chat.

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-react-nextjs
```

## Updating

`npm update` keeps the old versions: before 1.0, `^0.15.0` does not include 0.16.0. Install the new
ones by name, all that you use in one command:

```bash
npm install @johnhenry/aimatey-react-nextjs@latest \
  @johnhenry/aimatey-core@latest \
  @johnhenry/aimatey-backend@latest \
  @johnhenry/aimatey-frontend@latest
```

Add every other aimatey package of your application to the same command, for example
`@johnhenry/aimatey-middleware`. If one stays old, a second `@johnhenry/aimatey-core` can stay too.

Do not update only this package. npm then installs a second `@johnhenry/aimatey-core` beside your
old one, without a warning, and your `Bridge` is still the old one. TypeScript then says that your
`Bridge` "is missing the following properties", such as `checksClientFields`, and
`createChatHandler()` refuses it, unless you set `providerTools: true`.
`npm ls @johnhenry/aimatey-core` shows which versions you have; there should be one.

## Quick Start

### Client Component

```tsx
'use client';

import { useChat } from '@johnhenry/aimatey-react-nextjs';

export function ChatComponent() {
  const { messages, input, handleInputChange, handleSubmit, isLoading } = useChat();

  return (
    <div>
      {messages.map((m) => (
        <div key={m.id}>
          <strong>{m.role}:</strong> {m.content}
        </div>
      ))}
      <form onSubmit={handleSubmit}>
        <input value={input} onChange={handleInputChange} />
        <button type="submit" disabled={isLoading}>Send</button>
      </form>
    </div>
  );
}
```

### API Route

```typescript
// app/api/chat/route.ts
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { createChatHandler } from '@johnhenry/aimatey-react-nextjs/server';

const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY! })
);

// Streams the answer, and stops the provider when the client disconnects
export const POST = createChatHandler({ bridge });
```

Of what the browser sends, only `messages` (role and text), `model`, `temperature`, `maxTokens` and `stream` count. To
limit them, change them in `transformRequest`:

```typescript
export const POST = createChatHandler({
  bridge,
  transformRequest: (body) => ({
    ...body,
    model: 'the-model',
    maxTokens: Math.min(Number(body.maxTokens) || 1000, 1000),
  }),
});
```

#### Your own request: `toRequest`

For other fields, such as `tools`, make the whole request yourself, in the format of the frontend. The frontends
for Gemini, Ollama's generate API and Chrome AI, and `GenericFrontendAdapter`, need this, as their requests look
different. `toRequest` can be async, and gets the request of the server too:

```typescript
// A bridge with GenericFrontendAdapter
export const POST = createChatHandler({
  bridge,
  toRequest: async ({ messages }, request) => {
    const user = await getUser(request); // Your own function: reads the session
    return {
      messages: messages.map(({ role, content }) => ({ role, content })),
      parameters: { model: 'the-model', maxTokens: 1000 },
      metadata: { requestId: crypto.randomUUID(), timestamp: Date.now(), principal: user.id },
    };
  },
});
```

Pick the fields one by one, as here: `...body` passes everything that the browser sends, `metadata` and `tools`
included. Never return the client's `metadata` as it is, but set `principal` yourself, from the session: the caching
middleware gives the answers for that name to whoever claims it. `transformRequest` and `toRequest` do not work together.

When one of your functions throws, for example because the session is unknown, the browser gets a 500 with a general
text. The error itself goes to the log, or to `onError(error)`, which can return another answer, such as a 401.
If it returns nothing, the browser gets the usual one.

### Errors of the provider

The browser gets the message of the provider, as it often says what to change, with accounts, users, projects,
addresses in a private network and rests of keys masked. The log or `onError(error)` gets the full error, also for
one in a stream that has begun.

The masks go by patterns, which never find everything. **If people that you do not know use the app, set
`onlyUserMessages`:** they then get only a fixed sentence for the kind of the error, also in a stream.

```typescript
export const POST = createChatHandler({ bridge, onlyUserMessages: true });
```

Without it, that sentence is in `userMessage` of an answer that is not a stream. In a route of your own, give the
bridge a text for the errors in the stream, and log them there:

```typescript
import { toUserMessage } from '@johnhenry/aimatey-errors';
import { createSSEResponse } from '@johnhenry/aimatey-react-nextjs/server';

const stream = bridge.chatStream(body, {
  signal: request.signal,
  describeError: (error) => {
    console.error(error);
    return toUserMessage(error);
  },
});
return createSSEResponse(stream);
```

`createStreamingResponse()` is for a stream of text or bytes, which it sends as it is, and for a frontend that writes complete
events, such as Mistral's. It refuses other objects.

The route of `createChatHandler()` answers pages of the app and requests that do not come from a web page. Pages of other origins get a
403 before the backend runs. To allow some, list them:

```typescript
export const POST = createChatHandler({ bridge, allowedOrigins: ['https://app.example.com'] });
```

For an app that only runs on your own computer, also set `allowedHosts: []`, so that a website cannot reach it under
a name of its own.

The handler does not send CORS headers, and does not see those of `next.config.js`. For a page that has to read the answers, also set them, for example in
`next.config.js`. A route that you write yourself with `createStreamingResponse()` or `createSSEResponse()` has no such
check; call `checkRequestOrigin(request)` from `@johnhenry/aimatey-utils` first.

## Exports

### Hooks

- `useChat` - Chat hook optimized for Next.js (defaults to `/api/chat`)
- `useCompletion` - Completion hook (defaults to `/api/completion`)

### Utilities

- `generateAIMetadata` - Generate Next.js metadata from AI content

### Types (re-exported from react.core)

- `Message`, `ToolCall`, `ToolInvocation`, `Tool`
- `ChatRequestOptions`, `CompletionRequestOptions`
- `UseNextChatOptions`, `UseNextCompletionOptions`
- `AIMetadata`, `GenerateMetadataOptions`

## API Reference

### useChat

Next.js-optimized chat hook with sensible defaults.

```tsx
const {
  messages,
  input,
  handleInputChange,
  handleSubmit,
  append,
  reload,
  stop,
  isLoading,
  error,
} = useChat({
  api: '/api/chat',              // Default for Next.js
  streamProtocol: 'data',        // SSE protocol
  serverAction: async (body) => {}, // Use Server Action instead of API route
  experimental: {
    partialHydration: false,
    suspense: false,
  },
  // ...all options from react.core useChat
});
```

### useCompletion

Text completion hook for Next.js.

```tsx
const {
  completion,
  input,
  handleInputChange,
  handleSubmit,
  complete,
  isLoading,
  error,
} = useCompletion({
  api: '/api/completion',        // Default for Next.js
  streamProtocol: 'data',
  // ...all options from react.core useCompletion
});
```

### generateAIMetadata

Generate Next.js Metadata from AI-generated content (useful for SEO).

```typescript
// app/blog/[slug]/page.tsx
import { generateAIMetadata } from '@johnhenry/aimatey-react-nextjs';

export async function generateMetadata({ params }) {
  const article = await getAIArticle(params.slug);

  return generateAIMetadata(article.content, article.aiMetadata, {
    titleTemplate: '%s | My Blog',
    descriptionTemplate: '%s',
    includeAttribution: true,  // Adds ai-generated meta tag
  });
}
```

**Returns:**
```typescript
{
  title: string;
  description: string;
  other?: {
    'ai-generated': 'true';
    'ai-attribution'?: string;
  };
}
```

## License

MIT - see [LICENSE](./LICENSE) for details.
