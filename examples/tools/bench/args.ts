/** CLI argument parsing for the tool-protocol benchmark. */

import { MAX_TOOL_COUNT } from './fillers.js';
import { ARMS, PROTOCOLS, type Arm, type ProtocolName } from './runner.js';

export interface BenchArgs {
  models: string[];
  repeats: number;
  heavyRepeats: number;
  timeoutMs: number;
  maxIterations: number;
  temperature: number;
  tasks?: string[];
  protocols: ProtocolName[];
  /** `code` ablation arms (in run order); when set, only the `code` protocol runs. */
  arms?: Arm[];
  /** Tools offered in arms L and O, the task's own included. */
  toolCount: number;
  out: string;
  resume: boolean;
  /** Only render markdown from an existing results file. */
  report?: string;
  markdown?: string;
  baseURL?: string;
  hardware?: string;
  /** Extra model options for Ollama, such as `num_ctx`. */
  ollamaOptions?: Record<string, unknown>;
  /** `fake` is a scripted model, for a dry run of the `code` protocol. */
  provider: 'ollama' | 'openai' | 'fake';
  /** Sampling seed of repeat 1; repeat n uses seed + n - 1, the same for every protocol. */
  seed?: number;
  /** Hard cap in US dollars. Required for a hosted provider. */
  maxUsd?: number;
  /** Output limit per model call. Always sent to a hosted provider. */
  maxOutputTokens: number;
  /** Spend ledger file; defaults to `<out>.spend.json`. */
  spendLedger?: string;
}

/** The key as it can be sent, or an error that does not repeat it (`fetch` quotes a malformed header value in its own). */
export function checkApiKey(value: string | undefined): string {
  const key = value?.trim();
  if (!key) {
    throw new Error('--provider openai needs OPENAI_API_KEY in the environment');
  }
  if (/[^\x21-\x7e]/.test(key)) {
    throw new Error('OPENAI_API_KEY holds a space, line break or non-ASCII character; it cannot be sent');
  }
  return key;
}

export function parseArgs(argv: readonly string[]): BenchArgs {
  const args: BenchArgs = {
    models: [],
    repeats: 2,
    heavyRepeats: 2,
    timeoutMs: 300_000,
    maxIterations: 8,
    temperature: 0.3,
    protocols: [...PROTOCOLS],
    out: 'examples/tools/bench/results/results.json',
    resume: false,
    provider: 'ollama',
    toolCount: MAX_TOOL_COUNT,
    maxOutputTokens: 2000,
  };
  const need = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) {
      throw new Error(`${flag} needs a value`);
    }
    return v;
  };
  const num = (v: string, flag: string): number => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(`${flag} needs a non-negative number, got '${v}'`);
    }
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    switch (flag) {
      case '--model': args.models.push(need(i++, flag)); break;
      case '--repeats': args.repeats = num(need(i++, flag), flag); break;
      case '--heavy-repeats': args.heavyRepeats = num(need(i++, flag), flag); break;
      case '--timeout-s': args.timeoutMs = num(need(i++, flag), flag) * 1000; break;
      case '--max-iterations': args.maxIterations = num(need(i++, flag), flag); break;
      case '--temperature': args.temperature = num(need(i++, flag), flag); break;
      case '--tasks': args.tasks = need(i++, flag).split(','); break;
      case '--protocols': {
        const list = need(i++, flag).split(',');
        for (const p of list) {
          if (!PROTOCOLS.includes(p as ProtocolName)) {
            throw new Error(`unknown protocol '${p}' (expected ${PROTOCOLS.join(', ')})`);
          }
        }
        args.protocols = list as ProtocolName[];
        break;
      }
      case '--arms': {
        args.arms = need(i++, flag)
          .split(',')
          .map((id) => {
            const arm = ARMS.find((a) => a.id === id);
            if (!arm) {
              throw new Error(`unknown arm '${id}' (expected ${ARMS.map((a) => a.id).join(', ')})`);
            }
            return arm;
          });
        args.protocols = ['code'];
        break;
      }
      case '--tool-count': args.toolCount = num(need(i++, flag), flag); break;
      case '--out': args.out = need(i++, flag); break;
      case '--resume': args.resume = true; break;
      case '--report': args.report = need(i++, flag); break;
      case '--markdown': args.markdown = need(i++, flag); break;
      case '--base-url': args.baseURL = need(i++, flag); break;
      case '--ollama-options': {
        const value = JSON.parse(need(i++, flag)) as unknown;
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
          throw new Error('--ollama-options needs a JSON object');
        }
        args.ollamaOptions = value as Record<string, unknown>;
        break;
      }
      case '--hardware': args.hardware = need(i++, flag); break;
      case '--provider': {
        const p = need(i++, flag);
        if (p !== 'ollama' && p !== 'openai' && p !== 'fake') {
          throw new Error(`unknown provider '${p}' (expected ollama, openai, fake)`);
        }
        args.provider = p;
        break;
      }
      case '--seed': args.seed = num(need(i++, flag), flag); break;
      case '--max-usd': args.maxUsd = num(need(i++, flag), flag); break;
      case '--max-output-tokens': args.maxOutputTokens = num(need(i++, flag), flag); break;
      case '--spend-ledger': args.spendLedger = need(i++, flag); break;
      default:
        throw new Error(`unknown flag '${flag}'`);
    }
  }
  if (args.seed !== undefined && !Number.isInteger(args.seed)) {
    throw new Error('--seed needs a whole number');
  }
  if (!Number.isInteger(args.toolCount) || args.toolCount < 1 || args.toolCount > MAX_TOOL_COUNT) {
    throw new Error(`--tool-count needs a whole number from 1 to ${MAX_TOOL_COUNT}`);
  }
  if (args.provider === 'fake' && args.protocols.some((p) => p !== 'code')) {
    throw new Error('--provider fake only speaks the code protocol: add --protocols code or --arms');
  }
  if (!args.report && args.provider === 'openai') {
    if (!args.maxUsd) {
      throw new Error('--provider openai spends money: set a cap with --max-usd');
    }
    if (args.models.length !== 1) {
      throw new Error('--provider openai needs exactly one --model');
    }
  }
  if (!args.report && args.models.length === 0) {
    args.models.push(args.provider === 'fake' ? 'fake' : 'qwen2.5:3b');
  }
  return args;
}
