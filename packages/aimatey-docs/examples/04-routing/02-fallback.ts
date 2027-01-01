/**
 * Fallback Routing - Automatic Failover
 *
 * Demonstrates:
 * - Automatic failover when primary backend fails
 * - Priority-based backend selection
 * - Graceful degradation strategies
 * - Backend health monitoring
 * - High-availability patterns
 *
 * Prerequisites:
 * - At least 2 API keys in web.env.local.mjs
 * - Router will try primary, fallback to secondary
 *
 * Run:
 *   npx tsx packages/aimatey-docs/examples/04-routing/02-fallback.ts
 *
 * Expected Output:
 *   Demonstrates automatic failover from primary to backup backend
 *   when the primary fails or is unavailable.
 */

import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { GeminiBackendAdapter } from '@johnhenry/aimatey-backend/gemini';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { loadAPIKeys } from '../_shared/env-loader.js';
import { displayExampleInfo, displayResponse, displayError, extractText } from '../_shared/helpers.js';

async function main() {
  displayExampleInfo(
    'Fallback Routing',
    'Automatic failover for high-availability AI applications',
    [
      'At least 2 API keys in web.env.local.mjs',
      'Primary backend will be tried first, fallback used if it fails'
    ]
  );

  const keys = loadAPIKeys();

  // Example 1: Simulate Primary Failure
  console.log('\n📝 Example 1: Primary Backend Failure');
  console.log('═'.repeat(60) + '\n');

  // Intentionally create a failing primary backend
  const backends1: Array<{ name: string; adapter: BackendAdapter }> = [
    // Primary: Invalid key (will fail)
    { name: 'anthropic', adapter: new AnthropicBackendAdapter({ apiKey: 'invalid-key' }) },
  ];

  // Add working fallback if available
  if (keys.openai) {
    backends1.push({ name: 'openai', adapter: new OpenAIBackendAdapter({ apiKey: keys.openai }) });
    console.log('✓ Primary: Anthropic (invalid key - will fail)');
    console.log('✓ Fallback: OpenAI (working)\n');
  } else if (keys.anthropic) {
    backends1[0] = { name: 'openai', adapter: new OpenAIBackendAdapter({ apiKey: 'invalid-key' }) };
    backends1.push({ name: 'anthropic', adapter: new AnthropicBackendAdapter({ apiKey: keys.anthropic }) });
    console.log('✓ Primary: OpenAI (invalid key - will fail)');
    console.log('✓ Fallback: Anthropic (working)\n');
  } else {
    console.log('⚠️  Need at least one working API key\n');
    process.exit(1);
  }

  const router1 = new Router({
    defaultBackend: backends1[0]!.name, // Try this one first
    fallbackStrategy: 'sequential', // Then the others, in the order of their registration
  });
  backends1.forEach(({ name, adapter }) => router1.register(name, adapter));
  const bridge1 = new Bridge(new OpenAIFrontendAdapter(), router1);

  console.log('Making request (will automatically fail over)...\n');

  try {
    const response1 = await bridge1.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: 'Explain what automatic failover means in one sentence.',
        },
      ],
      max_tokens: 2000
    });

    displayResponse(response1, 'Success via Fallback Backend');

    // The router counts what each backend did
    for (const [name, stats] of Object.entries(router1.getStats().backendStats)) {
      console.log(`${name}: ${stats.successfulRequests} answered, ${stats.failedRequests} failed`);
    }
  } catch (error) {
    console.log('✗ All backends failed\n');
  }

  // Example 2: Multi-Tier Fallback
  console.log('\n📝 Example 2: Multi-Tier Fallback (3 backends)');
  console.log('═'.repeat(60) + '\n');

  const backends2: Array<{ name: string; adapter: BackendAdapter }> = [];

  // Add all available backends in priority order
  if (keys.anthropic) {
    backends2.push({ name: 'anthropic', adapter: new AnthropicBackendAdapter({ apiKey: keys.anthropic }) });
    console.log('✓ Priority 1: Anthropic (primary)');
  }

  if (keys.openai) {
    backends2.push({ name: 'openai', adapter: new OpenAIBackendAdapter({ apiKey: keys.openai }) });
    console.log('✓ Priority 2: OpenAI (secondary)');
  }

  if (keys.gemini) {
    backends2.push({ name: 'gemini', adapter: new GeminiBackendAdapter({ apiKey: keys.gemini }) });
    console.log('✓ Priority 3: Google Gemini (tertiary)');
  }

  if (backends2.length < 2) {
    console.log('\n⚠️  Skipped: Need at least 2 working backends\n');
  } else {
    console.log('');

    const router2 = new Router({
      defaultBackend: backends2[0]!.name, // Try this one first
      fallbackStrategy: 'sequential', // Then the others, in the order of their registration
    });
    backends2.forEach(({ name, adapter }) => router2.register(name, adapter));
    const bridge2 = new Bridge(new OpenAIFrontendAdapter(), router2);

    const response2 = await bridge2.chat({
      model: 'gpt-6-luna',
      messages: [
        {
          role: 'user',
          content: 'What is 2 + 2?',
        },
      ],
      max_tokens: 2000
    });

    const used = Object.entries(router2.getStats().backendStats).find(
      ([, stats]) => stats.successfulRequests > 0
    );
    console.log(`\nResponse from ${used?.[0]}:`);
    console.log('─'.repeat(60));
    console.log(response2.choices[0].message.content);
    console.log('─'.repeat(60) + '\n');
  }

  // Example 3: Health-Based Fallback
  console.log('📝 Example 3: Continuous Availability');
  console.log('═'.repeat(60) + '\n');

  if (backends2.length >= 2) {
    const router3 = new Router({
      defaultBackend: backends2[0]!.name, // Try this one first
      fallbackStrategy: 'sequential', // Then the others, in the order of their registration
      enableCircuitBreaker: true, // Leave out a backend that fails again and again
    });
    backends2.forEach(({ name, adapter }) => router3.register(name, adapter));
    const bridge3 = new Bridge(new OpenAIFrontendAdapter(), router3);

    console.log('Making 5 requests with failover protection...\n');

    for (let i = 1; i <= 5; i++) {
      try {
        const response = await bridge3.chat({
          model: 'gpt-6-luna',
          messages: [{ role: 'user', content: `Request ${i}: Quick math ${i}×2 = ?` }],
          max_tokens: 2000
        });

        console.log(`Request ${i}: ✓ ${extractText(response).substring(0, 40)}`);
      } catch (error) {
        console.log(`Request ${i}: ✗ Failed`);
      }
    }

    console.log('');

    // Get routing stats
    const stats = router3.getStats();
    console.log('Availability Stats:');
    console.log('─'.repeat(60));
    console.log(JSON.stringify(stats, null, 2));
    console.log('');
  }

  console.log('💡 Benefits of Fallback Routing:');
  console.log('   ✓ Automatic recovery from failures');
  console.log('   ✓ High availability (99.9%+ uptime)');
  console.log('   ✓ Graceful degradation');
  console.log('   ✓ No single point of failure');
  console.log('   ✓ Transparent to application code\n');

  console.log('🎯 Best Use Cases:');
  console.log('   • Production applications requiring high uptime');
  console.log('   • Mission-critical services');
  console.log('   • Multi-region deployments');
  console.log('   • Provider independence\n');

  console.log('⚙️  Advanced Patterns:');
  console.log('   • Circuit breakers (temporary backend disable)');
  console.log('   • Health checks (proactive failure detection)');
  console.log('   • Retry with exponential backoff');
  console.log('   • Geographic failover');
  console.log('   • Cost-aware fallback (try cheap first)\n');
}

main().catch(error => {
  displayError(error, 'Fallback routing example');
  process.exit(1);
});
