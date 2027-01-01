/**
 * Testing Patterns - Mock, Stub, and Integration Tests
 *
 * Demonstrates:
 * - Mocking AI providers for unit tests
 * - Creating test fixtures and scenarios
 * - Integration testing strategies
 * - Snapshot testing for responses
 * - Performance testing
 *
 * Prerequisites:
 * - @johnhenry/aimatey-testing package installed (or custom mocks)
 * - Understanding of testing patterns
 *
 * Run:
 *   npx tsx packages/aimatey-docs/examples/07-advanced-patterns/03-testing.ts
 *
 * Expected Output:
 *   Demonstration of various testing patterns with aimatey,
 *   showing how to test AI-powered features reliably.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter, isOpenAIStreamError } from '@johnhenry/aimatey-frontend/openai';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import { displayExampleInfo, extractText } from '../_shared/helpers.js';

/** The answers that the mock knows; it gives 'Mock response' to everything else. */
const answers = new Map<string, string>();

async function main() {
  displayExampleInfo(
    'Testing Patterns',
    'Mock, stub, and test AI-powered features reliably',
    [
      'Understanding of testing patterns',
      'Mock adapters for deterministic tests'
    ]
  );

  // Example 1: Basic Mocking
  console.log('\n' + '═'.repeat(60));
  console.log('Example 1: Basic Mock Testing');
  console.log('═'.repeat(60) + '\n');

  const mockBackend = new MockBackendAdapter({
    responseGenerator: ({ messages }) => {
      const last = messages.at(-1)?.content;
      const content = (typeof last === 'string' && answers.get(last)) || 'Mock response';
      return { content, usage: { inputTokens: 10, outputTokens: 5 } };
    },
    simulateStreaming: true,
    streamChunkDelay: 10,
  });
  const bridge = new Bridge(new OpenAIFrontendAdapter(), mockBackend);

  const response = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: 'Hello!' }],
  });

  console.log('✓ Mock response received:', extractText(response));
  console.log('✓ Call count:', mockBackend.allRequests.length, '\n');

  // Example 2: Custom Mock Responses
  console.log('═'.repeat(60));
  console.log('Example 2: Custom Mock Responses');
  console.log('═'.repeat(60) + '\n');

  mockBackend.clearHistory();

  // Set up specific responses for different queries
  answers.set('What is 2+2?', '2+2 equals 4.');

  const mathResponse = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: 'What is 2+2?' }],
  });

  console.log('Question: What is 2+2?');
  console.log('Answer:', extractText(mathResponse));
  console.log('Tokens:', mathResponse.usage?.total_tokens, '\n');

  // Example 3: Streaming Tests
  console.log('═'.repeat(60));
  console.log('Example 3: Streaming Mock Test');
  console.log('═'.repeat(60) + '\n');

  console.log('Streaming response: ');
  const stream = await bridge.chatStream({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: 'Count to 5' }],
    stream: true,
  });

  let fullText = '';
  for await (const chunk of stream) {
    if (isOpenAIStreamError(chunk)) {
      throw new Error(chunk.error.message);
    }
    const content = chunk.choices[0]?.delta.content ?? '';
    process.stdout.write(content);
    fullText += content;
  }

  console.log('\n\n✓ Full streamed text:', fullText, '\n');

  // Example 4: Request Validation
  console.log('═'.repeat(60));
  console.log('Example 4: Request Validation');
  console.log('═'.repeat(60) + '\n');

  mockBackend.clearHistory();

  await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'Test' },
    ],
  });

  // As the backend got it: the intermediate format (IR), not the OpenAI request
  const lastRequest = mockBackend.lastRequest!;

  console.log('✓ Request captured:');
  console.log('  Model:', lastRequest.parameters?.model);
  console.log('  Messages:', lastRequest.messages.length);
  console.log('  System prompt:', lastRequest.messages.find((m) => m.role === 'system')?.content);
  console.log('  User message:', lastRequest.messages.find((m) => m.role === 'user')?.content, '\n');

  // Example 5: Integration Test Pattern
  console.log('═'.repeat(60));
  console.log('Example 5: Integration Test Pattern');
  console.log('═'.repeat(60) + '\n');

  // Simulate a user flow
  console.log('Simulating multi-turn conversation...\n');

  const conversation = [
    { role: 'user' as const, content: 'Hello' },
    { role: 'assistant' as const, content: 'Hi! How can I help?' },
    { role: 'user' as const, content: 'What is AI?' },
  ];

  answers.set('What is AI?', 'AI stands for Artificial Intelligence...');

  const convResponse = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: conversation,
  });

  console.log('Conversation:');
  conversation.forEach((msg, i) => {
    console.log(`  ${i + 1}. ${msg.role}: ${msg.content}`);
  });
  console.log(`  4. assistant: ${extractText(convResponse)}\n`);

  console.log('✓ Total API calls in session:', mockBackend.allRequests.length, '\n');

  // Summary
  console.log('═'.repeat(60));
  console.log('Testing Best Practices');
  console.log('═'.repeat(60) + '\n');

  console.log('💡 Testing Strategies:');
  console.log('   ✓ Use mocks for unit tests (fast, deterministic)');
  console.log('   ✓ Use real APIs for integration tests (realistic)');
  console.log('   ✓ Test request validation separately');
  console.log('   ✓ Capture and assert on call history');
  console.log('   ✓ Test both streaming and non-streaming\n');

  console.log('📝 Test Structure:');
  console.log('   • Unit tests: Mock all AI calls');
  console.log('   • Integration tests: Use real APIs with test keys');
  console.log('   • E2E tests: Full user flows with real data');
  console.log('   • Performance tests: Measure latency and throughput\n');

  console.log('🔧 Useful Patterns:');
  console.log('   • Fixture files for common scenarios');
  console.log('   • Response snapshots for regression testing');
  console.log('   • Error injection for resilience testing');
  console.log('   • Rate limit simulation');
  console.log('   • Cost tracking in tests\n');
}

main();
