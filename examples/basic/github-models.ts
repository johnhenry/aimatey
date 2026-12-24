/**
 * GitHub Models Example
 *
 * @deprecated GitHub retired GitHub Models on 2026-07-30, so this example no
 * longer reaches a live service; the adapter will be removed in the next major
 * version. See basic/dashscope.ts for a working OpenAI-compatible provider.
 *
 * GitHub Models fronted models from OpenAI, Meta, DeepSeek, Mistral, and
 * Microsoft behind one OpenAI-compatible API.
 *
 * Auth: a GitHub personal access token with the `models: read` permission.
 * https://github.com/settings/tokens
 */

import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend/openai';
import { GitHubModelsBackendAdapter } from '@johnhenry/aimatey-backend/github-models';

async function main() {
  const bridge = new Bridge(
    new OpenAIFrontendAdapter(),
    new GitHubModelsBackendAdapter({
      apiKey: process.env.GITHUB_TOKEN || 'ghp_...',
    })
  );

  const response = await bridge.chat({
    // GitHub Models uses `publisher/model-name` IDs - the OpenAI frontend
    // forwards `model` verbatim, so pass a real catalog ID directly rather
    // than relying on the adapter's defaultModel (see
    // https://models.github.ai/catalog/models for the full list).
    model: 'openai/gpt-4o-mini',
    messages: [
      {
        role: 'user',
        content: 'What is the capital of France?',
      },
    ],
  });

  console.log('Response:', response);
}

main().catch(console.error);
