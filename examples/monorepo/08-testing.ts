/**
 * Testing Example - Using Testing Package
 *
 * Shows how to test code that uses aimatey without an API key:
 * - a mock backend with fixed or computed answers
 * - assertions and builders from the testing package
 */

// Testing utilities
import {
  assertValidChatRequest,
  assertValidStreamChunk,
  buildChatRequest,
} from '@johnhenry/aimatey-testing';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';

// Core imports
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter, type OpenAIResponse } from '@johnhenry/aimatey-frontend/openai';

/** The text of an answer, whether it is a string or a list of parts. */
function textOf(response: OpenAIResponse): string {
  const content = response.choices[0]?.message.content ?? '';
  return typeof content === 'string'
    ? content
    : content.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

async function main() {
  console.log('=== Testing Examples ===\n');

  console.log('1. Basic Mock Testing:');
  await basicMockTest();

  console.log('\n2. Custom Mock Responses:');
  await customMockTest();

  console.log('\n3. Stream Testing:');
  await streamMockTest();

  console.log('\n4. Request Validation:');
  requestValidationTest();
}

async function basicMockTest() {
  // A backend that always gives the same answer
  const mockBackend = new MockBackendAdapter({
    defaultResponse: 'This is a mock response for testing!',
  });
  const bridge = new Bridge(new OpenAIFrontendAdapter(), mockBackend);

  const response = await bridge.chat({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: 'Hello!' }],
  });

  console.log('  Mock response:', textOf(response));
  // The mock keeps every request, for assertions on what your code sent
  console.log('  Calls made:', mockBackend.allRequests.length);
  console.log('  Last message sent:', mockBackend.lastRequest?.messages.at(-1)?.content);
}

async function customMockTest() {
  // An answer that depends on the request
  const mockBackend = new MockBackendAdapter({
    responseGenerator: (request) => {
      const message = request.messages.find((m) => m.role === 'user');
      const content = typeof message?.content === 'string' ? message.content : '';

      if (content.toLowerCase().includes('error')) {
        return { content: '', error: new Error('Simulated error for testing') };
      }
      if (content.toLowerCase().includes('weather')) {
        return 'The weather is sunny with a high of 22 degrees.';
      }
      return `You said: ${content}`;
    },
  });
  const bridge = new Bridge(new OpenAIFrontendAdapter(), mockBackend);
  const ask = async (content: string) => {
    const response = await bridge.chat({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content }] });
    return textOf(response);
  };

  console.log('  Weather response:', await ask('What is the weather?'));
  console.log('  Echo response:', await ask('Testing echo'));
  try {
    await ask('Trigger an error');
  } catch (error) {
    console.log('  Error caught:', (error as Error).message);
  }
}

async function streamMockTest() {
  const mockBackend = new MockBackendAdapter({
    defaultResponse: 'Hello from streaming!',
    simulateStreaming: true,
    streamChunkDelay: 10,
  });

  // The adapter itself, to look at the chunks before a frontend converts them
  let text = '';
  for await (const chunk of mockBackend.executeStream(buildChatRequest('Stream test'))) {
    assertValidStreamChunk(chunk);
    if (chunk.type === 'content') {
      text += chunk.delta;
    }
  }
  console.log('  Stream output:', text);
}

function requestValidationTest() {
  assertValidChatRequest(buildChatRequest('Hello!'));
  console.log('  Valid request passed validation');

  try {
    assertValidChatRequest({ ...buildChatRequest('Hello!'), messages: [] });
    console.log('  Invalid request should have failed');
  } catch (error) {
    console.log('  Invalid request rejected:', (error as Error).message);
  }
}

main().catch(console.error);
