/**
 * Logging Middleware Example
 *
 * Shows how to add logging to track requests and responses.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
import { createLoggingMiddleware } from '@johnhenry/aimatey-middleware';

async function main() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    })
  );

  // Add logging middleware
  bridge.use(
    createLoggingMiddleware({
      level: 'info',
      logRequests: true,
      logResponses: true,
      logErrors: true,
      sanitize: true, // Replace API keys and tokens with [REDACTED] (the default)
    })
  );

  console.log('Making request with logging...\n');

  const response = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [
      {
        role: 'user',
        content: 'What are the three laws of robotics?',
      },
    ],
  });

  console.log('\nFinal response:', response.choices[0].message.content);
}

main().catch(console.error);
