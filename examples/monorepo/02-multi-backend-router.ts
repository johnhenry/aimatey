/**
 * Multi-Backend Router Example - Cross-Package Usage
 *
 * Shows how to use packages from different categories together:
 * - Core (Router)
 * - Frontend adapters
 * - Multiple backend adapters
 */

// Direct package imports for tree-shaking
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { GeminiBackendAdapter } from '@johnhenry/aimatey-backend/gemini';
import { GroqBackendAdapter } from '@johnhenry/aimatey-backend/groq';

async function main() {
  // Create router and register the backends under a name
  const router = new Router({
    routingStrategy: 'round-robin', // Distribute load across backends
    fallbackStrategy: 'sequential', // Auto-failover on errors
  })
    .register('openai', new OpenAIBackendAdapter({
      apiKey: process.env.OPENAI_API_KEY || 'sk-...',
    }))
    .register('anthropic', new AnthropicBackendAdapter({
      apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...',
    }))
    .register('gemini', new GeminiBackendAdapter({
      apiKey: process.env.GOOGLE_API_KEY || 'AIza...',
    }))
    .register('groq', new GroqBackendAdapter({
      apiKey: process.env.GROQ_API_KEY || 'gsk_...',
    }));

  // Create bridge with router backend and frontend adapter
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    router
  );

  // Make multiple requests to see load balancing
  console.log('Making 5 requests with round-robin routing...\n');

  for (let i = 1; i <= 5; i++) {
    try {
      const response = await bridge.chat({
        model: 'gpt-6.2-sol',
        messages: [
          {
            role: 'user',
            content: `Request ${i}: What is ${i} + ${i}?`,
          },
        ],
      });

      console.log(`Request ${i} response:`, response.choices[0].message.content);
    } catch (error) {
      console.error(`Request ${i} failed:`, error);
    }
  }

  // Which backend answered how many requests
  for (const [name, stats] of Object.entries(router.getStats().backendStats)) {
    console.log(`${name}: ${stats.successfulRequests} of ${stats.totalRequests} requests answered`);
  }
}

main().catch(console.error);
