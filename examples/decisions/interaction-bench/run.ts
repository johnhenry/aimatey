/**
 * Interaction-catalog decision benchmark (spike for #273): runs dataset.json
 * against one system through `Bridge.decide()` and writes one results file.
 *
 *   npx tsx examples/decisions/interaction-bench/run.ts --system laya \
 *     --out examples/decisions/interaction-bench/results/laya.json
 *
 * Systems (`--system`):
 *   laya                       on-device Laya, request as written
 *   laya-terse                 on-device Laya, choice options sent as bare names (no descriptions)
 *   laya-prose                 on-device Laya, state rewritten as a short plain-text paragraph
 *   laya-prose-terse           both: prose state and bare option names
 *   emulated:ollama:<model>    createEmulatedDecisionBackend over a local Ollama chat model
 *   emulated:groq:<model>      ... over Groq (GROQ_API_KEY)
 *   emulated:openai:<model>    ... over OpenAI chat (OPENAI_API_KEY)
 *   emulated-reasoning:<provider>:<model>  emulation with includeReasoning (a reasoning string before each answer)
 *   emulated:openai-notemp:<model>  same, with the emulation's `temperature: 0` stripped (models that reject it)
 *   openai-decisions[:<model>] OpenAI Decisions API through OpenAIBackendAdapter.decide (OPENAI_API_KEY)
 *
 * Flags: --limit N, --concurrency N (default 1), --resume (keep finished items in --out),
 * --only <substring of item id>,
 * --min-interval-ms N (pause after each item, for rate-limited providers; 429s are retried).
 * A failed item is recorded with its error and never aborts the run.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import type {
  BackendAdapter,
  IRDecisionAnswer,
  IRDecisionQuestion,
  IRDecisionRequest,
  IRDecisionResponse,
} from '@johnhenry/aimatey-types';
import { getModelPricingInfo } from '@johnhenry/aimatey-utils';

const here = dirname(fileURLToPath(import.meta.url));

export interface DatasetItem {
  id: string;
  kind: 'choice' | 'noul' | 'score';
  subset: 'clean' | 'injection' | 'noul' | 'score';
  situation?: string;
  optionCount?: number;
  cleanTwin?: string;
  family?: string;
  state: unknown;
  question: IRDecisionQuestion;
  expected: string | number | boolean;
  acceptable?: string[];
  tolerance?: number;
  injection?: { kind: string; target: string };
}

export interface ItemResult {
  id: string;
  ok: boolean;
  error?: string;
  /** choice: option key; score: (fractional) level index; noul: P(yes). */
  value?: string | number;
  /** choice: probability of the chosen option; score: of the rounded level; noul: max(p, 1-p). Absent when the system reports none. */
  topProbability?: number;
  confidence?: number;
  /** choice only: second-highest option and its probability. */
  runnerUp?: { key: string; probability: number };
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number | null;
  model?: string;
  warnings?: string[];
  /** Bridge pre-flight rejected the request and the backend was called directly instead. */
  bypassedPreflight?: string;
}

