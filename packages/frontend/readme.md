# @johnhenry/aimatey-frontend

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-frontend.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-frontend)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-frontend.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.frontend@0.4.1`.

Frontend adapters for Aimatey - Universal AI Adapter System.

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-frontend
```

## Overview

Frontend adapters convert provider-specific request formats to the Universal IR (Intermediate Representation) format used internally by Aimatey. This allows your application to accept requests in any provider's format and route them to any backend.

## Included Adapters

- **OpenAI** - OpenAI Chat Completions API format
- **Anthropic** - Anthropic Messages API format
- **Gemini** - Google Gemini API format
- **Mistral** - Mistral API format
- **Ollama** - Ollama API format
- **Chrome AI** - Chrome AI format
- **Generic** - Passthrough adapter for IR format
- **TypeSafe (Jev)** - `@typesafe-ai/sdk`-shaped typed-decision calls, translated to the Decision IR (not chat -- see `packages/backend`'s "Typed-Decision Models" section)
- **Laya** - `Router.predict()`/`Agent.system_one()`-shaped typed-decision calls, translated to the Decision IR. Pairs with `LayaBackendAdapter` in [`@johnhenry/aimatey-native-laya`](../native-laya), which runs Laya's real ONNX model in-process via `@receptron/laya` -- no hosted API, no Python service
- **Vercel AI SDK `decide()`** - `decide({ model, state, questions, providerOptions })`-shaped calls (`boolean`/`choice`/`score` questions) and `{ answers, usage, response, providerMetadata }` results, translated to the Decision IR (`VercelDecideFrontendAdapter`)
- **OpenRouter Decisions** - `/api/alpha/decisions` bodies (`provider`/`trace`/`session_id`/`user` extras travel in `parameters.custom`) and the `id`/`provider`/`usage.cost` response envelope (`OpenRouterDecisionsFrontendAdapter`)

- **OpenAI Decisions** - `/v1/decisions` bodies (`input` string or `message` items with `input_text`/`input_image` parts, a `questions` array of `choice`/`predicate`/`score`) and the `answers[]` response with `{ value, probability }` arrays and `usage` details (`OpenAIDecisionsFrontendAdapter`)

The TypeSafe adapter doubles as the shape of Ollama's `/v1/systemone` endpoint
(the same `{ state, questions }` / `{ answers, model }` bodies), so use it to
front an Ollama decision model too.

The decision adapters (TypeSafe, Laya, Vercel, OpenRouter, OpenAI) implement `FrontendAdapter` through its
`decisionToIR`/`decisionFromIR` hooks rather than the chat ones (`toIR`/
`fromIR`/`fromIRStream` are optional on `FrontendAdapter`). Drive them with
`Bridge.decideFrom(request)`: it converts the request, runs the decision
middleware and backend, and converts the answer back to the frontend's own
shape. `Bridge.chat()` on one of them throws `UNSUPPORTED_FEATURE`.
`probabilities`/`confidence` are optional on choice and score answers, and
are omitted from the converted response when the backend did not report them.

## Usage

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { VercelDecideFrontendAdapter } from '@johnhenry/aimatey-frontend';

// AI SDK decide()-shaped request in, decide()-shaped result out
const bridge = new Bridge(new VercelDecideFrontendAdapter(), decisionBackend);
const { answers } = await bridge.decideFrom({
  model: 'tev1:0.8b',
  state: 'I was billed twice, please refund me.',
  questions: { refund: { type: 'boolean', instructions: 'Wants a refund?' } },
});
// answers.refund -> { type: 'boolean', probability: 0.99 }
```


```typescript
import { OpenAIFrontendAdapter, AnthropicFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { Bridge } from '@johnhenry/aimatey-core';

// Accept OpenAI-formatted requests
const openAIFrontend = new OpenAIFrontendAdapter();

// Accept Anthropic-formatted requests
const anthropicFrontend = new AnthropicFrontendAdapter();

// Create a bridge that accepts OpenAI format
const bridge = new Bridge(openAIFrontend, yourBackend);
```

## Streams

`fromIRStream()` yields one object per event in each API's own shape; framing
them on the wire (SSE, NDJSON, a JSON array) is the transport's job, which
`@johnhenry/aimatey-http` does per API.

| Adapter | Yields | A failed stream ends with | Guard |
|---------|--------|---------------------------|-------|
| `OpenAIFrontendAdapter` | `chat.completion.chunk` objects (the first delta has `role: 'assistant'`; the `finish_reason` chunk has `usage` when known) | `{ error: { message, type, param, code } }` | `isOpenAIStreamError()` |
| `AnthropicFrontendAdapter` | Messages stream events (`message_start` ... `message_stop`) | `{ type: 'error', error: { type, message } }` | `event.type === 'error'` |
| `GeminiFrontendAdapter` | `GenerateContentResponse` objects; function calls arrive whole in the last one, with `finishReason` and `usageMetadata` | `{ error: { code, message, status } }` | `isGeminiStreamError()` |
| `OllamaFrontendAdapter` (`/api/chat`) | `/api/chat` response lines (`done: false`, then `done: true` with `done_reason` and counts) | `{ error: string }` | `isOllamaStreamError()` |
| `OllamaGenerateFrontendAdapter` (`/api/generate`) | `/api/generate` response lines (`response` text) | `{ error: string }` | `isOllamaStreamError()` |

Nothing follows an error event. These shapes are checked against the official
`openai`, `@anthropic-ai/sdk`, `@google/genai` and `ollama` SDKs in
`tests/integration/sdk-conformance/`. Writing a stream yourself:

```typescript
import { GeminiFrontendAdapter, isGeminiStreamError } from '@johnhenry/aimatey-frontend';

for await (const chunk of new GeminiFrontendAdapter().fromIRStream(irStream)) {
  res.write(`data: ${JSON.stringify(chunk)}\r\n\r\n`); // ?alt=sse framing
  if (isGeminiStreamError(chunk)) break;
}
```

The Gemini and Ollama adapters also map tools (`functionDeclarations` /
`functionCall` / `functionResponse` parts; Ollama `tools`, `tool_calls` and
`role: 'tool'` messages), images, and structured output (`responseSchema` /
`responseJsonSchema`; Ollama `format`). Request fields IR cannot express are
reported as `parameter-unsupported` warnings in `metadata.warnings`.

## Generic Adapter

The Generic adapter passes IR format directly without conversion:

```typescript
import { GenericFrontendAdapter, createGenericFrontend } from '@johnhenry/aimatey-frontend';

const frontend = createGenericFrontend();
```

## API Reference

See the TypeScript definitions for detailed API documentation.

## License

MIT - see [LICENSE](./LICENSE) for details.
