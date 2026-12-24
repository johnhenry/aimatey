/**
 * Tool-protocol benchmark CLI (#241): every task x protocol x model against
 * a local Ollama model, or a hosted OpenAI model under a spend cap (#253).
 * Results are written incrementally.
 *
 *   npx tsx examples/tools/bench/run.ts --model qwen2.5:3b --repeats 2 \
 *     --out examples/tools/bench/results/qwen2.5-3b.json
 *   npx tsx examples/tools/bench/run.ts --report examples/tools/bench/results/qwen2.5-3b.json
 *
 * `--resume` skips runs already present in --out, so an interrupted run can continue.
 * `--provider openai` reads OPENAI_API_KEY from the environment and needs `--max-usd`.
 * Needs the optional peers for `code` (@johnhenry/andbox and its pinned engine).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname } from 'node:path';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { OllamaBackendAdapter } from '@johnhenry/aimatey-backend/ollama';
import { OpenAIBackendAdapter } from '@johnhenry/aimatey-backend/openai';
import { getModelEntry } from '@johnhenry/aimatey-utils';
import type { BackendAdapter } from '@johnhenry/aimatey-types';
import { codeProtocol, andboxExecutor, textProtocol, buildLegacyCodePrompt } from '@johnhenry/aimatey-tool-protocols';
import { checkApiKey, parseArgs, type BenchArgs } from './args.js';
import { toMarkdown } from './aggregate.js';
import { instrumentBackend, instrumentExecutor, runOne, type Arm, type RunnerDeps, type RunRecord } from './runner.js';
import { guardBackend, SpendGuard, type Ledger } from './spend.js';
import { TASKS } from './tasks.js';

export interface ResultsFile {
  meta: {
    startedAt: string;
    updatedAt: string;
    hardware: string;
    models: string[];
    repeats: number;
    heavyRepeats: number;
    timeoutMs: number;
    maxIterations: number;
    temperature: number;
    provider?: string;
    seed?: number;
    maxOutputTokens?: number;
    capUsd?: number;
    spend?: Ledger;
    complete: boolean;
  };
  runs: RunRecord[];
}

const taskNames = Object.fromEntries(TASKS.map((t) => [t.id, t.name]));

function save(file: string, data: ResultsFile): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
}

function makeGuard(args: BenchArgs, recorded?: Ledger): SpendGuard | undefined {
  if (args.provider === 'ollama') {
    return undefined;
  }
  const model = args.models[0];
  const entry = getModelEntry(model);
  // The registry falls back to a prefix match, which could price a model as its cheaper relative.
  if (entry?.id !== model || !entry.pricing) {
    throw new Error(`no price for '${model}' in the model registry; cannot enforce --max-usd`);
  }
  return new SpendGuard({
    capUsd: args.maxUsd ?? 0,
    price: entry.pricing,
    maxOutputTokens: args.maxOutputTokens,
    ledgerFile: args.spendLedger ?? `${args.out}.spend.json`,
    ...(recorded && { atLeast: recorded }),
  });
}

function makeBackend(args: BenchArgs): BackendAdapter {
  if (args.provider === 'ollama') {
    return new OllamaBackendAdapter({ baseURL: args.baseURL ?? 'http://localhost:11434' });
  }
  const apiKey = checkApiKey(process.env.OPENAI_API_KEY);
  return new OpenAIBackendAdapter({ apiKey, ...(args.baseURL && { baseURL: args.baseURL }) });
}

function makeDeps(args: BenchArgs, guard: SpendGuard | undefined): RunnerDeps {
  const base = makeBackend(args);
  return {
    runTools(protocol, options, probe, arm) {
      const paid = guard ? guardBackend(base, guard, (usd) => (probe.costUsd += usd)) : base;
      const bridge = new Bridge(new OpenAIFrontendAdapter(), instrumentBackend(paid, probe));
      const withProtocol =
        protocol === 'native'
          ? options
          : {
              ...options,
              protocol:
                protocol === 'text'
                  ? textProtocol()
                  : codeProtocol({
                      executor: instrumentExecutor(andboxExecutor(), probe),
                      ...(arm?.prompt === 'legacy' && { systemPrompt: buildLegacyCodePrompt }),
                      ...(arm?.retryHint && { retryHint: true }),
                    }),
            };
      return bridge.runTools(withProtocol);
    },
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.report) {
    const data = JSON.parse(readFileSync(args.report, 'utf8')) as ResultsFile;
    const md = toMarkdown(data.runs, taskNames);
    if (args.markdown) {
      writeFileSync(args.markdown, md + '\n');
    } else {
      console.log(md);
    }
    return;
  }

  const tasks = TASKS.filter((t) => !args.tasks || args.tasks.some((id) => t.id === id || t.id.startsWith(`${id}-`)));
  const now = new Date().toISOString();
  const data: ResultsFile =
    args.resume && existsSync(args.out)
      ? (JSON.parse(readFileSync(args.out, 'utf8')) as ResultsFile)
      : {
          meta: {
            startedAt: now,
            updatedAt: now,
            hardware: args.hardware ?? 'CPU only, no GPU',
            models: [],
            repeats: args.repeats,
            heavyRepeats: args.heavyRepeats,
            timeoutMs: args.timeoutMs,
            maxIterations: args.maxIterations,
            temperature: args.temperature,
            provider: args.provider,
            ...(args.seed !== undefined && { seed: args.seed }),
            ...(args.provider !== 'ollama' && { maxOutputTokens: args.maxOutputTokens, capUsd: args.maxUsd }),
            complete: false,
          },
          runs: [],
        };
  if (data.runs.length > 0) {
    // Runs under different settings must not end up in one cell.
    const same: [string, unknown, unknown][] = [
      ['--temperature', data.meta.temperature, args.temperature],
      ['--max-iterations', data.meta.maxIterations, args.maxIterations],
      ['--timeout-s', data.meta.timeoutMs, args.timeoutMs],
      ['--seed', data.meta.seed, args.seed],
      ['--provider', data.meta.provider ?? 'ollama', args.provider],
      ...(args.provider === 'ollama'
        ? []
        : [['--max-output-tokens', data.meta.maxOutputTokens, args.maxOutputTokens] as [string, unknown, unknown]]),
    ];
    for (const [flag, was, now] of same) {
      if (was !== now) {
        throw new Error(`${args.out} was recorded with ${flag} ${String(was)}, not ${String(now)}; use another --out`);
      }
    }
  }
  data.meta.complete = false;
  data.meta.repeats = Math.max(data.meta.repeats, args.repeats);
  data.meta.heavyRepeats = Math.max(data.meta.heavyRepeats, args.heavyRepeats);
  data.meta.models = [...new Set([...data.meta.models, ...args.models])];
  const done = new Set(data.runs.map((r) => `${r.model}|${r.task}|${r.protocol}|${r.arm ?? ''}|${r.repeat}`));
  const guard = makeGuard(args, data.meta.spend);
  const deps = makeDeps(args, guard);

  const armList: (Arm | undefined)[] = args.arms ?? [undefined];
  const plan: { model: string; task: (typeof TASKS)[number]; protocol: BenchArgs['protocols'][number]; repeat: number; arm?: Arm }[] = [];
  for (const model of args.models) {
    // Arms outermost so a partial run still holds whole arms, in the order given.
    for (const arm of armList) {
      for (const task of tasks) {
        const repeats = task.heavy ? args.heavyRepeats : args.repeats;
        for (let repeat = 1; repeat <= repeats; repeat++) {
          for (const protocol of args.protocols) {
            if (!done.has(`${model}|${task.id}|${protocol}|${arm?.id ?? ''}|${repeat}`)) {
              plan.push({ model, task, protocol, repeat, ...(arm && { arm }) });
            }
          }
        }
      }
    }
  }
  console.log(`${plan.length} runs to do (${data.runs.length} already recorded) -> ${args.out}`);

  let n = 0;
  for (const p of plan) {
    n += 1;
    const load1 = Number((loadavg()[0] ?? 0).toFixed(2));
    const result = await runOne(p.task, p.protocol, p.model, p.repeat, deps, {
      timeoutMs: args.timeoutMs,
      maxIterations: args.maxIterations,
      temperature: args.temperature,
      ...(args.seed !== undefined && { seed: args.seed + p.repeat - 1 }),
      ...(p.arm && { arm: p.arm }),
    });
    const rec: RunRecord = { ...result, load1 };
    if (guard) {
      data.meta.spend = { ...guard.ledger };
      // A refused call or an API error (bad key, rate limit) says nothing about the protocol: stop,
      // and leave the run unrecorded so --resume does it again.
      if (guard.tripped || (rec.backendErrors && !rec.timedOut)) {
        save(args.out, data);
        console.error(`stopped at ${p.task.id} ${p.protocol} #${p.repeat}: ${rec.error ?? 'backend error'}`);
        process.exitCode = 2;
        return;
      }
    }
    data.runs.push(rec);
    data.meta.updatedAt = new Date().toISOString();
    save(args.out, data);
    console.log(
      `[${n}/${plan.length}] ${p.model} ${p.task.id} ${p.protocol}${p.arm ? `/${p.arm.id}` : ''} #${p.repeat}: ` +
        `${rec.success ? 'ok' : 'FAIL'} calls=${rec.modelCalls} tools=${rec.toolCalls} ${(rec.wallMs / 1000).toFixed(1)}s` +
        (rec.error ? ` (${rec.error.slice(0, 80)})` : '')
    );
  }
  data.meta.complete = true;
  save(args.out, data);
  if (guard) {
    console.log(`booked $${guard.ledger.spentUsd.toFixed(4)} of $${String(args.maxUsd)} in ${guard.ledger.calls} calls`);
  }
  console.log('\n' + toMarkdown(data.runs, taskNames));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
