---
title: "@johnhenry/aimatey-backend"
description: "Guide to the backend adapters in @johnhenry/aimatey-backend: execute requests against cloud and local AI providers."
---

Backend adapters connect to AI provider APIs. Switch providers without changing your application code - just swap the backend adapter.

## Installation

```bash
npm install @johnhenry/aimatey-backend
```

## Overview

Backend adapters translate aimatey's Intermediate Representation (IR) into provider-specific API calls. This allows you to switch AI providers without changing your application code.

**Supported Providers (24+):**
- OpenAI (GPT-6 Astra, GPT-5.6 family)
- Anthropic (Claude Fable 5.1, Opus 5, Haiku 4.5)
- Google (Gemini 1.5 Pro, Flash)
- Groq (Llama 3, Mixtral)
- DeepSeek (V3, Chat)
- Ollama (Local models)
- Cohere, Mistral, Perplexity, Together AI, and more!

## Quick Start

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';

const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new AnthropicBackendAdapter({
    apiKey: process.env.ANTHROPIC_API_KEY
  })
);

// Write in OpenAI format, execute with Claude
const response = await bridge.chat({
  model: 'gpt-4',
  messages: [{ role: 'user', content: 'Hello!' }]
});
```

## OpenAI Backend

Use OpenAI's GPT models.

### Installation

```typescript
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
```

### Configuration

```typescript
const backend = new OpenAIBackendAdapter({
  apiKey: process.env.OPENAI_API_KEY,   // Required
  baseURL: 'https://api.openai.com/v1', // Optional
  timeout: 60000,                       // Optional (default: no limit), see "Set Timeouts"
  defaultModel: 'gpt-6-astra',          // Optional
  headers: { 'OpenAI-Organization': 'org-xxx' }, // Optional; there is no `organization` field
});
```

All backend adapters take the same [`BackendAdapterConfig`](https://github.com/johnhenry/aimatey/blob/main/packages/aimatey-types/src/adapters.ts):
`apiKey` (required), `baseURL`, `timeout`, `debug`, `headers`,
`custom`, `browserMode`, `defaultModel`, `models`. Provider-specific options that
are not in that list go in `custom` or `headers`. `maxRetries` has no effect and is deprecated: use
the [retry middleware](/packages/middleware/).

### Available Models

`DEFAULT_OPENAI_MODELS` has the OpenAI models of the model catalog (`@johnhenry/aimatey-models`), without the retired ones. The lists that Gemini, Mistral, Cohere and AI21 fall back to when `listModels()` cannot reach the provider come from the catalog too.

### Features

- ✅ Chat completions
- ✅ Streaming
- ✅ Function calling
- ✅ Vision
- ✅ JSON mode
- ✅ Seed for reproducibility

Pricing changes often enough that a static table here goes stale fast (this
page's previous one did) — check [OpenAI's own pricing page](https://openai.com/api/pricing/)
for current per-model rates, or call `backend.estimateCost(request)`, which
prices against the same model registry the adapter itself uses. It returns
`null` for a model without a known price, on most providers.

## Anthropic Backend

Use Anthropic's Claude models.

### Installation

```typescript
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
```

### Configuration

```typescript
const backend = new AnthropicBackendAdapter({
  apiKey: process.env.ANTHROPIC_API_KEY, // Required
  baseURL: 'https://api.anthropic.com', // Optional
  timeout: 60000 // Optional
});
```

### Available Models

`DEFAULT_ANTHROPIC_MODELS` is the list `listModels()` falls back to when Anthropic's models API cannot be reached (refreshed 2026-12-24):

| Model | ID | Context / max output |
| --- | --- | --- |
| Claude Fable 5.2 | `claude-fable-5-2` | 1M / 128K |
| Claude Opus 5.6 | `claude-opus-5-6` | 1M / 128K |
| Claude Sonnet 5.6 | `claude-sonnet-5-6` | 1M / 128K |
| Claude Haiku 5.5 | `claude-haiku-5-5` | 1M / 128K |

It also has older models that Anthropic still serves: `claude-fable-5-1`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5`, `claude-opus-5`, `claude-sonnet-5`, `claude-opus-4-8`, `claude-haiku-4-5-20251001` and `claude-opus-4-5-20251101` (retires 2027-01-22).

