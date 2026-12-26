/**
 * Aimatey - Universal AI Adapter System
 *
 * This is the umbrella package for aimatey. In the monorepo structure,
 * you should import directly from specific packages for better tree-shaking:
 *
 * @example
 * ```typescript
 * // Import from specific packages (recommended)
 * import { Bridge, Router } from '@johnhenry/aimatey-core';
 * import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend';
 * import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
 * import type { IRChatRequest } from '@johnhenry/aimatey-types';
 *
 * // Or import specific providers with subpath exports
 * import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
 * ```
 *
 * @module
 */

// This package is intentionally minimal.
// Import from specific packages instead:
//
// Core:
//   @johnhenry/aimatey-core      - Bridge, Router, MiddlewareStack
//   @johnhenry/aimatey-types     - TypeScript type definitions
//   @johnhenry/aimatey-errors    - Error classes
//   @johnhenry/aimatey-utils     - Utility functions
//
// Backend Adapters:
//   @johnhenry/aimatey-backend   - All backend provider adapters
//   @johnhenry/aimatey-backend/openai     - OpenAI adapter
//   @johnhenry/aimatey-backend/anthropic  - Anthropic adapter
//   @johnhenry/aimatey-backend/gemini     - Google Gemini adapter
//   ... and more
//
// Frontend Adapters:
//   @johnhenry/aimatey-frontend  - All frontend adapters
//   @johnhenry/aimatey-frontend/openai    - OpenAI frontend
//   @johnhenry/aimatey-frontend/anthropic - Anthropic frontend
//   ... and more
//
// HTTP Integrations:
//   @johnhenry/aimatey-http      - All HTTP framework adapters
//   @johnhenry/aimatey-http/express  - Express.js adapter
//   @johnhenry/aimatey-http/fastify  - Fastify adapter
//   @johnhenry/aimatey-http/hono     - Hono adapter
//   @johnhenry/aimatey-http/koa      - Koa adapter
//   @johnhenry/aimatey-http/node     - Node.js HTTP adapter
//   @johnhenry/aimatey-http-core     - Framework-agnostic HTTP utilities
//
// Middleware:
//   @johnhenry/aimatey-middleware - All middleware components
//   @johnhenry/aimatey-middleware/retry    - Retry middleware
//   @johnhenry/aimatey-middleware/caching  - Caching middleware
//   @johnhenry/aimatey-middleware/logging  - Logging middleware
//   ... and more
//
// SDK Wrappers:
//   @johnhenry/aimatey-wrapper   - SDK compatibility wrappers
//   @johnhenry/aimatey-wrapper/openai    - OpenAI SDK compatibility
//   @johnhenry/aimatey-wrapper/anthropic - Anthropic SDK compatibility

// Kept equal to package.json by scripts/sync-version-constants.mjs.
export const VERSION: string = '0.1.1';
