/**
 * Fallback Router Example
 *
 * Shows automatic failover to backup backends.
 */

import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

async function main() {
  // Create router and register the backends under a name
  const router = new Router({
    defaultBackend: 'anthropic', // Try this one first
    fallbackStrategy: 'sequential', // Then the others, in order, on failure
  })
    .register('anthropic', new AnthropicBackendAdapter({
      apiKey: 'invalid-key', // Will fail
    }))
    .register('openai', new OpenAIBackendAdapter({
      apiKey: process.env.OPENAI_API_KEY || 'sk-...',
    }));

  // Create bridge with router backend and frontend adapter
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    router
  );

  console.log('Making request (will automatically fallback)...\n');

  try {
    const response = await bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: 'Explain what a fallback mechanism is.',
        },
      ],
    });

    console.log('Success! Used fallback backend.');
    console.log('Response:', response.choices[0].message.content);
  } catch (error) {
    console.error('All backends failed:', error);
  }
}

main().catch(console.error);