When a request names no model and the adapter has no `defaultModel`, the adapter uses `claude-haiku-4-5-20251001`. To pick a current model, use `recommendedModel('anthropic')` from `@johnhenry/aimatey-models`.

### Thinking

The answers of Claude can have thinking, which the API wants back in the next request. The adapter keeps it in `metadata.anthropic` of the message, so keep the whole message in a history, not only its text. Set it up with `parameters.custom.thinking`, or `thinking` in a request of the Anthropic format.

On newer models, thinking is [bound to what came before it](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks): the system prompt, the tools and all earlier messages. The API can answer 400 when any of it changed. So the adapter records what each answer was made with, and leaves out thinking that no longer fits, with a `content-redacted` warning. Claude goes on without that reasoning, which can cost quality and output tokens, and the prompt cache starts anew. To avoid it:

- Keep the system prompt and the tools the same in a conversation. A `systemPrompt` function with the time in it changes them each time, so thinking is never sent back.
- Limit a history rarely and in large steps. When `historyLimit` of `createChat()` or `maxHistorySize` of the history middleware is reached, each new turn cuts again.

A client of the Anthropic format keeps its own history. Its thinking is sent as it is, and it gets the error of the API when it changed something. The one exception is a system message after the start: the adapter moves it to `system`, so the thinking before it is left out.

The PII, sanitizing and transform middleware do not look at thinking. It can repeat a text that they removed, also in the encrypted part, which nobody but Claude can read. To be sure, delete `metadata.anthropic` of the messages after such a text.

The Bedrock backend does the same for Claude, and a conversation can go on with the other of the two. It sends `parameters.custom.thinking`, and `output_config.effort` of an Anthropic client, to Claude, and to an application inference profile, whose ARN does not name its model: such a profile of another model can refuse them. The reasoning of other models on Bedrock is not kept.

### Prompt caching

The adapter sends the marks for [prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching). A client of the Anthropic format writes `cache_control` as for the API: on a block, a tool, or the whole request. In the IR they are at these places:

| Mark on | In the IR |
| --- | --- |
| A block of a message, of the system message, or of a tool's result | `providerMetadata: { anthropic: { cache_control } }` |
| A tool | `metadata: { anthropic: { cache_control } }` |
| The whole request | `parameters.custom.cache_control` |

```typescript
const messages = [
  {
    role: 'system',
    content: [
      { type: 'text', text: 'Answer from this book.' },
      {
        type: 'text',
        text: book,
        providerMetadata: { anthropic: { cache_control: { type: 'ephemeral' } } },
      },
    ],
  },
  { role: 'user', content: 'Who is the narrator?' },
];
```

`usage.promptTokens` is all input. `usage.details` has the part that was read from the cache (`cache_read_input_tokens`) and written to it (`cache_creation_input_tokens`). When both are 0, nothing was cached. The cost tracking middleware reads them.

The adapter adds no marks, and does not count them: the API limits their number. When it has to leave out a mark, or to move it, there is a `parameter-unsupported` warning.

The Bedrock backend sends the same marks as [`cachePoint` blocks](https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html), and counts the usage the same way:

- Claude 4 and later takes them everywhere, and Amazon Nova in the system prompt and in messages. Other models get none, as they would refuse the request.
- The model is known by its id. An application inference profile has none in its ARN, so nothing is cached with one.
- A mark that is not sent gives a warning, and so does `ttl: '1h'` for a model that keeps the cache only for 5 minutes.

Other backends ignore the marks.

### Features

- ✅ Chat completions
- ✅ Streaming
- ✅ Tool use
- ✅ Vision
- ✅ Prompt caching
- ✅ 1M context window (200K on Claude Haiku 4.5 and Opus 4.5)
- ✅ System prompts