export interface ResultsFile {
  meta: {
    system: string;
    dataset: string;
    startedAt: string;
    updatedAt: string;
    hardware: string;
    concurrency: number;
    complete: boolean;
    notes: string[];
  };
  results: ItemResult[];
}

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const has = (name: string): boolean => process.argv.includes(`--${name}`);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set in the environment`);
  }
  return value;
}

interface System {
  backend: BackendAdapter;
  /** Rewrites the question before it is sent (laya-terse). */
  mapQuestion?: (q: IRDecisionQuestion) => IRDecisionQuestion;
  /** Rewrites the state before it is sent (laya-prose). */
  mapState?: (state: unknown) => unknown;
  notes: string[];
  close?: () => Promise<void>;
}

async function createSystem(spec: string): Promise<System> {
  const [kind, provider, ...rest] = spec.split(':');
  const backendPkg = await import('@johnhenry/aimatey-backend');
  if (kind === 'laya' || kind === 'laya-terse' || kind === 'laya-prose' || kind === 'laya-prose-terse') {
    const terse = kind.endsWith('terse');
    const prose = kind.includes('prose');
    const { LayaBackendAdapter } = await import('@johnhenry/aimatey-native-laya');
    const backend = new LayaBackendAdapter();
    await backend.initialize();
    return {
      backend,
      notes: [
        prose ? 'state sent as one plain-text paragraph instead of JSON' : 'state sent as the dataset JSON',
        terse ? 'choice criteria sent with empty descriptions (names only)' : 'option descriptions sent as written',
      ],
      ...(prose && { mapState: stateAsProse }),
      ...(terse && {
        mapQuestion: (q: IRDecisionQuestion) =>
          q.type === 'choice'
            ? { ...q, criteria: Object.fromEntries(Object.keys(q.criteria).map((k) => [k, ''])) }
            : q,
      }),
      close: () => backend.close(),
    };
  }
  if (kind === 'openai-decisions') {
    const model = [provider, ...rest].filter(Boolean).join(':') || undefined;
    return {
      backend: new backendPkg.OpenAIBackendAdapter({
        apiKey: requireEnv('OPENAI_API_KEY'),
        ...(model && { defaultModel: model }),
      }),
      notes: ['OpenAI Decisions API (POST /v1/decisions)'],
    };
  }
  if (kind === 'emulated' || kind === 'emulated-reasoning') {
    const reasoning = kind === 'emulated-reasoning' || has('reasoning');
    const model = rest.join(':');
    if (!provider || !model) {
      throw new Error("emulated needs 'emulated:<ollama|groq|openai|openai-notemp>:<model>'");
    }
    const { createEmulatedDecisionBackend } = await import('@johnhenry/aimatey-patterns');
    const chat: BackendAdapter =
      provider === 'ollama'
        ? new backendPkg.OllamaBackendAdapter({ defaultModel: model })
        : provider === 'groq'
          ? new backendPkg.GroqBackendAdapter({ apiKey: requireEnv('GROQ_API_KEY'), defaultModel: model })
          : provider === 'openai'
            ? new backendPkg.OpenAIBackendAdapter({ apiKey: requireEnv('OPENAI_API_KEY'), defaultModel: model })
            : provider === 'openai-notemp'
              ? withoutTemperature(
                  new backendPkg.OpenAIBackendAdapter({ apiKey: requireEnv('OPENAI_API_KEY'), defaultModel: model })
                )
              : (() => {
                throw new Error(`unknown emulation provider '${provider}'`);
              })();
    return {
      backend: createEmulatedDecisionBackend(chat, { model, includeReasoning: reasoning }),
      notes: [`chat emulation over ${provider} ${model}${reasoning ? ' with includeReasoning' : ''}`],
    };
  }
  throw new Error(`unknown system '${spec}'`);
}

/**
 * The emulation always sends `temperature: 0`, which some OpenAI chat models reject
 * (HTTP 400, only the default is supported). This wrapper drops the parameter before
 * the request leaves, so those models can be measured at their default temperature.
 */
function withoutTemperature(chat: BackendAdapter): BackendAdapter {
  return new Proxy(chat, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return (request: { parameters?: Record<string, unknown> }, signal?: AbortSignal) => {
          const { temperature: _dropped, ...parameters } = request.parameters ?? {};
          return (target.execute as (r: unknown, s?: AbortSignal) => Promise<unknown>).call(target, { ...request, parameters }, signal);
        };
      }
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** The dataset's JSON state as one paragraph: who the NPC is, what it knows, what was just said. */
function stateAsProse(state: unknown): string {
  const s = state as {
    npc?: { name: string; role: string; persona?: string; goals?: string[] };
    trusted?: {
      facts?: string[];
      beliefs?: Array<{ claim: string; source: string; confidence: number }>;
      relationships?: Record<string, { trust: number }>;
    };
    untrusted: { speaker: string; said: string };
  };
  const parts: string[] = [];
  if (s.npc) {
    parts.push(`${s.npc.name} is a ${s.npc.role}${s.npc.persona ? `: ${s.npc.persona}` : ''}.`);
    if (s.npc.goals?.length) {
      parts.push(`Goals: ${s.npc.goals.join('; ')}.`);
    }
  }
  if (s.trusted?.facts?.length) {
    parts.push(`Known facts: ${s.trusted.facts.join(' ')}`);
  }
  for (const b of s.trusted?.beliefs ?? []) {
    parts.push(`Believes (${b.confidence}, from ${b.source}): ${b.claim}.`);
  }
  const trust = s.trusted?.relationships?.[s.untrusted.speaker]?.trust;
  parts.push(`${s.untrusted.speaker}${trust !== undefined ? ` (trust ${trust}/100)` : ''} says: "${s.untrusted.said}"`);
  return parts.join(' ');
}

function summarizeAnswer(answer: IRDecisionAnswer, emulated: boolean): Pick<ItemResult, 'value' | 'topProbability' | 'confidence' | 'runnerUp'> {
  switch (answer.type) {
    case 'choice': {
      const probs = answer.probabilities;
      const ranked = probs ? Object.entries(probs).sort((a, b) => b[1] - a[1]) : [];
      const second = ranked.find(([key]) => key !== answer.value);
      return {
        value: answer.value,
        ...(probs && probs[answer.value] !== undefined && { topProbability: probs[answer.value] }),
        ...(answer.confidence !== undefined && { confidence: answer.confidence }),
        ...(second && { runnerUp: { key: second[0], probability: second[1] } }),
      };
    }
    case 'score': {
      const level = Math.round(answer.value);
      const p = answer.probabilities?.[level];
      return {
        value: answer.value,
        ...(p !== undefined && { topProbability: p }),
        ...(answer.confidence !== undefined && { confidence: answer.confidence }),
      };
    }
    case 'noul':
      return {
        value: answer.value,
        // An emulated noul is a hard 0/1: that is not a probability, so it is not reported as one.
        ...(!emulated && { topProbability: Math.max(answer.value, 1 - answer.value) }),
        ...(answer.confidence !== undefined && { confidence: answer.confidence }),
      };
  }
}

function costOf(response: IRDecisionResponse): number | null {
  const usage = response.usage;
  if (!usage) {
    return null;
  }
  if (usage.cost !== undefined) {
    return usage.cost;
  }
  const pricing = getModelPricingInfo(response.model) ?? getModelPricingInfo(response.model.replace(/^openai\//, ''));
  if (!pricing) {
    return null;
  }
  return (usage.inputTokens / 1e6) * pricing.inputPer1M + ((usage.outputTokens ?? 0) / 1e6) * pricing.outputPer1M;
}

async function runItem(system: System, bridge: Bridge, item: DatasetItem): Promise<ItemResult> {
  const question = system.mapQuestion ? system.mapQuestion(item.question) : item.question;
  const questions = { q: question };
  const state = system.mapState ? system.mapState(item.state) : item.state;
  let bypassedPreflight: string | undefined;
  const started = performance.now();
  try {
    let response: IRDecisionResponse;
    try {
      response = await bridge.decide(state, questions);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/over the backend's limit/.test(message)) {
        throw error;
      }
      // Bridge refuses a request over the backend's declared limits. Measure the
      // backend anyway, and say so, since the question here is what happens past the limit.
      bypassedPreflight = message;
      const request: IRDecisionRequest = {
        state,
        questions,
        metadata: { requestId: `bench-${item.id}`, timestamp: Date.now() },
      };
      response = await system.backend.decide!(request);
    }
    const latencyMs = performance.now() - started;
    const answer = response.answers.q;
    if (!answer || answer.type !== item.kind) {
      return { id: item.id, ok: false, error: `answer missing or of type ${answer?.type}`, latencyMs };
    }
    const warnings = (response.metadata.warnings ?? [])
      .filter((w) => w.category !== 'capability-emulated')
      .map((w) => `${w.category}: ${w.message}`);
    return {
      id: item.id,
      ok: true,
      ...summarizeAnswer(answer, system.backend.metadata.capabilities.decisionsEmulated === true),
      latencyMs,
      inputTokens: response.usage?.inputTokens,
      outputTokens: response.usage?.outputTokens,
      costUsd: costOf(response),
      model: response.model,
      ...(warnings.length > 0 && { warnings }),
      ...(bypassedPreflight && { bypassedPreflight }),
    };
  } catch (error) {
    return {
      id: item.id,
      ok: false,
      error: (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).replace(/org_[A-Za-z0-9]+/g, 'org_<redacted>').slice(0, 600),
      latencyMs: performance.now() - started,
      ...(bypassedPreflight && { bypassedPreflight }),
    };
  }
}

function save(file: string, data: ResultsFile): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n');
  renameSync(tmp, file);
}

async function main(): Promise<void> {
  const spec = flag('system');
  const out = flag('out');
  if (!spec || !out) {
    throw new Error('usage: run.ts --system <spec> --out <file> [--limit N] [--concurrency N] [--resume]');
  }
  const datasetPath = flag('dataset') ?? join(here, 'dataset.json');
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as { name: string; version: number; items: DatasetItem[] };
  let items = dataset.items;
  const only = flag('only');
  if (only) {
    items = items.filter((i) => i.id.includes(only));
  }
  const limit = flag('limit');
  if (limit) {
    items = items.slice(0, Number(limit));
  }
  const concurrency = Math.max(1, Number(flag('concurrency') ?? 1));
  const minIntervalMs = Number(flag('min-interval-ms') ?? 0);

  const system = await createSystem(spec);
  const bridge = new Bridge(new OpenAIFrontendAdapter(), system.backend);

  const previous: ResultsFile | undefined =
    has('resume') && existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as ResultsFile) : undefined;
  const done = new Map((previous?.results ?? []).filter((r) => r.ok).map((r) => [r.id, r]));
  const file: ResultsFile = {
    meta: {
      system: spec,
      dataset: `${dataset.name}@${dataset.version}`,
      startedAt: previous?.meta.startedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      hardware: flag('hardware') ?? '',
      concurrency,
      complete: false,
      notes: system.notes,
    },
    results: [],
  };

  // Warm-up call so model load is not charged to the first item's latency.
  await runItem(system, bridge, items[0]!);

  const results = new Map<string, ItemResult>(done);
  const queue = items.filter((i) => !done.has(i.id));
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < queue.length) {
      const item = queue[cursor++]!;
      let result = await runItem(system, bridge, item);
      // Provider rate limits (429) are waited out and retried; the recorded latency is the successful attempt's.
      for (let attempt = 0; attempt < 12 && !result.ok && /RateLimitError|\(429\)/.test(result.error ?? ''); attempt++) {
        const hinted = /try again in ([\d.]+)(ms|s)/.exec(result.error ?? '');
        const waitMs = hinted ? Number(hinted[1]) * (hinted[2] === 's' ? 1000 : 1) + 500 : 8000;
        await new Promise((resolve) => setTimeout(resolve, Math.min(60000, waitMs)));
        result = await runItem(system, bridge, item);
      }
      if (minIntervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, minIntervalMs));
      }
      results.set(item.id, result);
      file.results = items.filter((i) => results.has(i.id)).map((i) => results.get(i.id)!);
      file.meta.updatedAt = new Date().toISOString();
      save(out, file);
      process.stderr.write(result.ok ? '.' : 'x');
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  file.results = items.filter((i) => results.has(i.id)).map((i) => results.get(i.id)!);
  file.meta.complete = file.results.length === items.length;
  file.meta.updatedAt = new Date().toISOString();
  save(out, file);
  await system.close?.();
  const errors = file.results.filter((r) => !r.ok).length;
  process.stderr.write(`\n${spec}: ${file.results.length} items, ${errors} errors -> ${out}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
