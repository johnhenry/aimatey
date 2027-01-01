/**
 * Provider Switching - Dynamic Backend Selection
 *
 * Demonstrates:
 * - Switching between providers at runtime
 * - Router-based automatic provider selection
 * - Fallback strategies when a provider fails
 * - Load balancing across multiple providers
 * - Cost optimization through smart routing
 *
 * Prerequisites:
 * - At least 2 of: ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_API_KEY
 * - @johnhenry/aimatey-core (Router) package installed
 *
 * Run:
 *   npx tsx packages/aimatey-docs/examples/02-providers/06-provider-switching.ts
 *
 * Expected Output:
 *   Requests automatically routed to different providers based on
 *   availability, performance, and routing strategy.
 */

import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { GeminiBackendAdapter } from '@johnhenry/aimatey-backend/gemini';
import { GroqBackendAdapter } from '@johnhenry/aimatey-backend/groq';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { loadAPIKeys } from '../_shared/env-loader.js';
import { displayExampleInfo, displayError } from '../_shared/helpers.js';

async function main() {
  displayExampleInfo(
    'Provider Switching - Dynamic Routing',
    'Automatically route requests to the best available provider',
    [
      'At least 2 API keys set in web.env.local.mjs',
      'Router supports: Anthropic, OpenAI, Google, Groq'
    ]
  );

  const keys = loadAPIKeys();

  // Build available backends
  const backends: Array<{ name: string; adapter: BackendAdapter }> = [];

  if (keys.openai) {
    backends.push({ name: 'openai', adapter: new OpenAIBackendAdapter({ apiKey: keys.openai }) });
    console.log('✓ OpenAI backend available');
  }

  if (keys.anthropic) {
    backends.push({ name: 'anthropic', adapter: new AnthropicBackendAdapter({ apiKey: keys.anthropic }) });
    console.log('✓ Anthropic backend available');
  }

  if (keys.gemini) {
    backends.push({ name: 'gemini', adapter: new GeminiBackendAdapter({ apiKey: keys.gemini }) });
    console.log('✓ Google Gemini backend available');
  }

  if (keys.groq) {
    backends.push({ name: 'groq', adapter: new GroqBackendAdapter({ apiKey: keys.groq }) });
    console.log('✓ Groq backend available');
  }

  if (backends.length < 2) {
    console.log('\n⚠️  Need at least 2 providers for routing.');
    console.log('   Set API keys in web.env.local.mjs\n');
    process.exit(1);
  }

  console.log(`\n✓ ${backends.length} providers configured for routing\n`);

  // Example 1: Round-Robin Load Balancing
  console.log('═'.repeat(60));
  console.log('Example 1: Round-Robin Load Balancing');
  console.log('═'.repeat(60) + '\n');

  const roundRobinRouter = new Router({
    routingStrategy: 'round-robin', // Distribute load evenly
  });
  backends.forEach(({ name, adapter }) => roundRobinRouter.register(name, adapter));

  const roundRobinBridge = new Bridge(
    new OpenAIFrontendAdapter(),
    roundRobinRouter
  );

  console.log('Strategy: Distribute requests evenly across all providers\n');

  // Make 5 requests
  for (let i = 1; i <= Math.min(5, backends.length * 2); i++) {
    try {
      await roundRobinBridge.chat({
        model: 'gpt-6-luna',
        messages: [{ role: 'user', content: `Request ${i}: What is ${i} squared?` }],
        max_tokens: 2000
      });
    } catch (error) {
      console.log(`Request ${i} failed`);
    }
  }

  // The router counts the requests of each backend
  for (const [name, stats] of Object.entries(roundRobinRouter.getStats().backendStats)) {
    console.log(`${name}: ${stats.totalRequests} requests`);
  }

  console.log('\n💡 Round-robin ensures even load distribution\n');

  // Example 2: Priority-Based Routing with Fallback
  console.log('═'.repeat(60));
  console.log('Example 2: Priority Routing with Fallback');
  console.log('═'.repeat(60) + '\n');

  const priorityRouter = new Router({
    defaultBackend: backends[0]!.name, // Try this one first
    fallbackStrategy: 'sequential', // Then the others, in the order of their registration
  });
  backends.forEach(({ name, adapter }) => priorityRouter.register(name, adapter));

  const priorityBridge = new Bridge(
    new OpenAIFrontendAdapter(),
    priorityRouter
  );

  console.log('Strategy: Try primary first, fallback to secondary if it fails\n');

  try {
    const response = await priorityBridge.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: 'Explain priority routing in one sentence.',
        },
      ],
      max_tokens: 2000
    });

    const used = Object.entries(priorityRouter.getStats().backendStats).find(
      ([, stats]) => stats.successfulRequests > 0
    );
    console.log(`\n✓ Response from: ${used?.[0]}`);
    console.log('─'.repeat(60));
    console.log(response.choices[0].message.content);
    console.log('─'.repeat(60) + '\n');
  } catch (error) {
    console.log('✗ All backends failed\n');
  }

  // Example 3: Cost-Optimized Routing
  console.log('═'.repeat(60));
  console.log('Example 3: Cost-Optimized Routing');
  console.log('═'.repeat(60) + '\n');

  // Manually prioritize backends by cost (cheapest first)
  const costOptimizedBackends = [...backends].sort((a, b) => {
    // Rough cost ordering: Groq < Gemini < Anthropic < OpenAI
    const costs: Record<string, number> = {
      groq: 1,
      gemini: 2,
      anthropic: 3,
      openai: 4,
    };
    const costA = costs[a.name] ?? 5;
    const costB = costs[b.name] ?? 5;
    return costA - costB;
  });

  const costRouter = new Router({
    defaultBackend: costOptimizedBackends[0]!.name, // The cheapest
  });
  costOptimizedBackends.forEach(({ name, adapter }) => costRouter.register(name, adapter));

  const costBridge = new Bridge(
    new OpenAIFrontendAdapter(),
    costRouter
  );

  console.log('Strategy: Route to cheapest provider first\n');
  console.log('Cost priority: Groq > Gemini > Anthropic > OpenAI\n');

  try {
    const response = await costBridge.chat({
      model: 'gpt-6-luna',
      messages: [
        {
          role: 'user',
          content: 'Simple math: 7 + 8 = ?',
        },
      ],
      max_tokens: 2000
    });

    console.log('✓ Response from cheapest available provider');
    console.log('─'.repeat(60));
    console.log(response.choices[0].message.content);
    console.log('─'.repeat(60) + '\n');
  } catch (error) {
    console.log('✗ Request failed\n');
  }

  // Get routing statistics
  console.log('═'.repeat(60));
  console.log('Routing Statistics');
  console.log('═'.repeat(60) + '\n');

  const stats = roundRobinRouter.getStats();
  console.log(JSON.stringify(stats, null, 2));
  console.log('');

  console.log('💡 Routing Strategies:');
  console.log('─'.repeat(60));
  console.log('explicit:            defaultBackend first (the default)');
  console.log('model-based:         By the name of the model');
  console.log('round-robin:         Even load distribution');
  console.log('random:              Random selection');
  console.log('cost-optimized:      Optimize for cost');
  console.log('latency-optimized:   Optimize for speed');
  console.log('custom:              Your own function');
  console.log('─'.repeat(60) + '\n');

  console.log('🎯 Use Cases:');
  console.log('   • High availability → defaultBackend with fallback');
  console.log('   • Cost optimization → cost-optimized');
  console.log('   • Load distribution → Round-robin');
  console.log('   • A/B testing → Random selection');
  console.log('   • Speed-critical → latency-optimized\n');

  console.log('⚙️  Advanced Features:');
  console.log('   • Health checks and circuit breakers');
  console.log('   • Weighted routing (70% provider A, 30% provider B)');
  console.log('   • Time-based routing (night vs day)');
  console.log('   • Geographic routing');
  console.log('   • Feature-based routing (streaming, function calling)\n');
}

main().catch(error => {
  displayError(error, 'Provider switching example');
  process.exit(1);
});
