/**
 * Basic Bridge Example - Monorepo Package Imports
 *
 * This example demonstrates the new monorepo package structure.
 * Each package can be imported directly for optimal bundle sizes.
 */

// New monorepo imports - import only what you need
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';

// Note: The umbrella package '@johnhenry/aimatey' only exports VERSION.
// Always import from specific packages as shown above.

async function main() {
  // Create bridge: OpenAI-compatible frontend -> Anthropic backend
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    })
  );

  // Make request using OpenAI format
  const response = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [
      {
        role: 'user',
        content: 'What is the capital of France?',
      },
    ],
  });

  console.log('Response:', response.choices[0].message.content);
}

main().catch(console.error);
