---
title: "@johnhenry/aimatey-frontend"
description: "Guide to the frontend adapters in @johnhenry/aimatey-frontend: accept requests in OpenAI, Anthropic, Gemini, and other formats."
---

Frontend adapters define the input format for your AI requests. Write code in any API format you prefer - OpenAI, Anthropic, Google Gemini, or others.

## Installation

```bash
npm install @johnhenry/aimatey-frontend
```

## Overview

Frontend adapters translate your chosen API format into aimatey's Intermediate Representation (IR). This allows you to write code in whatever format you're most comfortable with.

**Available Adapters:**
- OpenAI (`/openai`)
- Anthropic (`/anthropic`)
- Google Gemini (`/gemini`)
- Ollama (`/ollama`)
- Mistral (`/mistral`)
- Chrome built-in AI (`/chrome-ai`)
- Generic IR (`/generic`)

## OpenAI Frontend Adapter

Use OpenAI's API format as input.

### Installation

```typescript
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
```

### Usage

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';

const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new AnthropicBackendAdapter({ apiKey: 'your-key' })
);

// Write in OpenAI format
const response = await bridge.chat({
  model: 'gpt-6.2-sol',
  messages: [
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: 'Hello!' }
  ],
  max_tokens: 2000
});
```

### Supported Features

- ✅ Chat completions
- ✅ Streaming: yields `chat.completion.chunk` objects; a failed stream ends with `{ error: { message, type, param, code } }`, which OpenAI SDKs raise (check `isOpenAIStreamError()` before reading `.choices`)
- ✅ Function calling/tools
- ✅ Vision (image inputs)
- ✅ System messages
- ✅ Temperature, top_p, max_tokens
- ✅ Stop sequences
- ✅ Presence/frequency penalties

### Request Format

```typescript
interface OpenAIRequest {
  model: string;
  messages: OpenAIRequestMessage[]; // content can be null, for example with tool_calls
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  stream?: boolean;
  user?: string;
  seed?: number;
  tools?: Array<{ type: 'function'; function: { name: string; description?: string; parameters?: object } }>;
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
}
```

## Anthropic Frontend Adapter

Use Anthropic's API format as input.

### Installation

```typescript
import { AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend/anthropic';
```

### Usage

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

const bridge = new Bridge(
  new AnthropicFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: 'your-key' })
);

// Write in Anthropic format
const response = await bridge.chat({
  model: 'claude-haiku-4-5-20251001',
  max_tokens: 2000,
  messages: [
    { role: 'user', content: 'Hello!' }
  ],
  system: 'You are helpful.', // System message separate
  temperature: 0.7
});
```

### Key Differences from OpenAI

- System messages are a separate `system` parameter (not in messages array)
- `max_tokens` is **required**
- No `presence_penalty` or `frequency_penalty`
- Different tool/function calling format

### Supported Features

- ✅ Chat completions
- ✅ Streaming: Messages stream events (`message_start` with the full message skeleton ... `message_stop`); a failed stream ends with an `error` event carrying an Anthropic error type
- ✅ Tool use
- ✅ Vision (image inputs)
- ✅ System messages (as parameter, a string or a list of texts)
- ✅ Prompt caching (`cache_control`), with [the Anthropic and Bedrock backends](/packages/backend#prompt-caching)
- ✅ Citations, with the Anthropic backend. In a middleware, they are in `providerMetadata.anthropic.citations` of a text block
- ✅ Temperature, top_p, top_k
- ✅ Stop sequences

## Google Gemini Frontend Adapter

Use Google's Gemini API format as input.

### Installation

```typescript
import { GeminiFrontendAdapter } from '@johnhenry/aimatey-frontend/gemini';
```

### Usage

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { GeminiFrontendAdapter } from '@johnhenry/aimatey-frontend/gemini';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

const bridge = new Bridge(
  new GeminiFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: 'your-key' })
);

