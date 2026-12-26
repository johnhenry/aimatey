/**
 * Round-Robin Routing - Even Load Distribution
 *
 * Demonstrates:
 * - Distributing requests evenly across multiple backends
 * - Load balancing for high-traffic applications
 * - Monitoring backend usage statistics
 * - Automatic backend rotation
 * - Performance benefits of load distribution
 *
 * Prerequisites:
 * - At least 2 of: ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_API_KEY in web.env.local.mjs
 * - @johnhenry/aimatey-core (Router) package installed
 *
 * Run:
 *   npx tsx packages/aimatey-docs/examples/04-routing/01-round-robin.ts
 *
 * Expected Output:
 *   Multiple requests distributed evenly across available backends,
 *   with statistics showing balanced usage.
 */

import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { GeminiBackendAdapter } from '@johnhenry/aimatey-backend/gemini';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { loadAPIKeys } from '../_shared/env-loader.js';
import { displayExampleInfo, displayError, extractText } from '../_shared/helpers.js';

async function main() {
  displayExampleInfo(
    'Round-Robin Routing',
    'Distribute requests evenly across multiple AI providers',
    [
      'At least 2 API keys in web.env.local.mjs',
      'Router will cycle through available backends'
    ]
  );

  const keys = loadAPIKeys();

  // Build available backends
  const backends: Array<{ name: string; adapter: BackendAdapter }> = [];

  if (keys.anthropic) {
    backends.push({ name: 'anthropic', adapter: new AnthropicBackendAdapter({ apiKey: keys.anthropic }) });
    console.log('✓ Anthropic backend added');
  }

  if (keys.openai) {
    backends.push({ name: 'openai', adapter: new OpenAIBackendAdapter({ apiKey: keys.openai }) });
    console.log('✓ OpenAI backend added');
  }

  if (keys.gemini) {
    backends.push({ name: 'gemini', adapter: new GeminiBackendAdapter({ apiKey: keys.gemini }) });
    console.log('✓ Google Gemini backend added');
  }

  if (backends.length < 2) {
    console.log('\n⚠️  Need at least 2 backends for round-robin routing');
    console.log('   Set API keys in web.env.local.mjs\n');
    process.exit(1);
  }

  console.log(`\n✓ ${backends.length} backends configured\n`);

  // Create router with round-robin strategy
  const router = new Router({
    routingStrategy: 'round-robin', // Cycle through backends in order
    fallbackStrategy: 'sequential', // Try the others when one fails
  });
  backends.forEach(({ name, adapter }) => router.register(name, adapter));

  const bridge = new Bridge(new OpenAIFrontendAdapter(), router);

  console.log('═'.repeat(60));
  console.log('Round-Robin Strategy: Rotating through backends');
  console.log('═'.repeat(60) + '\n');

  // Make multiple requests
  const numRequests = Math.max(6, backends.length * 2);

  console.log(`Making ${numRequests} requests with round-robin routing...\n`);

  for (let i = 1; i <= numRequests; i++) {
    try {
      console.log(`Request ${i}:`);

      const response = await bridge.chat({
        model: 'gpt-3.5-turbo',
        messages: [
          {
            role: 'user',
            content: `Count to ${i}`,
          },
        ],
        max_tokens: 50
      });

      const content = extractText(response);
      console.log(`  Response: ${content.substring(0, 60)}${content.length > 60 ? '...' : ''}\n`);
    } catch (error) {
      console.log(`  ✗ Failed\n`);
    }
  }

  // Show usage statistics
  console.log('═'.repeat(60));
  console.log('Backend Usage Statistics');
  console.log('═'.repeat(60) + '\n');

  // The router counts the requests of each backend
  const stats = router.getStats();
  const backendUsage = new Map(
    Object.entries(stats.backendStats).map(([name, s]) => [name, s.successfulRequests])
  );

  if (stats.successfulRequests > 0) {
    console.log('Distribution:');
    console.log('─'.repeat(60));
    backendUsage.forEach((count, backend) => {
      const percentage = ((count / numRequests) * 100).toFixed(1);
      const bar = '█'.repeat(Math.floor(count / 2));
      console.log(`${backend.padEnd(25)} ${count.toString().padStart(2)} requests (${percentage.padStart(5)}%)  ${bar}`);
    });
    console.log('─'.repeat(60) + '\n');

    // Check balance
    const counts = Array.from(backendUsage.values());
    const avgCount = counts.reduce((a, b) => a + b, 0) / counts.length;
    const maxDeviation = Math.max(...counts.map(c => Math.abs(c - avgCount)));
    const balanceScore = Math.max(0, 100 - (maxDeviation / avgCount) * 100);

    console.log(`Balance Score: ${balanceScore.toFixed(1)}% (100% = perfect balance)\n`);
  }

  // Get detailed router stats
  console.log('Detailed Router Stats:');
  console.log('─'.repeat(60));
  console.log(JSON.stringify(stats, null, 2));
  console.log('');

  console.log('💡 Benefits of Round-Robin Routing:');
  console.log('   ✓ Even load distribution across providers');
  console.log('   ✓ Prevents overwhelming single provider');
  console.log('   ✓ Better rate limit management');
  console.log('   ✓ Improved overall availability');
  console.log('   ✓ Simple and predictable behavior\n');

  console.log('🎯 Best Use Cases:');
  console.log('   • High-volume applications');
  console.log('   • Multi-provider redundancy');
  console.log('   • Cost distribution across providers');
  console.log('   • A/B testing with equal distribution\n');

  console.log('⚙️  Configuration Options:');
  console.log('   • routingStrategy: "round-robin"');
  console.log('   • fallbackStrategy: Try the others when one fails');
  console.log('   • healthCheckInterval: Monitor backend health');
  console.log('   • customRouter: Weights or any other rule (see 03 and 05)\n');
}

main().catch(error => {
  displayError(error, 'Round-robin routing example');
  process.exit(1);
});
