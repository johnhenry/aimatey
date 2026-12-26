/**
 * Hono Server Example
 *
 * Create a lightweight HTTP server using Hono and aimatey.
 */

import { Hono } from 'hono';
import { HonoMiddleware } from '@johnhenry/aimatey-http/hono';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';

const app = new Hono();

// Create bridge
const bridge = new Bridge(
  new OpenAIFrontendAdapter(),
  new AnthropicBackendAdapter({
    apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
  })
);

// Health check
app.get('/health', (c) => {
  return c.json({ status: 'ok', service: '@johnhenry/aimatey' });
});

// AI chat endpoint
app.post(
  '/v1/chat/completions',
  HonoMiddleware(bridge, {
    // Web pages of other origins that may use the server. Default: none
    cors: { origin: ['http://localhost:5173'] },
    streaming: true,
  })
);

const PORT = Number(process.env.PORT) || 3000;

console.log(`Server running on http://localhost:${PORT}`);
console.log(`Try: POST http://localhost:${PORT}/v1/chat/completions`);

export default {
  port: PORT,
  fetch: app.fetch,
};
