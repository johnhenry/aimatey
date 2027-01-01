/**
 * Streaming Example
 *
 * Shows how to use streaming responses with aimatey.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter, isOpenAIStreamError } from '@johnhenry/aimatey-frontend';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';

async function main() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    })
  );

  console.log('Streaming response:');
  console.log('---');

  // Request with streaming enabled
  const stream = await bridge.chatStream({
    model: 'gpt-6.2-sol',
    messages: [
      {
        role: 'user',
        content: 'Write a haiku about coding.',
      },
    ],
    stream: true,
  });

  // Process stream chunks
  for await (const chunk of stream) {
    if (isOpenAIStreamError(chunk)) {
      throw new Error(chunk.error.message);
    }
    process.stdout.write(chunk.choices[0]?.delta.content ?? '');
  }

  console.log('\n---');
  console.log('Stream complete!');
}

main().catch(console.error);
