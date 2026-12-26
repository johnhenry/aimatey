# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Note:** All 23 publishable packages in this monorepo moved into the `@johnhenry` npm scope
> and restarted their version numbers at `0.0.0`. Each package's own CHANGELOG.md and readme.md
> record its prior unscoped name and last published version. Entries below this note continue to
> use the package names that were accurate at the time they were written.

## [Unreleased]

### Added
- New package `simulation` (`@johnhenry/aimatey-simulation`): runs many agents over one
  `aimatey-interactions` engine. A virtual clock, declarative model-free routines, and a seeded
  scheduler that hands out model turns through an injected callback within per-tick,
  per-agent-per-day and total budgets, with a no-starvation ordering. Same seed and same turn
  behaviour give a byte-identical event log. Calls no model; depends only on `aimatey-interactions`.
  See `packages/simulation/readme.md`
- New package `interactions` (`@johnhenry/aimatey-interactions`): a deterministic interaction engine
  with no model calls and no dependencies. Agents choose from a declared catalog of interactions
  with bounded parameters; a validator checks each proposal and an append-only event log replays to
  the same world byte for byte. Includes an availability resolver shaped for `choice` / `score`
  decision questions, a belief store kept apart from authoritative facts, and a village fixture.
  See `packages/interactions/readme.md`
- `interactions`: `takeTurn`, the model-driven turn (resolve, assemble a trusted and an untrusted
  context block, decide through a caller-supplied `decide()`, validate and commit with a bounded
  retry and a safe fallback, optional voice). Adds claim extraction into beliefs
  (`defineHearInteraction`), a bounded `token` metadata kind for model ids, `offMenu` interactions
  and an `onError` hook for catalog functions that throw. A turn takes several perceptions, can be
  listen-only, and reports `modelAttempted` apart from `modelUsed`; one heard statement cannot reach
  a 0.5 gate (default claim weight 0.4, #291). Still no dependencies
- `tool-protocols`: optional `fuelUsed` on `CodeRunResult`, reported by `andboxExecutor` (#253)
- New package `aimatey-models` (`@johnhenry/aimatey-models`): a data-only model catalog (status with dates
  and successor, recommended defaults, capabilities, context limits, pricing with `pricingAsOf`) with
  `mergeLiveModels`, `successorOf` and `isDeprecated`, a generator, staleness checks, and a weekly
  GitHub Action that opens a refresh PR. See `packages/aimatey-models/readme.md`
- Structured/schema-constrained output: `responseFormat` on `IRChatRequest`, with native
  mapping for OpenAI/Anthropic/Gemini and best-effort prompt-injection fallback for every
  other backend
- New package `aimatey-mcp`: MCP (Model Context Protocol) tool-calling via an injectable
  `McpClientLike` client (no hard dependency on any MCP SDK) - see `packages/mcp/readme.md`
- Five new backend provider adapters: Inception Labs (Mercury), Moonshot AI (Kimi), SambaNova,
  GitHub Models (free via any GitHub account), and DashScope / Alibaba Cloud Model Studio (Qwen)
- Default model bumps across several adapters (OpenAI, Anthropic, Gemini, xAI, Moonshot,
  OpenRouter) to their current-generation flagships
- `native-laya`: opt-in `stateFormat: 'prose'` and `onOverBudget: 'reject'` on both Laya backends, and
  `stateToProse`. The defaults are unchanged. Prose makes Laya follow planted instructions more
  often; see `packages/native-laya/readme.md` (#284)
- `aimatey-types`: optional `trust` label on `IRMessage` (`'user' | 'tool' | 'third-party'`). The
  `text` and `code` tool protocols set `'tool'` on the messages they send back. No adapter sends the
  label to a provider (#275)

### Deprecated
- `backend`: `GitHubModelsBackendAdapter` and its `github-models` subpath. GitHub retired GitHub Models
  on 2026-07-30; the first request prints a warning and the adapter goes in the next major (#203)

### Fixed
- `native-laya`: the `@receptron/laya` peer range accepts 0.2.x (`^0.1.2 || ^0.2.0`). With the old
  range, `npm install` beside `@receptron/laya@0.2.0` stopped with a peer conflict (#284)
- `aimatey-utils`: the model registry prices `o3-mini` and `claude-opus-4-6`, which had no entry and
  returned no price (#194)
- `tool-protocols`: the on-demand prompt shows how to call a tool whose name is not a JavaScript
  identifier (#246)
- `aimatey-models` (repository only): an offline `npm run generate` replays the last live inputs from
  `data/live-snapshot.json` instead of dropping them, and `--check` compares exactly (#235)
- CJS packaging: every package now writes a `dist/cjs/package.json` marker
  (`{"type":"commonjs"}`) after build, fixing `require()` resolution that broke under
  each package's root `"type":"module"`
- Anthropic: omit `temperature`/`top_p`/`top_k` for Claude Opus 4.7+/Sonnet 5, which return
  HTTP 400 if these sampling params are set to non-default values

### Changed
- **BREAKING**: Renamed package `ai.matey.http-core` (never published on npm) to `ai.matey.http.core` for naming consistency with other multi-word packages. Its name is now `@johnhenry/aimatey-http-core`
- Removed deprecated root-level `src/` directory (all code now in `packages/`)
- Added explicit `implements BackendAdapter` interface declarations to Groq, DeepSeek, LMStudio, and NVIDIA backend adapters for consistency

### Improved
- Enhanced documentation for streaming utilities:
  - `streaming-modes.ts`: Clarified purpose for delta/accumulated mode conversion
  - `streaming.ts`: Clarified purpose for general stream operations
  - Added usage examples to both modules showing when to use each

### Migration Guide

#### Package Rename: ai.matey.http-core → ai.matey.http.core → @johnhenry/aimatey-http-core

Update your imports:

```typescript
// Before:
import { CoreHTTPHandler } from 'ai.matey.http.core';

// After:
import { CoreHTTPHandler } from '@johnhenry/aimatey-http-core';
```

If you have this package in your `package.json`, update the dependency name:

```json
{
  "dependencies": {
    "@johnhenry/aimatey-http-core": "^0.7.0"
  }
}
```

The other packages with a name of several words follow the same pattern:
- `@johnhenry/aimatey-react-core`
- `@johnhenry/aimatey-react-hooks`
- `@johnhenry/aimatey-native-model-runner`
- etc.

### Internal Changes
- All backend adapters now explicitly declare interface implementation for better IDE support and type checking
- Consolidated package structure cleanup complete

## [1.0.0] - 2025-11-29

### Added
- Initial release of consolidated monorepo with 21 packages
- 24 backend provider adapters (OpenAI, Anthropic, Gemini, Mistral, Cohere, Groq, Ollama, and more)
- 7 frontend request adapters
- 10 middleware types (logging, caching, retry, telemetry, etc.)
- 6 HTTP framework integrations (Express, Fastify, Hono, Koa, Node.js, Deno)
- React hooks and components for chat interfaces
- SDK wrappers for OpenAI and Anthropic compatibility
- CLI tools for proxying and format conversion
- Universal IR (Intermediate Representation) format for provider-agnostic AI interactions

[Unreleased]: https://github.com/johnhenry/aimatey/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/johnhenry/aimatey/releases/tag/v1.0.0
