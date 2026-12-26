/**
 * Local Models With llama.cpp
 *
 * Runs a GGUF model file in this process, through node-llama-cpp. No server and no
 * API key.
 *
 * Prerequisites:
 * 1. npm install @johnhenry/aimatey-native-node-llamacpp node-llama-cpp
 * 2. Download a GGUF model file
 *
 * Run:
 *   npx tsx examples/model-runner-llamacpp.ts ./models/llama-3.1-8b-instruct.Q4_K_M.gguf
 *
 * For a llama-server that is already running, use the LM Studio or OpenAI backend with
 * its `baseURL` instead.
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter, isOpenAIStreamError } from '@johnhenry/aimatey-frontend/openai';
import { NodeLlamaCppBackend } from '@johnhenry/aimatey-native-node-llamacpp';

const modelPath = process.argv[2];
if (!modelPath) {
  console.error('Usage: npx tsx examples/model-runner-llamacpp.ts <model.gguf>');
  process.exit(1);
}

const backend = new NodeLlamaCppBackend({
  modelPath,
  contextSize: 4096, // Context window size
  gpuLayers: 0, // Number of layers to offload to the GPU (0 for CPU only)
  batchSize: 512, // Batch size for prompt processing
  temperature: 0.7,
});

const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);

async function basicExample() {
  console.log('=== Basic Usage ===\n');

  const response = await bridge.chat({
    model: 'local', // The model file decides
    messages: [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'user', content: 'What is the capital of France?' },
    ],
    max_tokens: 100,
  });

  const content = response.choices[0]?.message.content ?? '';
  const text =
    typeof content === 'string'
      ? content
      : content.map((part) => (part.type === 'text' ? part.text : '')).join('');
  console.log('Answer:', text.trim());
  console.log('Usage (estimated):', response.usage);
}

async function streamingExample() {
  console.log('\n=== Streaming ===\n');

  const stream = await bridge.chatStream({
    model: 'local',
    messages: [{ role: 'user', content: 'Write a short poem about coding.' }],
    max_tokens: 200,
    stream: true,
  });

  for await (const chunk of stream) {
    if (isOpenAIStreamError(chunk)) {
      throw new Error(chunk.error.message);
    }
    process.stdout.write(chunk.choices[0]?.delta.content ?? '');
  }
  console.log();
}

try {
  // Loads the model. Without it, the first request does.
  await backend.initialize();
  await basicExample();
  await streamingExample();
} catch (error) {
  console.error('Example failed:', error);
  process.exitCode = 1;
} finally {
  await backend.dispose();
}