Check [Anthropic's own pricing page](https://www.anthropic.com/pricing) for
current per-model rates, or call `backend.estimateCost(request)`.

## Google Gemini Backend

Use Google's Gemini models.

### Installation

```typescript
import { GeminiBackendAdapter } from '@johnhenry/aimatey-backend/gemini';
```

### Configuration

```typescript
const backend = new GeminiBackendAdapter({
  apiKey: process.env.GEMINI_API_KEY, // Required
  baseURL: 'https://generativelanguage.googleapis.com', // Optional
});
```

### Available Models

- **Gemini 1.5 Pro**: `gemini-1.5-pro-latest` (Most capable)
- **Gemini 1.5 Flash**: `gemini-1.5-flash-latest` (Fast, efficient)
- **Gemini 1.0 Pro**: `gemini-1.0-pro` (Previous generation)

### Features

- ✅ Chat completions
- ✅ Streaming
- ✅ Function calling
- ✅ Native multi-modal (vision, audio)
- ✅ 2M token context (Pro)
- ✅ Grounding with Google Search

### Pricing (per 1M tokens)

| Model | Input | Output |
|-------|-------|--------|
| Gemini 1.5 Pro | $3.50 | $10.50 |
| Gemini 1.5 Flash | $0.35 | $1.05 |

## Groq Backend

Use Groq's ultra-fast inference.

### Installation

```typescript
import { GroqBackendAdapter } from '@johnhenry/aimatey-backend/groq';
```

### Configuration

```typescript
const backend = new GroqBackendAdapter({
  apiKey: process.env.GROQ_API_KEY // Required
});
```

### Available Models

- **Llama 3**: `llama3-70b-8192`, `llama3-8b-8192`
- **Mixtral**: `mixtral-8x7b-32768`
- **Gemma**: `gemma-7b-it`

### Features

- ✅ Chat completions
- ✅ Streaming
- ✅ **Ultra-fast** (500+ tokens/sec)
- ⚠️ Limited tool support

### Pricing

**Free tier available!** Very cost-effective for high-throughput use cases.

## DeepSeek Backend

Use DeepSeek's cost-effective models.

### Installation

```typescript
import { DeepSeekBackendAdapter } from '@johnhenry/aimatey-backend/deepseek';
```

### Configuration

```typescript
const backend = new DeepSeekBackendAdapter({
  apiKey: process.env.DEEPSEEK_API_KEY // Required
});
```

### Available Models

- **DeepSeek V3**: `deepseek-chat` (Latest)
- **DeepSeek Coder**: `deepseek-coder` (Code specialist)

### Features

- ✅ Chat completions
- ✅ Streaming
- ✅ Competitive quality
- ✅ **Very low cost**

### Pricing (per 1M tokens)

| Model | Input | Output |
|-------|-------|--------|
| DeepSeek Chat | $0.14 | $0.28 |
| DeepSeek Coder | $0.14 | $0.28 |

**Up to 95% cheaper than GPT-4!**

## Ollama Backend

Use local open-source models.

### Installation

```typescript
import { OllamaBackendAdapter } from '@johnhenry/aimatey-backend/ollama';
```

### Configuration

```typescript
const backend = new OllamaBackendAdapter({
  baseURL: 'http://localhost:11434', // Optional (default)
  timeout: 120000 // Optional (2 min for local inference)
});
```

### Available Models

Any model supported by Ollama:
- **Llama 3.2**: `llama3.2`, `llama3.2:70b`
- **Mistral**: `mistral`, `mistral-nemo`
- **Qwen**: `qwen2.5:72b`
- **Gemma**: `gemma2`
- **Phi**: `phi3`

### Features

- ✅ Chat completions
- ✅ Streaming
- ✅ **100% local** (no API costs)
- ✅ Privacy (data never leaves your machine)
- ⚠️ Slower than cloud providers
- ⚠️ Limited tool support (model-dependent)

### Setup

1. Install Ollama: https://ollama.ai
2. Pull a model: `ollama pull llama3.2`
3. Use with aimatey:

```typescript
const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new OllamaBackendAdapter()
);

const response = await bridge.chat({
  model: 'llama3.2',
  messages: [{ role: 'user', content: 'Hello!' }]
});
```

## More Providers

### Cohere

```typescript
import { CohereBackendAdapter } from '@johnhenry/aimatey-backend/cohere';

const backend = new CohereBackendAdapter({
  apiKey: process.env.COHERE_API_KEY
});
```

**Models:** `command-a-03-2025`, `command-r-plus-08-2024`, `command-r-08-2024`, `command-r7b-12-2024`

Uses the v2 Chat API with native tool calling (`tools`, `toolChoice`, streamed tool calls).

### Mistral

```typescript
import { MistralBackendAdapter } from '@johnhenry/aimatey-backend/mistral';

const backend = new MistralBackendAdapter({
  apiKey: process.env.MISTRAL_API_KEY
});
```

**Models:** `mistral-large-4-0`, `mistral-small-2603`, `mistral-5-flash`, `mistral-5-nano`

When a request names no model and the adapter has no `defaultModel`, the adapter uses `mistral-large-4-0`.

Mistral Large 4 [always thinks](https://docs.mistral.ai/inference/conversations/reasoning) before it answers, and the thinking counts as output tokens. So a short answer costs more and takes longer than with a small model, and a low `maxTokens` can end it before the text starts. To make it think less, send `parameters.custom.reasoning_effort`: `low`, `medium` or `high`, which is what Mistral uses without it. For a model that does not have to think, set `defaultModel: 'mistral-small-2603'`.

The `reasoning_effort` of an OpenAI client, such as one of `ai-matey proxy`, goes to Mistral too, as the nearest value that the model takes. A value that changed gives a `parameter-normalized` warning. A model that is not in the table does not get it.

| Model | `none` | `minimal` | `low` | `medium` | `high` | `xhigh`, `max` |
|---|---|---|---|---|---|---|
| `mistral-large-4-0` | `low` | `low` | `low` | `medium` | `high` | `high` |
| `mistral-medium-3-5`, `mistral-small-2603` | `none` | `none` | `none` | `high` | `high` | `high` |
| `zai-glm-5-3`, `zai-glm-5-3-flash` | `low` | `low` | `low` | `high` | `high` | `max` |

The thinking is not part of the answer, also not in a stream. Mistral [wants it back](https://docs.mistral.ai/inference/conversations/reasoning) in the next request, as the quality drops without it. So the adapter keeps the answer with its thinking in `metadata.mistral` of the message: keep the whole message in a history, not only its text. The thinking counts as input tokens then, which `estimateCost()` does not know. To save them, delete `metadata.mistral`.

As with Claude, thinking is only sent if the conversation is still the same: the model, the system prompt, the tools, the messages before the answer, and the answer itself. The answer also needs a text or a tool call, which one that was cut off while the model thinks does not have. Otherwise it is left out, with a `content-redacted` warning. The PII, sanitizing and transform middleware do not look at it, so it can repeat a text that they removed. A client of the OpenAI or Anthropic format does not get the thinking and cannot send it back.

### Replicate

```typescript
import { ReplicateBackendAdapter } from '@johnhenry/aimatey-backend/replicate';

const backend = new ReplicateBackendAdapter({
  apiKey: process.env.REPLICATE_API_TOKEN,
  maxWaitMs: 5 * 60_000, // Default: 60_000
});
```

The adapter creates a prediction and polls it until it has ended. After `maxWaitMs` the
request fails and the prediction is canceled. A model that is not warm is started first,
which can take minutes. If it is still starting when the time is up, the error is
`MODEL_LOADING`. That error does not open the circuit breaker of a router. So with a model that
never starts, each request waits the full `maxWaitMs` before the router tries the next backend.

### Perplexity

```typescript
import { PerplexityBackendAdapter } from '@johnhenry/aimatey-backend/perplexity';

const backend = new PerplexityBackendAdapter({
  apiKey: process.env.PERPLEXITY_API_KEY
});
```

**Models:** `llama-3.1-sonar-large`, `llama-3.1-sonar-small`

### Together AI

```typescript
import { TogetherAIBackendAdapter } from '@johnhenry/aimatey-backend/together-ai';

const backend = new TogetherAIBackendAdapter({
  apiKey: process.env.TOGETHER_API_KEY
});
```

**Models:** Wide selection of open-source models

`embed()` has no default model, because Together lists no serverless embedding model any more. Name
the model in the request, also when you set your own `baseURL`:

```typescript
await backend.embed({ ...request, parameters: { model: 'the-model-that-you-deployed' } });
```

Without one you get a `ValidationError`.

## Provider Comparison

### By Use Case

#### Best for Production
1. **OpenAI** - Most reliable, widely tested
2. **Anthropic** - Excellent quality, large context
3. **Google Gemini** - Strong multi-modal capabilities

#### Best for Cost Optimization
1. **DeepSeek** - Cheapest cloud option
2. **Ollama** - Free (local)
3. **Groq** - Generous free tier

#### Best for Speed
1. **Groq** - 500+ tokens/sec
2. **Gemini Flash** - Very fast
3. **Claude Haiku** - Fast cloud model

#### Best for Privacy
1. **Ollama** - 100% local
2. **LM Studio** - Local with GUI
3. Self-hosted options

### Feature Matrix

| Provider | Streaming | Tools | Vision | Context | Speed |
|----------|-----------|-------|--------|---------|-------|
| OpenAI | ✅ | ✅ | ✅ | 128K | Fast |
| Anthropic | ✅ | ✅ | ✅ | 200K | Fast |
| Gemini | ✅ | ✅ | ✅ | 2M | Fast |
| Groq | ✅ | ⚠️ | ❌ | 32K | **Very Fast** |
| DeepSeek | ✅ | ✅ | ❌ | 64K | Medium |
| Ollama | ✅ | ⚠️ | ⚠️ | Varies | Slow |

## Switching Providers

### Simple Switch

Change providers by only changing the backend:

```typescript
// Before: OpenAI
const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey: openaiKey })
);

// After: Anthropic (only change backend!)
const bridge = new Bridge(
  new OpenAIFrontendAdapter(), // Same frontend
  new AnthropicBackendAdapter({ apiKey: anthropicKey })
);
```

### Environment-Based

Use different providers for dev/prod:

```typescript
const backend = process.env.NODE_ENV === 'production'
  ? new AnthropicBackendAdapter({ apiKey: process.env.ANTHROPIC_API_KEY })
  : new OllamaBackendAdapter({ baseURL: 'http://localhost:11434' });

const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
```

### Multi-Provider Fallback

Use Router for automatic failover:

```typescript
import { Bridge, Router } from '@johnhenry/aimatey-core';

// A Router is a BackendAdapter, so it goes *inside* a Bridge.
const router = new Router({
  routingStrategy: 'explicit',
  defaultBackend: 'anthropic',
  fallbackStrategy: 'sequential',
});

router
  .register('anthropic', new AnthropicBackendAdapter({ apiKey: process.env.ANTHROPIC_API_KEY }))
  .register('openai', new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY }))
  .register('groq', new GroqBackendAdapter({ apiKey: process.env.GROQ_API_KEY }));

router.setFallbackChain(['openai', 'groq']);

const bridge = new Bridge(new OpenAIFrontendAdapter(), router);

// Automatically tries Anthropic, then OpenAI, then Groq
const response = await bridge.chat({
  model: 'gpt-4',
  messages: [{ role: 'user', content: 'Hello!' }]
});
```

## Cost Optimization

### Route by Complexity

```typescript
const router = new Router({
  routingStrategy: 'custom',
  // customRouter is async and returns a backend NAME (or null to fall through)
  customRouter: async (request, availableBackends) => {
    const messageLength = JSON.stringify(request.messages).length;

    const preferred =
      messageLength < 100 ? 'deepseek'   // simple queries
      : messageLength < 500 ? 'groq'     // moderate queries
      : messageLength < 2000 ? 'openai'  // complex queries
      : 'anthropic';                     // very complex queries

    return availableBackends.includes(preferred) ? preferred : (availableBackends[0] ?? null);
  },
});

router
  .register('deepseek', new DeepSeekBackendAdapter({ apiKey: process.env.DEEPSEEK_API_KEY })) // Cheap
  .register('groq', new GroqBackendAdapter({ apiKey: process.env.GROQ_API_KEY }))             // Fast
  .register('openai', new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY }))       // Powerful
  .register('anthropic', new AnthropicBackendAdapter({ apiKey: process.env.ANTHROPIC_API_KEY })); // Most capable

const bridge = new Bridge(new OpenAIFrontendAdapter(), router);
```

**Potential savings:** Up to 90% compared to always using GPT-4.

## Provider-Specific Features

### OpenAI: JSON Mode

```typescript
const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new OpenAIBackendAdapter({ apiKey })
);

const response = await bridge.chat({
  model: 'gpt-4',
  messages: [{ role: 'user', content: 'Return a user object' }],
  response_format: { type: 'json_object' }
});
```

### Anthropic: Extended Context

```typescript
const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new AnthropicBackendAdapter({ apiKey })
);

// Claude supports up to 200K tokens!
const longDocument = fs.readFileSync('long-doc.txt', 'utf-8');

const response = await bridge.chat({
  model: 'claude-haiku-4-5-20251001',
  messages: [
    { role: 'user', content: `Summarize this:\n\n${longDocument}` }
  ]
});
```

### Gemini: Grounding

```typescript
const bridge = new Bridge(
  new GeminiFrontendAdapter(),
  new GeminiBackendAdapter({ apiKey })
);

const response = await bridge.chat({
  model: 'gemini-1.5-pro',
  contents: [{ role: 'user', parts: [{ text: 'Latest AI news?' }] }],
  tools: [{ google_search_retrieval: {} }] // Enable grounding
});
```

## Best Practices

### 1. Use Environment Variables

```typescript
const backend = new AnthropicBackendAdapter({
  apiKey: process.env.ANTHROPIC_API_KEY // Don't hardcode!
});
```

### 2. Set Timeouts

```typescript
const backend = new OpenAIBackendAdapter({
  apiKey: process.env.OPENAI_API_KEY,
  timeout: 30000 // 30 seconds
});
```

`timeout` limits the whole answer of `execute()`, and a stream until its first event. After the
first event a stream may take as long as it needs. The request ends with the code
`PROVIDER_TIMEOUT`, which is retryable: a `Router` goes to the next backend. With Ollama the code is
`MODEL_LOADING` if the model was still being loaded.

Without `timeout`, or with `0`, a chat request has no limit. A long answer without streaming can
take minutes. The provider may charge for a request that was ended.

`embed()` and `decide()` do not use `timeout`. Pass a signal, which works for every request:

```typescript
await backend.embed(request, AbortSignal.timeout(5000));
```

### 3. Handle Errors

```typescript
import { AdapterError, ErrorCode } from '@johnhenry/aimatey-errors';

try {
  const response = await bridge.chat(request);
} catch (error) {
  if (!(error instanceof AdapterError)) throw error;

  if (error.code === ErrorCode.RATE_LIMIT_EXCEEDED) {
    console.log('Rate limited, waiting...');
    await sleep(1000);
  } else if (error.code === ErrorCode.INVALID_API_KEY) {
    console.error('Invalid API key');
  } else {
    console.error('Error:', error.code, error.message);
  }
}
```

### 4. Monitor Costs

```typescript
import { createCostTrackingMiddleware } from '@johnhenry/aimatey-middleware';

bridge.use(createCostTrackingMiddleware({
  dailyThreshold: 100,
  onThresholdExceeded: (cost, threshold) => {
    console.error(`Spend passed $${threshold} (last request $${cost.totalCost.toFixed(4)})`);
  }
}));
```

## See Also

- [Frontend Adapters](/packages/frontend) - Available input formats
- [Core Package](/packages/core) - Bridge and Router
- [Middleware](/packages/middleware) - Add logging, caching, etc.
- [Integration Patterns](/patterns) - Production patterns
- [Examples on GitHub](https://github.com/johnhenry/aimatey/tree/main/packages/aimatey-docs/examples/02-providers) - Provider examples
