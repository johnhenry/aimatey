#!/usr/bin/env node
/**
 * Compare default models with what the providers serve: the default of each backend
 * adapter, NVIDIA's one for embeddings, and the models that the catalog recommends.
 * Only providers with a public model list, so it needs no API key.
 *
 *   npm run build && npm run check:defaults
 *
 * Fails if a provider does not list a model. A list that cannot be read is a warning, but
 * if none can be read, nothing was checked and that fails too.
 */

import { pathToFileURL } from 'node:url';
import * as backends from '@johnhenry/aimatey-backend';
import { getProvider } from '@johnhenry/aimatey-models';

/** Provider in the catalog, adapter, public model list. */
export const PROVIDERS = [
  ['cerebras', 'CerebrasBackendAdapter', 'https://api.cerebras.ai/public/v1/models'],
  ['deepinfra', 'DeepInfraBackendAdapter', 'https://api.deepinfra.com/v1/openai/models'],
  ['huggingface', 'HuggingFaceBackendAdapter', 'https://router.huggingface.co/v1/models'],
  ['nvidia', 'NVIDIABackendAdapter', 'https://integrate.api.nvidia.com/v1/models'],
  ['openrouter', 'OpenRouterBackendAdapter', 'https://openrouter.ai/api/v1/models'],
  ['sambanova', 'SambaNovaBackendAdapter', 'https://api.sambanova.ai/v1/models'],
];

/** The models that the adapter sends when a request names none. */
function defaultsOf(name) {
  const adapter = new backends[name]({ apiKey: 'not-used' });
  const { model } = adapter.fromIR({
    messages: [{ role: 'user', content: 'Hi' }],
    parameters: {},
    metadata: { requestId: 'default', timestamp: 0, provenance: {} },
  });
  const used = [[`the default of ${name}`, model]];
  // Of the other providers, only DeepInfra has embeddings, with a default inside its embed().
  if (name === 'NVIDIABackendAdapter') {
    used.push([`the embedding default of ${name}`, adapter.defaultEmbedModel]);
  }
  return used;
}

async function idsOf(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const ids = (await response.json()).data.map(({ id }) => id);
  if (!ids.length) throw new Error('the list is empty');
  return new Set(ids);
}

/** @returns {Promise<{ errors: string[], warnings: string[] }>} */
export async function checkDefaultModels() {
  const errors = [];
  const warnings = [];
  await Promise.all(
    PROVIDERS.map(async ([provider, adapter, url]) => {
      let ids;
      try {
        ids = await idsOf(url);
      } catch (error) {
        warnings.push(`${provider}: not checked, ${url}: ${error.message}`);
        return;
      }
      const used = defaultsOf(adapter);
      for (const [role, id] of Object.entries(getProvider(provider).recommended)) {
        used.push([`recommended as ${role}`, id]);
      }
      for (const [where, id] of used) {
        if (!ids.has(id)) errors.push(`${provider}: "${id}" (${where}) is not in ${url}`);
      }
    })
  );
  if (warnings.length === PROVIDERS.length) errors.push('no provider could be checked');
  return { errors: errors.sort(), warnings: warnings.sort() };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { errors, warnings } = await checkDefaultModels();
  for (const text of warnings) console.warn(`warn: ${text}`);
  for (const text of errors) console.error(`error: ${text}`);
  if (errors.length) process.exitCode = 1;
  else console.log(`default models ok (${PROVIDERS.length - warnings.length} providers checked)`);
}
