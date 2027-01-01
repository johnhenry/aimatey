/**
 * scripts/check-default-models.mjs: finds default models that a provider no longer lists (#642).
 */

import { afterEach, expect, it, vi } from 'vitest';
import { getProvider } from '@johnhenry/aimatey-models';
// @ts-expect-error plain ESM script, no types
import { checkDefaultModels, PROVIDERS } from '../../scripts/check-default-models.mjs';

const nvidia = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const embed = 'nvidia/nemotron-3.5-embed-1b';

/** Each list has the recommended models and the defaults that differ from them. */
function serve(answer: (url: string, ids: string[]) => Response): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const [provider] = PROVIDERS.find((row: string[]) => row[2] === url);
    const ids = Object.values(getProvider(provider)!.recommended) as string[];
    if (provider === 'nvidia') ids.push(embed);
    if (provider === 'openrouter') ids.push('anthropic/claude-haiku-4.5');
    if (provider === 'deepinfra') ids.push('meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo');
    return answer(url, ids);
  });
}

const list = (ids: string[]) => Response.json({ data: ids.map((id) => ({ id })) });

afterEach(() => {
  vi.unstubAllGlobals();
});

it('accepts models that are listed', async () => {
  serve((_url, ids) => list(ids));
  expect(await checkDefaultModels()).toEqual({ errors: [], warnings: [] });
});

it('names the default of an adapter and the recommendation that are gone', async () => {
  serve((_url, ids) => list([...ids.filter((id) => id !== nvidia), 'other']));
  const { errors } = await checkDefaultModels();
  expect(errors).toEqual([
    expect.stringContaining(`"${nvidia}" (recommended as default)`),
    expect.stringContaining(`"${nvidia}" (the default of NVIDIABackendAdapter)`),
  ]);
});

it('names an embedding default that is gone', async () => {
  serve((_url, ids) => list(ids.filter((id) => id !== embed)));
  const { errors } = await checkDefaultModels();
  expect(errors).toEqual([
    expect.stringContaining(`"${embed}" (the embedding default of NVIDIABackendAdapter)`),
  ]);
});

it.each([
  ['an error', () => new Response('', { status: 503 })],
  ['an empty list', () => list([])],
])('%s of a provider is a warning, not a dead model', async (_name, broken) => {
  serve((url, ids) => (url.includes('sambanova') ? broken() : list(ids)));
  const { errors, warnings } = await checkDefaultModels();
  expect(errors).toEqual([]);
  expect(warnings).toEqual([expect.stringContaining('sambanova: not checked')]);
});

it('fails if no provider could be checked', async () => {
  serve(() => new Response('', { status: 503 }));
  const { errors, warnings } = await checkDefaultModels();
  expect(errors).toEqual(['no provider could be checked']);
  expect(warnings).toHaveLength(PROVIDERS.length);
});
