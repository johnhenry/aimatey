/**
 * Transform Middleware Example
 *
 * Shows how to transform requests and responses.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { createTransformMiddleware, createSystemMessageInjector } from '@johnhenry/aimatey-middleware/transform';

async function main() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    })
  );

  // Add transform middleware to inject system message
  bridge.use(
    createTransformMiddleware({
      transformRequest: createSystemMessageInjector(
        'You are a pirate. Always respond in pirate speak with "Arrr" and nautical terms.'
      ),
    })
  );

  console.log('Making request with automatic system message injection...\n');

  const response = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [
      {
        role: 'user',
        content: 'Tell me about the weather today.',
      },
    ],
  });

  console.log('Response (in pirate speak!):');
  console.log(response.choices[0].message.content);
}

main().catch(console.error);
