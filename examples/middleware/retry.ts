/**
 * Retry Middleware Example
 *
 * Shows how to add automatic retry logic for failed requests.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend';
import {
  createRetryMiddleware,
  isNetworkError,
  isRateLimitError,
} from '@johnhenry/aimatey-middleware';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function main() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    })
  );

  // Add retry middleware with custom configuration
  bridge.use(
    createRetryMiddleware({
      maxAttempts: 3,
      initialDelay: 1000,
      maxDelay: 10000,
      backoffMultiplier: 2,
      shouldRetry: (error, attempt) => {
        console.log(`Attempt ${attempt} failed:`, messageOf(error));
        return isRateLimitError(error) || isNetworkError(error);
      },
      onRetry: (error, attempt, delay) => {
        console.log(`Attempt ${attempt} in ${delay} ms, after:`, messageOf(error));
      },
    })
  );

  console.log('Making request with retry middleware...\n');

  try {
    const response = await bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: 'Explain the concept of middleware.',
        },
      ],
    });

    console.log('Success!');
    console.log('Response:', response.choices[0].message.content);
  } catch (error) {
    console.error('Request failed after retries:', error);
  }
}

main().catch(console.error);