// Write in Gemini format
const response = await bridge.chat({
  model: 'gemini-helium',
  contents: [
    {
      role: 'user',
      parts: [{ text: 'Hello!' }]
    }
  ],
  generationConfig: {
    temperature: 0.7,
    maxOutputTokens: 2000
  }
});
```

### Key Differences

- Uses `contents` instead of `messages`
- Uses `parts` for multi-modal content
- Role is `model` instead of `assistant`
- Configuration in `generationConfig` object
- System instructions separate parameter

### Supported Features

- ✅ Chat completions (`generateContent`)
- ✅ Streaming (`streamGenerateContent`): yields `GenerateContentResponse` objects; function calls arrive whole in the last chunk with `finishReason` and `usageMetadata`; a failed stream ends with `{ error: { code, message, status } }` (`isGeminiStreamError()`)
- ✅ Function calling (`functionDeclarations`, `functionCall` / `functionResponse` parts, `toolConfig`)
- ✅ Vision (`inlineData` and `fileData` parts)
- ✅ System instructions
- ✅ Structured output (`responseSchema`, `responseJsonSchema`, `responseMimeType: application/json`)
- ✅ Temperature, topP, topK, seed, penalties, stop sequences
- ⚠️ One candidate only (`candidateCount` above 1 adds a warning)

The model is part of Gemini's URL, not its body: pass it as `model` (with or
without the `models/` prefix). `@johnhenry/aimatey-http` does this for you
from `…/models/{model}:generateContent` URLs.

## Ollama Frontend Adapter

Use Ollama's API format (compatible with local models).

### Installation

```typescript
import { OllamaFrontendAdapter } from '@johnhenry/aimatey-frontend/ollama';
```

### Usage

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OllamaFrontendAdapter } from '@johnhenry/aimatey-frontend/ollama';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

const bridge = new Bridge(
  new OllamaFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: 'your-key' })
);

// Write in Ollama format
const response = await bridge.chat({
  model: 'llama3.2',
  messages: [
    { role: 'user', content: 'Hello!' }
  ],
  stream: false
});
```

### Supported Features

- ✅ Chat completions (`/api/chat`)
- ✅ Streaming: yields `/api/chat` response objects (one per NDJSON line), ending with `done: true`; a failed stream ends with `{ error }` (`isOllamaStreamError()`)
- ✅ Tools (`tools`, `message.tool_calls`, `role: 'tool'` results)
- ✅ Images and structured output (`format`)
- ✅ System messages
- ✅ Temperature, top_p, top_k, seed, penalties, stop

For `/api/generate` (a single `prompt`, optional `system` and `images`), use
`OllamaGenerateFrontendAdapter`, which answers in the generate shape
(`response` instead of `message`). `raw`, `suffix`, `template` and `context`
have no IR equivalent: they are kept in `metadata.custom.ollama` with a warning.

Ollama streams by default: `@johnhenry/aimatey-http` streams `/api/chat` and
`/api/generate` requests unless the body says `stream: false`.

## Mistral Frontend Adapter

Use Mistral's API format (very similar to OpenAI).

### Installation

```typescript
import { MistralFrontendAdapter } from '@johnhenry/aimatey-frontend/mistral';
```

### Usage

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { MistralFrontendAdapter } from '@johnhenry/aimatey-frontend/mistral';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

const bridge = new Bridge(
  new MistralFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: 'your-key' })
);

