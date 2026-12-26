/**
 * `ai-matey create-backend`: every module that the command can write is loaded by
 * Node.js, against the built packages, as `ai-matey proxy --backend` loads it.
 *
 * Needs `npm run build`.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKEND_PRESETS, main } from '../../packages/cli/src/create-backend.js';

const wizard = vi.hoisted(() => ({ answer: undefined as unknown as (question: string) => string }));
vi.mock('node:readline/promises', () => ({
  createInterface: () => ({
    question: (question: string) => Promise.resolve(wizard.answer(question)),
    close: () => {},
  }),
}));

const providers = Object.keys(BACKEND_PRESETS);

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'create-backend-'));
  // The installed packages of the module's project.
  symlinkSync(resolve(__dirname, '../../node_modules'), join(dir, 'node_modules'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let printed: string[];
beforeEach(() => {
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void printed.push(args.join(' ')));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
});
afterEach(() => vi.restoreAllMocks());

interface Loaded {
  adapterClass: string;
  chat: boolean;
  config: Record<string, unknown>;
  baseURL?: string;
  /** The base URL that the adapter uses when it gets none. */
  ownBaseURL?: string;
}

function load(file: string, env: Record<string, string> = {}): Loaded {
  const script = `
    const { default: backend } = await import(${JSON.stringify(pathToFileURL(file).href)});
    const own = new backend.constructor({ apiKey: 'key', modelPath: 'model' });
    console.log(JSON.stringify({
      adapterClass: backend.constructor.name,
      chat: typeof backend.execute === 'function' && typeof backend.executeStream === 'function',
      config: backend.config,
      baseURL: backend.baseURL,
      ownBaseURL: own.baseURL,
    }));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(out) as Loaded;
}

/** The variables without which a module says what is missing. */
const needed = (provider: string): Record<string, string> => {
  const preset = BACKEND_PRESETS[provider]!;
  return {
    ...(preset.requiresApiKey && { [`${preset.envVarPrefix}_API_KEY`]: 'key' }),
    ...Object.fromEntries(
      (preset.configOptions ?? []).filter((o) => o.required).map((o) => [o.envVar!, 'from-env'])
    ),
  };
};

/**
 * Answer the wizard. `answers` holds the answer to a question that contains its key; an
 * empty answer accepts the default.
 */
function answerWizard(
  provider: string,
  file: string,
  answers: Record<string, string>
): Set<string> {
  const unused = new Set(Object.keys(answers));
  wizard.answer = (question) => {
    if (question.includes('Select option')) {
      return String(providers.indexOf(provider) + 1);
    }
    if (question.includes('Output file path')) {
      return file;
    }
    const key = [...unused].find((k) => question.includes(k));
    unused.delete(key ?? '');
    return key === undefined ? '' : answers[key]!;
  };
  return unused;
}

describe.each(providers)('create-backend: %s', (provider) => {
  const preset = BACKEND_PRESETS[provider]!;

  it('--provider writes a module that loads', async () => {
    const file = join(dir, `${provider}.mjs`);
    await main(['--provider', provider, '--output', file]);

    const env = needed(provider);
    const loaded = load(file, env);
    expect(loaded.adapterClass).toBe(preset.adapterClass);
    expect(loaded.chat).toBe(true);
    expect(loaded.baseURL).toBe(loaded.ownBaseURL);
    if (preset.defaultModel) {
      expect(loaded.config.defaultModel).toBe(preset.defaultModel);
    }
    // It says what to install, and what is missing when a variable is not set.
    const packageName = preset.importPath.split('/').slice(0, 2).join('/');
    expect(printed.join('\n')).toContain(`npm install ${packageName}\n`);
    for (const name of Object.keys(env)) {
      expect(readFileSync(file, 'utf8')).toContain(name);
      expect(() => load(file, { ...env, [name]: '' })).toThrow(`Set the ${name} environment`);
    }
  });

  it('the wizard writes a module that loads, with all defaults', async () => {
    const file = join(dir, `${provider}-wizard.mjs`);
    answerWizard(provider, file, {});
    await main([]);
    expect(load(file, needed(provider)).adapterClass).toBe(preset.adapterClass);
    // The same module as without the wizard.
    const text = readFileSync(file, 'utf8');
    await main(['--provider', provider, '--output', file]);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  it('the wizard passes every option on', async () => {
    const file = join(dir, `${provider}-options.mjs`);
    const options = preset.configOptions ?? [];
    const odd = `it's "quoted" \\ \${x} */`;
    const values = Object.fromEntries(
      options.map((o) => [
        o.name,
        typeof o.default === 'number' ? 0.25 : (o.values?.at(-1) ?? `${o.name} ${odd}`),
      ])
    );
    const unused = answerWizard(provider, file, {
      ...(preset.defaultBaseURL && {
        'Use default base URL': 'n',
        'Custom base URL': 'http://127.0.0.1:9/v1',
      }),
      ...(preset.defaultModel && { 'Default model': `model ${odd}` }),
      'Configure advanced options': 'y',
      ...Object.fromEntries(options.map((o) => [o.description, String(values[o.name])])),
    });
    await main([]);
    // Every question came, except the one about further options where there are none.
    expect([...unused]).toEqual(options.length > 0 ? [] : ['Configure advanced options']);

    const { config, baseURL } = load(file, preset.requiresApiKey ? needed(provider) : {});
    for (const { name, header } of options) {
      if (header) {
        expect(config.headers).toEqual({ [header]: values[name] });
      } else {
        expect(config[name]).toBe(values[name]);
      }
    }
    if (preset.defaultBaseURL) {
      expect(baseURL).toBe('http://127.0.0.1:9/v1');
    }
    if (preset.defaultModel) {
      expect(config.defaultModel).toBe(`model ${odd}`);
    }
  });

  it('--base-url is used, or refused', async () => {
    const file = join(dir, `${provider}-url.mjs`);
    const args = ['--provider', provider, '--output', file, '--base-url', 'http://127.0.0.1:9/v1'];
    if (preset.defaultBaseURL) {
      await main(args);
      expect(load(file, needed(provider)).baseURL).toBe('http://127.0.0.1:9/v1');
      const variable = { [`${preset.envVarPrefix}_BASE_URL`]: 'http://127.0.0.1:8/v1' };
      expect(load(file, { ...needed(provider), ...variable }).baseURL).toBe(
        'http://127.0.0.1:8/v1'
      );
    } else {
      await expect(main(args)).rejects.toThrow('exit 1');
    }
  });
});

describe('create-backend', () => {
  it('the output path cannot end the comment', async () => {
    mkdirSync(join(dir, 'x*'));
    const file = `${dir}/x*/a.mjs`;
    await main(['--provider', 'ollama', '--output', file]);
    expect(load(file).adapterClass).toBe('OllamaBackendAdapter');
  });

  it.each(['nope', 'constructor'])('refuses the provider %s', async (provider) => {
    await expect(main(['--provider', provider])).rejects.toThrow('exit 1');
  });

  it('asks again for a number and for a known value', async () => {
    const file = join(dir, 'again.mjs');
    const answers = ['y', '', 'many', '7', '', 'default', 'random'];
    wizard.answer = (question) =>
      question.includes('Select option')
        ? String(providers.indexOf('apple') + 1)
        : question.includes('Output file path')
          ? file
          : (answers.shift() ?? '');
    await main([]);
    expect(load(file).config).toMatchObject({
      maximumResponseTokens: 7,
      temperature: 0.7,
      samplingMode: 'random',
    });
  });
});
