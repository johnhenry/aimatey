/**
 * Create Backend Subcommand
 *
 * Interactive wizard to generate backend adapter templates for use with ai-matey.
 *
 * @module cli/create-backend
 */

import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { recommendedModel } from '@johnhenry/aimatey-models';
import { error, success, info, warn } from './utils/output-formatter.js';

// ============================================================================
// Backend Configurations
// ============================================================================

interface BackendPreset {
  name: string;
  description: string;
  adapterClass: string;
  importPath: string;
  requiresApiKey: boolean;
  defaultBaseURL?: string;
  defaultModel?: string;
  envVarPrefix?: string;
  isNative?: boolean;
  /** Packages that the adapter needs and npm does not install with it. */
  peers?: string[];
  /** Runs in a web page only: the other commands cannot use it. */
  browserOnly?: boolean;
  platformRequirements?: string;
  configOptions?: ConfigOption[];
}

interface ConfigOption {
  name: string;
  description: string;
  required: boolean;
  default?: string | number | boolean;
  /** The generated module reads this environment variable; an answer is its default. */
  envVar?: string;
  /** Sent as this HTTP header, because the adapter has no option of that name. */
  header?: string;
  /** The only values that the adapter knows. */
  values?: string[];
}

/** The recommended model in the catalog, so that no preset keeps a retired one (#629). */
const catalogModel = (provider: string): string | undefined => recommendedModel(provider)?.id;