// Mistral format is very similar to OpenAI
const response = await bridge.chat({
  model: 'mistral-large-latest',
  messages: [
    { role: 'user', content: 'Hello!' }
  ],
  temperature: 0.7
});
```

Tools work as in Mistral's API: `tools` and `tool_choice` in a request, `tool_calls` in the
answer, and `role: 'tool'` messages with a `tool_call_id` for the results. In a stream the
calls come whole, in one event before `[DONE]`.

## Groq and Other OpenAI-Compatible APIs

Groq's API is OpenAI-compatible, so there is no separate Groq frontend adapter -
use `OpenAIFrontendAdapter` for Groq-shaped requests. (Groq *as a provider* is
available on the backend side, as `@johnhenry/aimatey-backend/groq`.)

## Choosing a Frontend Adapter

### Use OpenAI Frontend Adapter if:
- You're familiar with OpenAI's API
- You want the most widely-used format
- Your codebase already uses OpenAI
- You need maximum compatibility

### Use Anthropic Frontend Adapter if:
- You prefer Anthropic's API design
- You want explicit system message separation
- Your codebase uses Claude

### Use Gemini Frontend Adapter if:
- You're working with Google AI Platform
- You need native multi-modal support
- You use Vertex AI

### Use Ollama Frontend Adapter if:
- You're working with local models
- You want a simple format
- You're developing locally

## Feature Compatibility Matrix

| Feature | OpenAI | Anthropic | Gemini | Ollama | Mistral | Chrome AI |
|---------|--------|-----------|--------|--------|---------|-----------|
| Chat | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Streaming | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Tools/Functions | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Vision | ✅ | ✅ | ✅ | ✅ | ⚠️ | ❌ |
| System Messages | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

✅ Fully supported | ⚠️ Partially supported | ❌ Not supported

## Creating Custom Frontend Adapters

You can create your own frontend adapter:

`toIR()` and `fromIR()` are async, and `fromIRStream()` is required.

```typescript
import type {
  AdapterMetadata,
  FrontendAdapter,
  IRChatRequest,
  IRChatResponse,
  IRChatStream
} from '@johnhenry/aimatey-types';

export class CustomFrontendAdapter
  implements FrontendAdapter<CustomRequest, CustomResponse, CustomChunk>
{
  readonly metadata: AdapterMetadata = {
    name: 'custom',
    version: '1.0.0',
    provider: 'Custom',
    capabilities: {
      streaming: true,
      multiModal: false,
      systemMessageStrategy: 'in-messages',
      supportsMultipleSystemMessages: true
    }
  };

  // Convert custom format to IR
  async toIR(request: CustomRequest): Promise<IRChatRequest> {
    return {
      messages: request.conversation.map((msg) => ({
        role: msg.sender === 'human' ? 'user' : 'assistant',
        content: msg.text
      })),
      parameters: {
        model: request.modelName,
        temperature: request.temp,
        maxTokens: request.maxLength
      },
      metadata: {
        requestId: crypto.randomUUID(),
        timestamp: Date.now(),
        provenance: { frontend: 'custom' }
      }
    };
  }

  // Convert IR back to custom format
  async fromIR(response: IRChatResponse): Promise<CustomResponse> {
    return {
      reply: typeof response.message.content === 'string' ? response.message.content : '',
      tokens: response.usage?.totalTokens ?? 0
    };
  }

  // Stream support
  async *fromIRStream(stream: IRChatStream) {
    for await (const chunk of stream) {
      if (chunk.type === 'content') {
        yield { text: chunk.delta, done: false };
      } else if (chunk.type === 'done') {
        yield { text: '', done: true };
      }
    }
  }
}
```

## Best Practices

### 1. Choose Based on Your Codebase

If your codebase already uses a specific API format, use that frontend adapter:

```typescript
// Existing OpenAI code
const openaiResponse = await openai.chat.completions.create({
  model: 'gpt-6.2-sol',
  messages: [{ role: 'user', content: 'Hello' }]
});

// Easy migration - use OpenAI frontend adapter
const bridge = new Bridge(
  new OpenAIFrontendAdapter(), // Same format!
  new AnthropicBackendAdapter({ apiKey })
);
```

### 2. Frontend is Independent of Backend

Mix and match any frontend with any backend:

```typescript
// OpenAI format → Anthropic backend
new Bridge(new OpenAIFrontendAdapter(), new AnthropicBackendAdapter({ apiKey }));

// Anthropic format → OpenAI backend
new Bridge(new AnthropicFrontendAdapter(), new OpenAIBackendAdapter({ apiKey }));

// Gemini format → Groq backend
new Bridge(new GeminiFrontendAdapter(), new GroqBackendAdapter({ apiKey }));
```

### 3. Type Safety

Use TypeScript for frontend-specific request types:

```typescript
import type {
  OpenAIRequest,
  OpenAIResponse,
  OpenAIStreamChunk
} from '@johnhenry/aimatey-frontend/openai';

const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new AnthropicBackendAdapter({ apiKey })
);

