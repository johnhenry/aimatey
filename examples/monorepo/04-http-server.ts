/**
 * HTTP Server Example - Cross-Framework Integration
 *
 * Shows how to use HTTP framework integration packages:
 * - Express middleware
 * - Core HTTP utilities
 *
 * Each framework adapter is in its own package for minimal dependencies.
 */

import express from 'express';

// Core imports
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';

// HTTP framework integration - only install what you need
import { ExpressMiddleware } from '@johnhenry/aimatey-http/express';

// Middleware
import { createLoggingMiddleware } from '@johnhenry/aimatey-middleware';

async function main() {
  const app = express();

  // Create bridge
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    })
  );

  // Add logging
  bridge.use(
    createLoggingMiddleware({
      level: 'info',
      logRequests: true,
      logResponses: true,
    })
  );

  // JSON body parser
  app.use(express.json());

  // AI chat endpoint using Express middleware
  app.post(
    '/v1/chat/completions',
    ExpressMiddleware(bridge, {
      // Web pages of other origins that may use the server. Default: none
      cors: { origin: ['http://localhost:5173'] },
      streaming: true,
    })
  );

  // Health check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: '@johnhenry/aimatey',
      packages: [
        '@johnhenry/aimatey-core',
        '@johnhenry/aimatey-frontend/openai',
        '@johnhenry/aimatey-backend/anthropic',
        '@johnhenry/aimatey-http/express',
        '@johnhenry/aimatey-http-core',
        '@johnhenry/aimatey-middleware',
      ],
    });
  });

  // List available models
  app.get('/v1/models', async (_req, res) => {
    try {
      const models = await bridge.listModels();
      res.json(models);
    } catch (error) {
      res.status(500).json({ error: 'Failed to list models' });
    }
  });

  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`
Endpoints:
  POST http://localhost:${PORT}/v1/chat/completions - Chat completions
  GET  http://localhost:${PORT}/v1/models - List models
  GET  http://localhost:${PORT}/health - Health check

Example request:
curl -X POST http://localhost:${PORT}/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer your-api-key" \\
  -d '{
    "model": "gpt-6.2-sol",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
    `);
  });
}

main().catch(console.error);
