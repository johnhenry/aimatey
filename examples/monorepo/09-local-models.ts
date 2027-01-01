/**
 * Local Models Example - Using Native Packages
 *
 * Shows how to use native/local model packages:
 * - Ollama backend (local LLMs)
 * - LM Studio backend
 * - llama.cpp via node binding
 */

// Core imports
import { Bridge, Router } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';

// Local model backends
import { OllamaBackendAdapter } from '@johnhenry/aimatey-backend/ollama';
import { LMStudioBackendAdapter } from '@johnhenry/aimatey-backend/lmstudio';

// Cloud backends for fallback
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';

async function main() {
  console.log('=== Local Models Examples ===\n');

  // Example 1: Ollama local inference
  console.log('1. Ollama Local Inference:');
  await ollamaExample();

  // Example 2: LM Studio
  console.log('\n2. LM Studio Local Inference:');
  await lmStudioExample();

  // Example 3: Hybrid local + cloud
  console.log('\n3. Hybrid Local + Cloud Routing:');
  await hybridExample();
}

async function ollamaExample() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new OllamaBackendAdapter({
      baseURL: 'http://localhost:11434', // Default Ollama port
      defaultModel: 'llama3.2',
    })
  );

  try {
    // List available local models
    const models = await bridge.listModels();
    console.log('  Available models:', models?.models.map((m) => m.id).join(', '));

    // Make inference request
    const response = await bridge.chat({
      model: 'llama3.2',
      messages: [{ role: 'user', content: 'What is 2 + 2?' }],
    });

    console.log('  Response:', response.choices[0].message.content);
  } catch (error) {
    console.log('  Ollama not running or model not available');
    console.log('  To use: ollama run llama3.2');
  }
}

async function lmStudioExample() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new LMStudioBackendAdapter({
      baseURL: 'http://localhost:1234/v1', // Default LM Studio port
    })
  );

  try {
    // LM Studio exposes OpenAI-compatible API
    const response = await bridge.chat({
      model: 'local-model', // LM Studio uses whatever model is loaded
      messages: [{ role: 'user', content: 'Hello from LM Studio!' }],
    });

    console.log('  Response:', response.choices[0].message.content);
  } catch (error) {
    console.log('  LM Studio not running');
    console.log('  To use: Start LM Studio and load a model');
  }
}

async function hybridExample() {
  // Create router and register the backends under a name
  const router = new Router({
    defaultBackend: 'ollama', // Try this one first
    fallbackStrategy: 'sequential',
  })
    // Primary: Local Ollama (fast, private, free)
    .register('ollama', new OllamaBackendAdapter({
      baseURL: 'http://localhost:11434',
      defaultModel: 'llama3.2', // The router sends this one instead of an unknown model
    }))
    // Fallback: OpenAI cloud (reliable, but costs money)
    .register('openai', new OpenAIBackendAdapter({
      apiKey: process.env.OPENAI_API_KEY || 'sk-...',
    }));

  // Create bridge with router backend and frontend adapter
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    router
  );

  try {
    const response = await bridge.chat({
      model: 'gpt-6.2-sol', // Request in the format of OpenAI, will be handled by available backend
      messages: [{ role: 'user', content: 'What is the capital of Japan?' }],
    });

    console.log('  Response:', response.choices[0].message.content);
  } catch (error) {
    console.log('  All backends failed:', (error as Error).message);
  }
}

main().catch(console.error);
