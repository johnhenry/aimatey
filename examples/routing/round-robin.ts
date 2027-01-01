/**
 * Round-Robin Router Example
 *
 * Shows how to distribute requests across multiple backends.
 */

import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { GeminiBackendAdapter } from '@johnhenry/aimatey-backend/gemini';

async function main() {
  // Create router and register the backends under a name
  const router = new Router({
    routingStrategy: 'round-robin', // Cycle through backends
    fallbackStrategy: 'sequential', // Try the next backend on failure
  })
    .register('anthropic', new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    }))
    .register('openai', new OpenAIBackendAdapter({
      apiKey: process.env.OPENAI_API_KEY || 'sk-...',
    }))
    .register('gemini', new GeminiBackendAdapter({
      apiKey: process.env.GEMINI_API_KEY || 'AIza...',
    }));

  // Create bridge with router backend and frontend adapter
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    router
  );

  // Make multiple requests - they'll be distributed across backends
  for (let i = 1; i <= 5; i++) {
    console.log(`\nRequest ${i}:`);

    const response = await bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: `Count to ${i}`,
        },
      ],
    });

    console.log('Response:', response.choices[0].message.content);
  }
}

main().catch(console.error);
