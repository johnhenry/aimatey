/**
 * Streaming Example - Using Stream Utilities
 *
 * Shows streaming support across different packages:
 * - Streams in the format of the frontend (here OpenAI)
 * - Different backends behind the same code
 * - Utilities for streams of the intermediate format (IR)
 */

// Core imports
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter, isOpenAIStreamError } from '@johnhenry/aimatey-frontend/openai';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { AnthropicBackendAdapter } from '@johnhenry/aimatey-backend/anthropic';

// Stream utilities
import { collectStream, isContentChunk, splitStream, streamToText } from '@johnhenry/aimatey-utils';

// Types
import { ReadableStream } from 'node:stream/web';

import type { OpenAIStreamEvent } from '@johnhenry/aimatey-frontend/openai';
import type { IRChatStream } from '@johnhenry/aimatey-types';

async function main() {
  console.log('=== Streaming Examples ===\n');

  // Example 1: Basic async generator streaming
  console.log('1. Async Generator Streaming:');
  await asyncGeneratorExample();

  // Example 2: Different backend streaming
  console.log('\n2. Cross-Provider Streaming:');
  await crossProviderStreamingExample();

  // Example 3: Stream utilities
  console.log('\n3. Stream Utilities:');
  await streamUtilitiesExample();
}

async function asyncGeneratorExample() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new OpenAIBackendAdapter({
      apiKey: process.env.OPENAI_API_KEY || 'sk-...',
    })
  );

  const stream = await bridge.chatStream({
    model: 'gpt-6.2-sol',
    messages: [
      {
        role: 'user',
        content: 'Count from 1 to 5 slowly, one number per response.',
      },
    ],
    stream: true,
  });

  console.log('Response:');
  await printStream(stream);
}

async function crossProviderStreamingExample() {
  // OpenAI streaming
  const openaiStream = await streamFromProvider('openai', 'Tell me a very short joke.');
  console.log('OpenAI stream:');
  await printStream(openaiStream);

  // Anthropic streaming
  const anthropicStream = await streamFromProvider('anthropic', 'Tell me a very short joke.');
  console.log('Anthropic stream:');
  await printStream(anthropicStream);
}

async function streamFromProvider(
  provider: 'openai' | 'anthropic',
  prompt: string
): Promise<AsyncIterable<OpenAIStreamEvent>> {
  const backend =
    provider === 'openai'
      ? new OpenAIBackendAdapter({ apiKey: process.env.OPENAI_API_KEY || 'sk-...' })
      : new AnthropicBackendAdapter({ apiKey: process.env.ANTHROPIC_API_KEY || 'sk-ant-...' });

  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);

  return bridge.chatStream({
    model: 'gpt-6.2-sol',
    messages: [{ role: 'user', content: prompt }],
    stream: true,
  });
}

async function printStream(stream: AsyncIterable<OpenAIStreamEvent>) {
  process.stdout.write('  ');
  for await (const chunk of stream) {
    if (isOpenAIStreamError(chunk)) {
      throw new Error(chunk.error.message);
    }
    process.stdout.write(chunk.choices[0]?.delta.content ?? '');
  }
  console.log('\n');
}

async function streamUtilitiesExample() {
  // A stream as a backend adapter yields it
  async function* words(): IRChatStream {
    let sequence = 0;
    yield {
      type: 'start',
      sequence: sequence++,
      metadata: { requestId: 'example', timestamp: Date.now() },
    };
    for (const word of ['Hello', ' ', 'from', ' ', 'stream', '!']) {
      yield { type: 'content', sequence: sequence++, delta: word, role: 'assistant' };
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    yield { type: 'done', sequence: sequence++, finishReason: 'stop' };
  }

  console.log('Text:', await streamToText(words()));

  const chunks = await collectStream(words());
  console.log('Chunks:', chunks.length, 'of them with text:', chunks.filter(isContentChunk).length);

  // Two consumers of one stream
  const [first, second] = splitStream(words(), 2);
  const [text, all] = await Promise.all([streamToText(first!), collectStream(second!)]);
  console.log(`Split: one consumer has the text "${text}", the other one ${all.length} chunks`);

  // ReadableStream needs no helper: Node.js converts in both directions
  const readable = ReadableStream.from(words());
  let count = 0;
  for await (const _chunk of readable) {
    count++;
  }
  console.log('Chunks through a ReadableStream:', count);
}

main().catch(console.error);
