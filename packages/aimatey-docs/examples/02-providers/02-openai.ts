/**
 * OpenAI Provider - Using GPT Models
 *
 * Demonstrates:
 * - Using OpenAI GPT models as backend
 * - GPT-6 models
 * - Function calling capabilities
 * - JSON mode and structured outputs
 * - Streaming with GPT models
 *
 * Prerequisites:
 * - OPENAI_API_KEY environment variable set
 * - @johnhenry/aimatey-backend package installed
 *
 * Run:
 *   npx tsx packages/aimatey-docs/examples/02-providers/02-openai.ts
 *
 * Expected Output:
 *   Responses from GPT models demonstrating various capabilities
 *   including standard chat, streaming, and JSON mode.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { requireAPIKey } from '../_shared/env-loader.js';
import { displayExampleInfo, displayResponse, displayStream, displayError } from '../_shared/helpers.js';

async function main() {
  displayExampleInfo(
    'OpenAI Provider - GPT Models',
    'Use OpenAI GPT as your AI backend',
    [
      'OPENAI_API_KEY environment variable',
      '@johnhenry/aimatey-backend package installed'
    ]
  );

  try {
    const openaiKey = requireAPIKey('openai');

    // Example 1: Using GPT-6.2 Sol
    console.log('\n📝 Example 1: GPT-6.2 Sol');
    console.log('─'.repeat(60) + '\n');

    const bridge = new Bridge(
      new OpenAIFrontendAdapter(),
      new OpenAIBackendAdapter({ apiKey: openaiKey })
    );

    console.log('Using GPT-6.2 Sol\n');

    const response1 = await bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: 'Explain the concept of recursion in programming in 2 sentences.',
        },
      ],
      max_tokens: 2000
    });

    displayResponse(response1, 'GPT-6.2 Sol Response');

    // Example 2: Using GPT-6 Luna (faster, cheaper)
    console.log('\n📝 Example 2: GPT-6 Luna (Fast & Economical)');
    console.log('─'.repeat(60) + '\n');

    console.log('Using GPT-6 Luna - faster and more economical\n');

    const response2 = await bridge.chat({
      model: 'gpt-6-luna',
      messages: [
        {
          role: 'user',
          content: 'What is the capital of France?',
        },
      ],
      max_tokens: 2000
    });

    displayResponse(response2, 'GPT-6 Luna Response');

    // Example 3: Streaming with GPT
    console.log('\n📝 Example 3: Streaming Responses');
    console.log('─'.repeat(60) + '\n');

    console.log('Streaming response from GPT-6.2 Sol...\n');

    const stream = await bridge.chatStream({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'user',
          content: 'Write a short poem about coding.',
        },
      ],
      max_tokens: 2000
    });

    await displayStream(stream, 'GPT-6.2 Sol Streaming Response');

    // Example 4: JSON Mode
    console.log('\n\n📝 Example 4: JSON Mode (Structured Output)');
    console.log('─'.repeat(60) + '\n');

    console.log('Requesting structured JSON output from GPT-6.2 Sol...\n');

    const response4 = await bridge.chat({
      model: 'gpt-6.2-sol',
      messages: [
        {
          role: 'system',
          content: 'You are a helpful assistant that outputs JSON.',
        },
        {
          role: 'user',
          content: 'Generate a person profile with name, age, and occupation.',
        },
      ],
      max_tokens: 2000
    });

    console.log('📄 JSON Response:');
    console.log('─'.repeat(60));
    console.log(response4.choices[0].message.content);
    console.log('─'.repeat(60) + '\n');

    console.log('💡 GPT Model Comparison:');
    console.log('─'.repeat(60));
    console.log('Model         Speed      Capability    Cost       Use Case');
    console.log('─'.repeat(60));
    console.log('GPT-6.3 Astra Moderate   Highest       High       Complex reasoning');
    console.log('GPT-6.2 Sol   Fast       Very High     Medium     General use');
    console.log('GPT-6 Luna    Fastest    High          Low        Simple tasks');
    console.log('─'.repeat(60) + '\n');

    console.log('🎯 GPT Strengths:');
    console.log('   ✓ Excellent general knowledge');
    console.log('   ✓ Strong reasoning and problem-solving');
    console.log('   ✓ Function calling support');
    console.log('   ✓ JSON mode for structured outputs');
    console.log('   ✓ Wide range of use cases\n');

    console.log('⚙️  Configuration Options:');
    console.log('   • model: gpt-6.3-astra, gpt-6.2-sol, gpt-6-luna');
    console.log('   • max_tokens: response length limit');
    console.log('   • response_format: json_object for structured output');
    console.log('   • functions: enable function calling\n');

  } catch (error) {
    displayError(error, 'OpenAI provider example');
    process.exit(1);
  }
}

main();
