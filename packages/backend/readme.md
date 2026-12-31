# @johnhenry/aimatey-backend

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-backend.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-backend)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-backend.svg)](LICENSE)

> **Note:** Previously published as `ai.matey.backend@0.9.0`.

Server-side backend provider adapters for Aimatey - Universal AI Adapter System.

Part of the [aimatey](https://github.com/johnhenry/aimatey) monorepo.

## Installation

```bash
npm install @johnhenry/aimatey-backend
```

## Included Providers

This package includes adapters for **30 chat providers**, plus 1 typed-decision provider:

### Commercial APIs
- **OpenAI** - GPT-5.6 family
- **Anthropic** - Claude Sonnet 5, Claude Opus 4.7+
- **Google Gemini** - Gemini 3.6 Flash and other current-generation Gemini models
- **Mistral AI** - Mistral Large, Medium, Small
- **Cohere** - Command, Command-Light, Command-R
- **xAI** - Grok models
- **AI21 Labs** - Jurassic models
- **Moonshot AI** - Kimi models with long-context support (up to 128K)
- **Inception Labs** - Deprecated. Inception's API stops serving requests after 2026-12-28 ([notice](https://docs.inceptionlabs.ai/support/wind-down)); the adapter prints a warning on its first request, and will be removed in the next major version. Use another provider
- **Alibaba Cloud Model Studio (DashScope)** - Qwen model family, OpenAI-compatible mode

### Cloud Providers
- **AWS Bedrock** - Amazon's managed AI service
- **Azure OpenAI** - Microsoft's OpenAI deployment
- **Cloudflare Workers AI** - Edge AI deployment

### Fast Inference
- **Groq** - Ultra-fast LLaMA, Mixtral inference
- **Fireworks AI** - Fast inference platform
- **Together AI** - Open model hosting
- **Anyscale** - Deprecated. Anyscale removed its shared API on 2024-08-01; the adapter prints a warning on its first request, and will be removed in the next major version. For a model that you deployed at Anyscale, use the OpenAI adapter with its `baseURL`
- **DeepInfra** - High-performance inference
- **Cerebras** - AI supercomputer inference
- **SambaNova** - High-throughput RDU-accelerated inference

### Aggregators
- **OpenRouter** - Multi-provider routing and fallback
- **Perplexity** - Search-augmented models
- **GitHub Models** - Deprecated. GitHub retired the service on 2026-07-30 (see [GitHub Models](https://docs.github.com/en/github-models)); the adapter will not reach a live service, prints a warning on its first request, and will be removed in the next major version

### Specialized
- **Replicate** - ML model deployment
- **NVIDIA NIM** - NVIDIA inference microservices. The hosted API is for development and tests; production needs an [NVIDIA AI Enterprise](https://docs.api.nvidia.com/nim/docs/product) licence
- **Hugging Face** - Open model inference
- **DeepSeek** - Research models

### Local/Development
- **Ollama** - Local model hosting; tool calling via `/api/chat` `tools` / `tool_calls` (needs a tool-capable model; `toolChoice: 'none'` withholds tools, `'required'`/forced names warn `parameter-unsupported`; streamed tool calls arrive whole, not as fragments)
- **LM Studio** - Local desktop inference
- **OmniRoute** - Self-hosted gateway fronting 290+ providers (90+ free), no API key required by default

### Embeddings

`embed()` of `NVIDIABackendAdapter` uses `nvidia/nemotron-3.5-embed-1b` by default, which NVIDIA
does not list as a free endpoint. NVIDIA's models tell a
query from a passage, so set `inputType: 'query'` for a search query. Anything else is sent as a passage.
If you name another model and no `inputType`, NVIDIA's `input_type` is not sent.

If nothing says what a text is for, the response has a warning in `metadata.warnings`.

LM Studio and Together need `parameters.model`. A router that comes to one of them without it throws
the `ValidationError` and does not ask the next backend.

DeepSeek, Groq, Inception, Moonshot and SambaCloud have no embeddings, so the bridge and the router do
not use them. If a server of your own at `baseURL` has some, call `adapter.embed()` and name its model.

### Typed-Decision Models

Not chat: given a state and typed questions (`choice`/`score`/`noul`), these
answer with calibrated probabilities in a single forward pass -- see
`decide()` on `BackendAdapter` and `Bridge.decide()`, not `execute()`/
`chat()`. A backend in this category implements only `metadata` and
`decide()`; `fromIR`/`toIR`/`execute`/`executeStream` are all optional
precisely so it isn't forced to fake a chat capability it doesn't have.

- **TypeSafe (Jev)** - "System One" typed decisions, 70-500ms latency, input-token-only pricing
- **Ollama** - `decide()` on the same `OllamaBackendAdapter` that chats: `POST /v1/systemone` (Ollama 0.35+) against `nimble`, `tev1`, and other decision models; base64 `images`, `parameters.custom.keepAlive`; `listModels()` marks decision models with `metadata.kind: 'decision'`
- **SystemOne (generic)** - `SystemOneBackendAdapter`, decision-only, for any server that speaks System One: self-hosted Kev, Strands Decider, `laya[serve]` and Nimble servers, Vercel AI Gateway (`baseURL: 'https://ai-gateway.vercel.sh/typesafe/v1'`), OpenRouter, Cloudflare Clef. Pick a wire `dialect` (`'systemone'` default, `'openrouter'`, `'vercel-evaluate'`, and `'cloudflare'`)
- **Cloudflare (Clef)** - `CloudflareBackendAdapter.decide()` against Workers AI `POST .../accounts/<id>/ai/run/@cf/cloudflare/{clef,clef-flash}` (derived from `accountId` / an `/ai/v1` `baseURL`; default `clef-flash`; `@cf/cloudflare/clef` aliases accepted, other models rejected). Response is unwrapped from Workers AI's `result` envelope
- **OpenRouter** - `OpenRouterBackendAdapter.decide()` against `/api/alpha/decisions` (derived from `baseURL`; `decisionsEndpoint: 'systemone'` falls back to `/api/v1/systemone`). Routes to Jev, Kev and others; `parameters.custom.provider` / `trace` / `session_id` / `user` pass through; the response carries `id`, `provider` and `usage.cost`
- **OpenAI** - `OpenAIBackendAdapter.decide()` against `<baseURL>/decisions` (OpenAI's Decisions API, preview; model `gpt-6-luna`). Not System One: `input` + a `questions` array of `choice` / `predicate` / `score`, answers matched by `name`, probabilities as `{ value, probability }` arrays. Active on api.openai.com or with `decisions: true`; the OpenAI-compatible adapters (Groq, LM Studio, OmniRoute, ...) leave it off. Images go as `data:` URLs (a `url` source throws); an object `state` is sent as JSON text. The API enforces 2 to 255 choices, 2 to 10 levels, 200 questions
- **Perplexity** - `PerplexityBackendAdapter.decide()` against `<baseURL>/v1/decisions` with `pplx-decider-v1-27b` (default) and images (field name and encoding unverified)
- **Inception (Mercury Decide)** - Deprecated, see above. `InceptionBackendAdapter.decide()`; the native endpoint is unverified, so it assumes `<baseURL>/systemone`
- **Together AI (Tev1)** - `TogetherAIBackendAdapter.decide()` for `together/Tev1-4B-experimental` and `together/Tev1-0.8B-experimental`. Not System One: each question is one chat-completions call and the model answers a single letter A-X, so a request makes one call per question (4 at a time by default; `parameters.custom.concurrency`). Native for `choice` only, with **2 to 24 options** (more throws), no images, $0.042 per 1M input tokens. `noul` and `score` are emulated on the same protocol with neutral option keys and each such answer carries a warning (`decisionsEmulatedTypes: ['noul', 'score']`). `probabilities` come from the first token's `top_logprobs` (softmax over the valid letters; letters outside the top 24 get 0) and `confidence` is `1 - H(p) / ln(n)`; if Together returns no logprobs the answer has neither, plus a warning.

**Not tested against the real service yet:** `decide()` of TypeSafe, OpenRouter, Perplexity, Inception and Together AI. Cloudflare, OpenAI and Ollama were tested. See [#166](https://github.com/johnhenry/aimatey/issues/166).

| Backend | Endpoint | Types | Images | Limits |
|---------|----------|-------|--------|--------|
| Cloudflare | `/ai/run/@cf/cloudflare/{clef,clef-flash}` | choice, score, noul | yes, 4 max (data URLs) | 64 questions, 255 options, 10 levels, 64k state tokens |
| OpenRouter | `/api/alpha/decisions` | choice, score, noul | no | Jev's: 255 options, 10 levels, 32k state tokens |
| OpenAI | `/v1/decisions` (own shape, not System One) | choice, score, noul (`predicate`) | yes (`data:` URLs only) | 200 questions, 255 options, 10 levels (verified live) |
| Perplexity | `/v1/decisions` | choice, score, noul | yes (unverified encoding) | undeclared |
| Inception (deprecated) | `/systemone` (unverified) | choice, score, noul | no | undeclared |
| Together AI (Tev1) | chat-completions letter protocol (not System One) | choice native; noul/score emulated | no | 2-24 options |

```typescript
import { SystemOneBackendAdapter } from '@johnhenry/aimatey-backend';

const backend = new SystemOneBackendAdapter({
  baseURL: 'http://localhost:11434/v1', // any System One server
  defaultModel: 'tev1:0.8b',
  decisionImages: true,
});
```

All of these share one request builder / response parser
(`buildSystemOneRequest`, `parseSystemOneResponse`, `postSystemOne`,
`decideViaSystemOne`, and the `SYSTEMONE_DIALECTS` table), exported for
adapters that need the same wire format.

Decision backends describe themselves through `capabilities`:
`decisionModels`, `decisionTypes` (which of `choice`/`score`/`noul` they
answer), `decisionImages`, and `decisionLimits` (`maxQuestions`,
`maxChoiceOptions`, `maxScoreLevels`, `maxStateTokens`, `maxImages`). The
TypeSafe adapter declares all three types, 255 options, 10 score levels,
32,000 state tokens and no images (images on a request are dropped with a
`capability-unsupported` warning). A response carries `usage.inputTokens`,
`usage.outputTokens` and `usage.cost`, plus `id`/`provider` when known, and
the adapter throws if the provider leaves a question unanswered. Use
`validateDecisionResponse()` from `@johnhenry/aimatey-utils` to check any
decision response against its request.

For browser-compatible adapters (Chrome AI, Function, Mock), see [`@johnhenry/aimatey-backend-browser`](../backend-browser).

## Usage

```typescript
import { OpenAIBackendAdapter, AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';

// Create an OpenAI backend
const openaiBackend = new OpenAIBackendAdapter({
  apiKey: process.env.OPENAI_API_KEY,
});

// Create an Anthropic backend
const anthropicBackend = new AnthropicBackendAdapter({
  apiKey: process.env.ANTHROPIC_API_KEY,
});
```

## Subpath Imports

You can also import specific providers directly:

```typescript
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
```

## Structured Output

Set `responseFormat` on an `IRChatRequest` to get schema-constrained JSON output. OpenAI,
Anthropic, and Gemini map it to their native structured-output mechanisms
(`response_format`/`output_config`/`responseSchema`); every other backend falls back to prompt
injection + best-effort JSON extraction. See
[`docs/IR-FORMAT.md`](../../docs/IR-FORMAT.md#structured-output) for the full support matrix and
a request/response example.

## Anthropic Sampling Parameters

Claude models have [limits on sampling parameters](https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration#sampling-parameters)
and answer HTTP 400 outside them. `AnthropicBackendAdapter` and `AWSBedrockBackendAdapter` read
the version from the model id and leave out what the model rejects:

- **Claude 4.7 and later, Claude Mythos Preview:** `temperature`, `top_p` and `top_k` are not sent.
- **Claude Opus 4.1, Claude 4.5 and 4.6:** when both `temperature` and `top_p` are set, only `temperature` is sent.

Each time, a `parameter-unsupported` warning is added to `metadata.warnings` of the response, or
of the `start` chunk of a stream. An id without a version in it, such as a Bedrock application
inference profile ARN, is not recognised, and the parameters are sent as they are.

## Anthropic Thinking

The answers of Claude can have thinking, which the API wants back in the next request. The adapter keeps it in `metadata.anthropic` of the message, so keep the whole message in a history, not only its text. Set it up with `parameters.custom.thinking`, or `thinking` in a request of the Anthropic format.

On newer models, thinking is [bound to what came before it](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks): the system prompt, the tools and all earlier messages. The API can answer 400 when any of it changed. So the adapter records what each answer was made with, and leaves out thinking that no longer fits, with a `content-redacted` warning. Claude goes on without that reasoning, which can cost quality and output tokens, and the prompt cache starts anew. To avoid it:

- Keep the system prompt and the tools the same in a conversation. A `systemPrompt` function with the time in it changes them each time, so thinking is never sent back.
- Limit a history rarely and in large steps. When `historyLimit` of `createChat()` or `maxHistorySize` of the history middleware is reached, each new turn cuts again.

A client of the Anthropic format keeps its own history. Its thinking is sent as it is, and it gets the error of the API when it changed something. The one exception is a system message after the start: the adapter moves it to `system`, so the thinking before it is left out.

The PII, sanitizing and transform middleware do not look at thinking. It can repeat a text that they removed, also in the encrypted part, which nobody but Claude can read. To be sure, delete `metadata.anthropic` of the messages after such a text.

## Anthropic Prompt Caching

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

`usage.promptTokens` is all input. `usage.details` has the part that was read from the cache (`cache_read_input_tokens`) and written to it (`cache_creation_input_tokens`). When both are 0, nothing was cached. The Gemini backend and those with OpenAI's format have the same two fields when the provider names the numbers. The cost tracking middleware reads them. The frontends for OpenAI, Mistral and Gemini give them in the field of their format, such as `prompt_tokens_details.cached_tokens`; the totals of `createChat()` and `runTools()` add them up.

The adapter adds no marks, and does not count them: the API limits their number. When it has to leave out a mark, or to move it, there is a `parameter-unsupported` warning. Other backends ignore the marks, also Bedrock.

## API Reference

See the TypeScript definitions for detailed API documentation.

## License

MIT - see [LICENSE](./LICENSE) for details.