export const BACKEND_PRESETS: Record<string, BackendPreset> = {
  openai: {
    name: 'OpenAI',
    description: 'OpenAI GPT models',
    adapterClass: 'OpenAIBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/openai',
    requiresApiKey: true,
    defaultBaseURL: 'https://api.openai.com/v1',
    defaultModel: catalogModel('openai'),
    envVarPrefix: 'OPENAI',
    configOptions: [
      {
        name: 'organization',
        description: 'OpenAI Organization ID',
        required: false,
        envVar: 'OPENAI_ORG',
        header: 'OpenAI-Organization',
      },
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  anthropic: {
    name: 'Anthropic',
    description: 'Anthropic Claude models',
    adapterClass: 'AnthropicBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/anthropic',
    requiresApiKey: true,
    defaultBaseURL: 'https://api.anthropic.com/v1',
    defaultModel: catalogModel('anthropic'),
    envVarPrefix: 'ANTHROPIC',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  gemini: {
    name: 'Google Gemini',
    description: 'Google Gemini models',
    adapterClass: 'GeminiBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/gemini',
    requiresApiKey: true,
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: catalogModel('gemini'),
    envVarPrefix: 'GEMINI',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  ollama: {
    name: 'Ollama',
    description: 'Local Ollama instance',
    adapterClass: 'OllamaBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/ollama',
    requiresApiKey: false,
    defaultBaseURL: 'http://localhost:11434',
    defaultModel: 'llama3.1',
    envVarPrefix: 'OLLAMA',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 120000,
      },
    ],
  },
  mistral: {
    name: 'Mistral AI',
    description: 'Mistral AI models',
    adapterClass: 'MistralBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/mistral',
    requiresApiKey: true,
    defaultBaseURL: 'https://api.mistral.ai/v1',
    defaultModel: catalogModel('mistral'),
    envVarPrefix: 'MISTRAL',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  deepseek: {
    name: 'DeepSeek',
    description: 'DeepSeek models',
    adapterClass: 'DeepSeekBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/deepseek',
    requiresApiKey: true,
    defaultBaseURL: 'https://api.deepseek.com/v1',
    defaultModel: catalogModel('deepseek'),
    envVarPrefix: 'DEEPSEEK',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  groq: {
    name: 'Groq',
    description: 'Groq fast inference',
    adapterClass: 'GroqBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/groq',
    requiresApiKey: true,
    defaultBaseURL: 'https://api.groq.com/openai/v1',
    defaultModel: catalogModel('groq'),
    envVarPrefix: 'GROQ',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  huggingface: {
    name: 'Hugging Face',
    description: 'Hugging Face Inference API',
    adapterClass: 'HuggingFaceBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/huggingface',
    requiresApiKey: true,
    defaultBaseURL: 'https://router.huggingface.co/v1',
    defaultModel: catalogModel('huggingface'),
    envVarPrefix: 'HUGGINGFACE',
  },
  lmstudio: {
    name: 'LM Studio',
    description: 'Local LM Studio instance',
    adapterClass: 'LMStudioBackendAdapter',
    importPath: '@johnhenry/aimatey-backend/lmstudio',
    requiresApiKey: false,
    defaultBaseURL: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    envVarPrefix: 'LMSTUDIO',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 120000,
      },
    ],
  },
  nvidia: {
    name: 'NVIDIA NIM',
    description: 'NVIDIA NIM inference',
    adapterClass: 'NVIDIABackendAdapter',
    importPath: '@johnhenry/aimatey-backend/nvidia',
    requiresApiKey: true,
    defaultBaseURL: 'https://integrate.api.nvidia.com/v1',
    defaultModel: catalogModel('nvidia'),
    envVarPrefix: 'NVIDIA',
    configOptions: [
      {
        name: 'timeout',
        description: 'Timeout for listing models (ms)',
        required: false,
        default: 60000,
      },
    ],
  },
  'chrome-ai': {
    name: 'Chrome AI',
    description: 'Chrome built-in AI (browser only)',
    adapterClass: 'ChromeAIBackendAdapter',
    importPath: '@johnhenry/aimatey-backend-browser/chrome-ai',
    requiresApiKey: false,
    envVarPrefix: 'CHROME_AI',
    browserOnly: true,
    platformRequirements: 'Chrome browser with built-in AI enabled',
    configOptions: [
      {
        name: 'temperature',
        description: 'Sampling temperature (0-1)',
        required: false,
        default: 0.7,
      },
      { name: 'topK', description: 'Top-K sampling', required: false, default: 40 },
    ],
  },
  'node-llamacpp': {
    name: 'Node LlamaCpp',
    description: 'Local models via node-llama-cpp (GGUF files)',
    adapterClass: 'NodeLlamaCppBackend',
    importPath: '@johnhenry/aimatey-native-node-llamacpp',
    requiresApiKey: false,
    isNative: true,
    peers: ['node-llama-cpp'],
    platformRequirements: 'Node.js, node-llama-cpp installed',
    configOptions: [
      {
        name: 'modelPath',
        description: 'Path to GGUF model file',
        required: true,
        envVar: 'LLAMACPP_MODEL_PATH',
      },
      { name: 'contextSize', description: 'Context window size', required: false, default: 2048 },
      { name: 'gpuLayers', description: 'Number of GPU layers', required: false, default: 0 },
      { name: 'temperature', description: 'Sampling temperature', required: false, default: 0.7 },
    ],
  },
  apple: {
    name: 'Apple Foundation Models',
    description: 'Apple on-device AI (macOS 26+)',
    adapterClass: 'AppleBackend',
    importPath: '@johnhenry/aimatey-native-apple',
    requiresApiKey: false,
    isNative: true,
    platformRequirements: 'macOS 26+, Apple Intelligence enabled',
    configOptions: [
      { name: 'instructions', description: 'System instructions', required: false },
      {
        name: 'maximumResponseTokens',
        description: 'Max tokens to generate',
        required: false,
        default: 2048,
      },
      { name: 'temperature', description: 'Sampling temperature', required: false, default: 0.7 },
      {
        name: 'samplingMode',
        description: 'Sampling mode (greedy/random)',
        required: false,
        values: ['greedy', 'random'],
      },
    ],
  },
};

// ============================================================================
// Template Generation
// ============================================================================

interface Declaration {
  required?: boolean;
  fallback?: string | number | boolean;
}

/** The npm packages of a preset: the one that it imports, without the subpath, and its peers. */
function packagesOf(preset: BackendPreset): string {
  return [preset.importPath.split('/').slice(0, 2).join('/'), ...(preset.peers ?? [])].join(' ');
}

function generateBackendFile(
  preset: BackendPreset,
  config: Record<string, string | number | boolean>,
  outputPath: string
): string {
  const envVarPrefix = preset.envVarPrefix || preset.name.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const environment: string[] = [];
  const statements: string[] = [];
  const properties: string[] = [];

  /** Declare a constant that reads an environment variable. */
  const declare = (name: string, envVar: string, what: string, use: Declaration): void => {
    const fallback = use.fallback === undefined ? '' : ` || ${JSON.stringify(use.fallback)}`;
    environment.push(` *   ${envVar} - ${what} (${use.required ? 'required' : 'optional'})`);
    statements.push(`const ${name} = process.env.${envVar}${fallback};`);
    if (use.required && !fallback) {
      const message = `${preset.name}: ${what} required. Set the ${envVar} environment variable.`;
      statements.push(`if (!${name}) {\n  throw new Error(${JSON.stringify(message)});\n}`);
    }
  };

  if (preset.requiresApiKey) {
    declare('apiKey', `${envVarPrefix}_API_KEY`, 'API key', { required: true });
    properties.push('apiKey');
  }

  const baseURL = config.baseURL || preset.defaultBaseURL;
  if (baseURL) {
    declare('baseURL', `${envVarPrefix}_BASE_URL`, 'API base URL', { fallback: baseURL });
    properties.push('baseURL');
  }

  if (config.defaultModel) {
    properties.push(`defaultModel: ${JSON.stringify(config.defaultModel)}`);
  }

  for (const option of preset.configOptions ?? []) {
    const { name, envVar, header, required } = option;
    const value = config[name] === '' ? undefined : (config[name] ?? option.default);
    if (envVar) {
      declare(name, envVar, option.description, { required, fallback: value });
      properties.push(
        header ? `...(${name} && { headers: { ${JSON.stringify(header)}: ${name} } })` : name
      );
    } else if (value !== undefined) {
      properties.push(`${name}: ${JSON.stringify(value)}`);
    }
  }

  // The path is free text, and must not end the comment.
  const path = outputPath.replaceAll('*/', '* /');
  const usage = preset.browserOnly
    ? [`import backend from ${JSON.stringify(path)}; // in a web page`]
    : [
        `ai-matey emulate-ollama --backend ${path} run ${preset.defaultModel ?? 'default'}`,
        `ai-matey proxy --backend ${path} --port 3000`,
      ];
  const header = [
    `${preset.name} Backend Adapter`,
    '',
    preset.description,
    '',
    `Install: npm install ${packagesOf(preset)}`,
    ...(preset.platformRequirements
      ? ['', `Platform Requirements: ${preset.platformRequirements}`]
      : []),
  ].map((line) => ` * ${line}`.trimEnd());

  return `${[
    '/**',
    ...header,
    ...(environment.length > 0 ? [' *', ' * Environment Variables:', ...environment] : []),
    ' *',
    ' * Usage:',
    ...usage.map((line) => ` *   ${line}`),
    ...(preset.defaultModel || preset.browserOnly
      ? []
      : [' *', ' * Note: Model name is metadata only']),
    ' */',
  ].join('\n')}

import { ${preset.adapterClass} } from '${preset.importPath}';

${statements.map((statement) => `${statement}\n`).join('')}${statements.length > 0 ? '\n' : ''}export default new ${
    preset.adapterClass
  }({
${properties.map((property) => `  ${property},\n`).join('')}});
`;
}

/** What to do with the new file, as numbered lines. */
function nextSteps(preset: BackendPreset, outputPath: string): string[] {
  const required = (preset.configOptions ?? []).filter((option) => option.required);
  return [
    `Install the adapter next to the file: npm install ${packagesOf(preset)}`,
    ...(preset.requiresApiKey
      ? [`Set the ${preset.envVarPrefix}_API_KEY environment variable`]
      : []),
    ...required.map(({ name, envVar }) => `Set ${name} in the file, or the ${envVar} variable`),
    preset.browserOnly
      ? `Import ${outputPath} in a web page: this backend does not run in Node.js`
      : `Use with: ai-matey proxy --backend ${outputPath} --port 3000`,
  ].map((step, i) => `  ${i + 1}. ${step}`);
}

// ============================================================================
// Interactive Wizard
// ============================================================================

async function prompt(
  rl: readline.Interface,
  question: string,
  defaultValue?: string
): Promise<string> {
  const suffix = defaultValue ? ` (default: ${defaultValue})` : '';
  const answer = await rl.question(`${question}${suffix}: `);
  return answer.trim() || defaultValue || '';
}

async function confirm(
  rl: readline.Interface,
  question: string,
  defaultValue: boolean = true
): Promise<boolean> {
  const suffix = defaultValue ? ' (Y/n)' : ' (y/N)';
  const answer = await rl.question(`${question}${suffix}: `);
  const normalized = answer.trim().toLowerCase();

  if (normalized === '') {
    return defaultValue;
  }
  return normalized === 'y' || normalized === 'yes';
}

/** Ask for the value of an option until it is valid. Empty when there is none. */
async function promptOption(
  rl: readline.Interface,
  option: ConfigOption
): Promise<string | number> {
  const hint = option.envVar ? `, empty: set ${option.envVar} later` : '';
  const fallback = option.default === undefined ? undefined : String(option.default);

  while (true) {
    const answer = await prompt(rl, `${option.description}${hint}`, fallback);
    if (answer === '') {
      return answer;
    }
    if (typeof option.default === 'number') {
      if (Number.isFinite(Number(answer))) {
        return Number(answer);
      }
      warn('Please enter a number');
    } else if (option.values && !option.values.includes(answer)) {
      warn(`Please enter one of: ${option.values.join(', ')}`);
    } else {
      return answer;
    }
  }
}

async function select(
  rl: readline.Interface,
  question: string,
  options: string[]
): Promise<string> {
  console.log(`\n${question}`);
  options.forEach((opt, i) => {
    console.log(`  ${i + 1}. ${opt}`);
  });

  while (true) {
    const answer = await rl.question('\nSelect option (number): ');
    const num = parseInt(answer.trim(), 10);

    if (num >= 1 && num <= options.length) {
      return options[num - 1] || '';
    }

    warn(`Invalid selection. Please choose 1-${options.length}`);
  }
}

async function runWizard(): Promise<void> {
  const rl = readline.createInterface({ input, output });

  try {
    console.log('\n╔════════════════════════════════════════════════════════════╗');
    console.log('║       Aimatey Backend Generator Wizard                   ║');
    console.log('╚════════════════════════════════════════════════════════════╝\n');

    // 1. Select backend type
    const backendOptions = Object.entries(BACKEND_PRESETS).map(([_key, preset]) => {
      const native = preset.isNative ? ' [NATIVE]' : '';
      return `${preset.name}${native} - ${preset.description}`;
    });
    const backendKeys = Object.keys(BACKEND_PRESETS);

    const selectedOption = await select(rl, 'Select backend type:', backendOptions);
    const selectedIndex = backendOptions.indexOf(selectedOption);
    const backendKey = backendKeys[selectedIndex] || 'openai';
    const preset = BACKEND_PRESETS[backendKey]!;

    console.log();
    info(`Selected: ${preset.name}`);
    if (preset.platformRequirements) {
      warn(`Requirements: ${preset.platformRequirements}`);
    }
    console.log();

    // 2. Output path
    const outputPath = await prompt(rl, 'Output file path', './backend.mjs');

    // 3. Collect configuration
    const config: Record<string, string | number | boolean> = {};

    // Base URL
    if (preset.defaultBaseURL) {
      const useDefaultBaseURL = await confirm(
        rl,
        `Use default base URL (${preset.defaultBaseURL})?`,
        true
      );
      if (useDefaultBaseURL) {
        config.baseURL = preset.defaultBaseURL;
      } else {
        config.baseURL = await prompt(rl, 'Custom base URL', preset.defaultBaseURL);
      }
    }

    // Default model
    if (preset.defaultModel) {
      config.defaultModel = await prompt(rl, 'Default model', preset.defaultModel);
    }

    // Options that the backend needs
    const options = preset.configOptions ?? [];
    for (const option of options.filter(({ required }) => required)) {
      config[option.name] = await promptOption(rl, option);
    }

    // Additional options
    const advanced = options.filter(({ required }) => !required);
    if (advanced.length > 0) {
      console.log();
      if (await confirm(rl, 'Configure advanced options?', false)) {
        for (const option of advanced) {
          config[option.name] = await promptOption(rl, option);
        }
      }
    }

    // 4. Generate and write file
    console.log();
    info('Generating backend file...');

    const content = generateBackendFile(preset, config, outputPath);
    const resolvedPath = resolve(process.cwd(), outputPath);
    await writeFile(resolvedPath, content, 'utf-8');

    console.log();
    success(`✓ Backend created: ${resolvedPath}`);

    console.log(`\nNext steps:\n${nextSteps(preset, outputPath).join('\n')}\n`);
  } finally {
    rl.close();
  }
}

// ============================================================================
// CLI Interface
// ============================================================================

export interface CreateBackendOptions {
  interactive?: boolean;
  provider?: string;
  output?: string;
  name?: string;
  baseUrl?: string;
  help?: boolean;
}

/**
 * Show help message.
 */
function showHelp(): void {
  console.log(`
Create Backend Subcommand

Interactive wizard to generate backend adapter templates for use with ai-matey.

Usage:
  ai-matey create-backend [options]
  ai-matey create-backend              # Run interactive wizard (default)

Options:
  --interactive, -i     Run interactive wizard (default)
  --provider <type>     Skip wizard, use specific provider
  --output <path>       Output file path (default: ./backend.mjs)
  --base-url <url>      Custom base URL
  --help, -h            Show this help

Available Providers:
  ${Object.entries(BACKEND_PRESETS)
    .map(([key, p]) => `${key.padEnd(20)} ${p.description}`)
    .join('\n  ')}

Examples:
  # Run interactive wizard
  ai-matey create-backend

  # Quick generate for specific provider
  ai-matey create-backend --provider openai --output ./openai-backend.mjs

  # Use the generated backend
  ai-matey proxy --backend ./backend.mjs --port 3000
`);
}

/**
 * Main CLI entry point.
 */
export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  // Parse arguments
  const options: CreateBackendOptions = {
    interactive: true, // Default to interactive
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) {
      continue;
    }

    switch (arg) {
      case '--help':
      case '-h':
        options.help = true;
        break;
      case '--interactive':
      case '-i':
        options.interactive = true;
        break;
      case '--provider':
        options.provider = argv[++i];
        options.interactive = false; // Disable interactive if provider specified
        break;
      case '--output':
        options.output = argv[++i];
        break;
      case '--name':
        options.name = argv[++i];
        break;
      case '--base-url':
        options.baseUrl = argv[++i];
        break;
      default:
        error(`Unknown option: ${arg}`);
        console.log('Run with --help for usage information');
        process.exit(1);
    }
  }

  // Handle help
  if (options.help) {
    showHelp();
    return;
  }

  // Run interactive wizard if no provider specified
  if (options.interactive && !options.provider) {
    await runWizard();
    return;
  }

  // Non-interactive mode (legacy support)
  const provider = options.provider || 'openai';
  const outputPath = options.output || './backend.mjs';

  const preset = Object.hasOwn(BACKEND_PRESETS, provider) ? BACKEND_PRESETS[provider] : undefined;
  if (!preset) {
    error(`Unknown provider: ${provider}`);
    console.log(`\nAvailable providers: ${Object.keys(BACKEND_PRESETS).join(', ')}`);
    process.exit(1);
  }
  if (options.baseUrl && !preset.defaultBaseURL) {
    error(`${preset.name} has no base URL: --base-url cannot be used with it`);
    process.exit(1);
  }

  try {
    const config: Record<string, string | number | boolean> = {
      baseURL: options.baseUrl || preset.defaultBaseURL || '',
      defaultModel: preset.defaultModel || '',
    };

    info(`Generating ${preset.name} backend...`);
    const content = generateBackendFile(preset, config, outputPath);
    const resolvedPath = resolve(process.cwd(), outputPath);
    await writeFile(resolvedPath, content, 'utf-8');

    success(`\n✓ Backend created: ${resolvedPath}`);
    console.log(`\nNext steps:\n${nextSteps(preset, outputPath).join('\n')}`);
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