const request: OpenAIRequest = {
  model: 'gpt-6.2-sol',
  messages: [{ role: 'user', content: 'Hello' }]
};

const response: OpenAIResponse = await bridge.chat(request);

// Streaming chunks are typed as OpenAIStreamChunk
for await (const chunk of bridge.chatStream({ ...request, stream: true })) {
  const delta: OpenAIStreamChunk = chunk;
  process.stdout.write(delta.choices[0]?.delta?.content ?? '');
}
```

## Semantic Drift

When converting between formats, some features may not map perfectly. This is called "semantic drift."

### Example: System Messages

```typescript
// OpenAI: system messages in array
{
  messages: [
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: 'Hello' }
  ]
}

// Anthropic: system separate
{
  system: 'You are helpful.',
  messages: [
    { role: 'user', content: 'Hello' }
  ]
}
```

The adapter handles this automatically, but be aware of potential drift.

### Handling Drift

The answer in the IR has a warning for each field of the client that the IR has no place for and that did not reach the provider, and for `topK`, `seed`, `frequencyPenalty`, `presencePenalty`, `user`, `stopSequences` and `custom.thinking` when the backend does not send them. There is no warning when Anthropic's `cache_control` is lost with another provider than Bedrock, as it has no effect on the answer. The answer in the format of the client has no place for them, so read them in a middleware:

```typescript
bridge.use(async (context, next) => {
  const response = await next();
  for (const { field, message } of response.metadata.warnings ?? []) {
    console.warn(field, message);
  }
  return response;
});
```

In a stream, they are in the `metadata` of the `start` chunk.

### Fields of One Provider

Some fields mean something only to the provider whose format the client speaks. They reach that provider, and any other one gives a warning:

| Client | Backend | Fields |
|--------|---------|--------|
| OpenAI | `OpenAIBackendAdapter` | `metadata`, `parallel_tool_calls`, `prompt_cache_key`, `prompt_cache_retention`, `reasoning_effort`, `safety_identifier`, `service_tier`, `store`, `verbosity`, `strict` of a tool, `detail` of an image |
| OpenAI | `MistralBackendAdapter` | `reasoning_effort`, [as a value that the model takes](/packages/backend#mistral) |
| Anthropic | `AnthropicBackendAdapter` | `container`, `disable_parallel_tool_use`, `inference_geo`, `output_config`, `service_tier`, `metadata.user_id`, `strict`, `defer_loading` and `allowed_callers` of a tool, [some tools](#tools-that-anthropic-defines) |
| Anthropic | `AWSBedrockBackendAdapter`, for Claude | `effort` of `output_config` |

The schema in Anthropic's `output_config.format` goes to every provider, as `response_format` of OpenAI does. OpenAI's [regional hosts](https://developers.openai.com/api/docs/guides/data-residency), such as `eu.api.openai.com`, are the provider's too. With another `baseURL` than those, a backend does not send these fields, as other servers may refuse them and should not get to know the user. For a proxy to the provider, set the option `clientFields: true` of the backend.

Fields that change the answer in a way that the IR has no place for, such as `n` and `logprobs`, are never sent.

### Tools That Anthropic Defines

Claude knows some tools by their `type` alone. The adapters pass these on, unchanged and in any dated version:

- **Your own program runs** `bash_*`, `text_editor_*`, `memory_*`, `computer_*`, `computer_toolset_*` and `browser_toolset_*`. Calls of a toolset have a `toolset_name`, which your program has to repeat in the result.
- **Anthropic runs** `web_search_*`, `web_fetch_*`, `code_execution_*`, `tool_search_tool_regex` and `tool_search_tool_bm25`. See [below](#tools-that-anthropic-runs).

Any other, such as the advisor, is left out with a warning.

```typescript
const response = await bridge.chat({
  model: 'your-model',
  max_tokens: 1024,
  tools: [{ type: 'bash_20250124', name: 'bash' }],
  messages: [{ role: 'user', content: 'Which files are here?' }],
});
```

- They reach only the Anthropic backend with Anthropic's own address, or with `clientFields: true`. Any other backend leaves them out, with a warning.
- Some versions need a beta header. Set it in the `headers` option of the backend: a backend does not take `anthropic-beta` from a client.

Middleware finds these tools in `request.parameters.custom.anthropic.tools`, a list of `{ index, tool }` with the place of each in the client's list. They are not in `request.tools`, so middleware that allows only some tools, or none, has to look at both. This one removes all tools:

```typescript
bridge.use((context, next) => {
  const { parameters } = context.request;
  const { tools: _, ...anthropic } = (parameters?.custom?.anthropic ?? {}) as { tools?: unknown };
  context.request = {
    ...context.request,
    tools: undefined,
    toolChoice: undefined,
    parameters: { ...parameters, custom: { ...parameters?.custom, anthropic } },
  };
  return next();
});
```

#### Tools That Anthropic Runs

```typescript
const messages = [{ role: 'user', content: 'What is new in Node.js?' }];
const request = {
  model: 'your-model',
  max_tokens: 1024,
  tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
  messages,
};
let response = await bridge.chat(request);
for (let i = 0; i < 5 && response.stop_reason === 'pause_turn'; i++) {
  messages.push({ role: 'assistant', content: response.content });
  response = await bridge.chat(request);
}
```

An Anthropic client gets the calls (`server_tool_use`), the results (such as `web_search_tool_result`), citations, `container`, `stop_reason: 'pause_turn'` and `usage.server_tool_use` as the API sends them, in streams too. Send the content of the answer back unchanged, as the API requires.

- **Clients of other formats** get only the text of the answer. In the IR, the calls and results are in `metadata.anthropic.serverTools` of the message, next to Claude's thinking, and `pause_turn` is the finish reason `stop` with `metadata.anthropic.stop_reason`. A loop of this library, such as `runTools()`, does not go on after it by itself, and does not send the `container` back.
- **Other providers** get the calls and results of earlier messages as JSON text, without what only Anthropic can read. This is for messages from an Anthropic client.
- **Middleware for the request** finds them as a text with the original in `providerMetadata.anthropic.block`. Change both with `mapContentText()`. If only the text is changed, the original is not sent, and the API refuses a call without its result. The same happens when `mapContentText()` has to change something that the API needs as it is, such as an id. Middleware that looks at the text of an answer does not see results.
- **Costs:** Anthropic bills some of these tools by use, for example each web search. Cost tracking counts only tokens.
- **Servers** leave these tools out by default, with `container` and `container_upload`, as they run on your key, and the files of a container belong to your whole workspace. The same goes for:
  - files by `file_id`
  - `inference_geo` and `service_tier` of Anthropic
  - `store: true`, `metadata`, `service_tier` and `prompt_cache_retention` of OpenAI
  - every other field in `parameters.custom` that is not known to be harmless, such as `provider` of OpenRouter and `n` of AI21. That includes your own fields
  - `backend` and `capabilityRequirements` in `metadata.custom`, by which a router picks the backend
  - `provider`, `trace`, `session_id` and `keep_alive` on the decision routes of the proxy

  The HTTP and WebSocket handlers also leave out `metadata.principal`, which says who the caller is, with every setting. Set it with `bridge.chat(request, { principal })`, or use `scopeKey` of the caching middleware.

  With `GenericFrontendAdapter`, a client sends the IR itself. Do not rely on anything in it that only your server can know, such as the `trust` of a message, `warnings`, or `metadata.custom` in a `customRouter`.

  To set such a field for all requests, use a middleware; it runs after this. To let your clients use all of it, set `providerTools: true` in the options of the HTTP handler, the WebSocket handler or `createChatHandler()`, or start the proxy with `--provider-tools`. If you call a bridge with requests of others yourself, use `bridge.chat(request, { providerTools: false })`.

## See Also

- [Backend Adapters](/packages/backend) - Available backend providers
- [IR Format](/guides/architecture/ir-format) - Intermediate representation details
- [Core Package](/packages/core) - Bridge and Router documentation
- [Tutorial: Simple Bridge](/tutorials/beginner/simple-bridge) - Step-by-step guide
