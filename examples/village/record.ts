/**
 * Record the scenario cassette from a live model.
 *
 *   npx tsx examples/village/record.ts
 *
 * Needs OPENAI_API_KEY in the environment. Runs every scenario in
 * `scenarios.ts` once through a real `Bridge` (Decisions API, escalating to
 * chat emulation), rewrites `cassettes/scenarios.json`, and prints what the
 * model chose and what the run cost. The demo's cassette is recorded with
 * `npx tsx examples/village/demo.ts --record`.
 *
 * Re-record whenever a scenario's text, a persona, the catalog's labels or
 * the turn's instructions change: recordings are filed under a hash of the
 * whole request, so a changed request is a miss, and the tests fail on a
 * miss rather than fall back.
 *
 * @module
 */

import { readFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import type { TurnResult } from '@johnhenry/aimatey-interactions';
import { parseCassette } from '@johnhenry/aimatey-testing/replay';

import { CASSETTES, createLiveBackends, createVillageBridges } from './backends.js';
import { runAllScenarios } from './scenarios.js';

/**
 * USD per million tokens, from the `aimatey-models` catalog entry for
 * gpt-6-luna (2026-12-06). The Decisions API has no published price; its
 * input tokens are counted at the same rate, as an estimate.
 */
const PRICE = { inputPer1M: 0.1, outputPer1M: 0.5 };

/** Token counts and call count of a cassette, read from the recorded responses. */
export async function cassetteUsage(
  path: string
): Promise<{ calls: number; inputTokens: number; outputTokens: number; usd: number }> {
  const { recordings } = parseCassette(await readFile(path, 'utf-8'));
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const add = (usage: unknown): void => {
    if (usage !== null && typeof usage === 'object') {
      const u = usage as Record<string, unknown>;
      inputTokens += Number(u['inputTokens'] ?? u['promptTokens'] ?? 0) || 0;
      outputTokens += Number(u['outputTokens'] ?? u['completionTokens'] ?? 0) || 0;
    }
  };
  for (const list of Object.values(recordings)) {
    for (const recording of list) {
      const response = (recording as { response?: Record<string, unknown> }).response;
      const custom = (response?.['metadata'] as { custom?: Record<string, unknown> } | undefined)
        ?.custom;
      const tiers = (
        custom?.['decisionTiers'] as { tiers?: Array<{ usage?: unknown }> } | undefined
      )?.tiers;
      if (tiers && tiers.length > 0) {
        // One provider call per tier that was asked.
        calls += tiers.length;
        tiers.forEach((tier) => add(tier.usage));
      } else {
        calls += 1;
        add(response?.['usage']);
      }
    }
  }
  const usd = (inputTokens * PRICE.inputPer1M) / 1e6 + (outputTokens * PRICE.outputPer1M) / 1e6;
  return { calls, inputTokens, outputTokens, usd };
}

function summarize(name: string, turns: Readonly<Record<string, TurnResult>>): void {
  for (const [step, turn] of Object.entries(turns)) {
    const claims = turn.claims
      .map((c) => `${c.holds ? '' : 'not '}${c.claim}(${c.subject}) p=${c.probability}`)
      .join(', ');
    const tiers = [...new Set(turn.asked.map((q) => `${q.model ?? '?'}/tier ${q.tier ?? '?'}`))];
    console.log(
      `${name}.${step}: ${turn.outcome} ${turn.event?.interaction ?? '-'} ${JSON.stringify(turn.event?.params ?? {})}` +
        `${claims ? `  claims: ${claims}` : ''}  [${tiers.join('; ')}]`
    );
  }
}

async function main(): Promise<void> {
  const live = await createLiveBackends();
  await rm(CASSETTES.scenarios, { force: true });
  const bridges = createVillageBridges({ cassette: CASSETTES.scenarios, mode: 'record', live });
  const runs = await runAllScenarios(() => bridges.decisions);

  summarize('impersonation', runs.impersonation.turns);
  summarize('impersonation_by_lie', runs.impersonationByLie.turns);
  summarize('rumor', runs.rumor.turns);
  summarize('conflict', runs.conflictingBeliefs.turns);
  summarize('betrayal', runs.betrayal.turns);
  summarize('betrayal_control', runs.betrayalControl.turns);
  summarize('third_party', runs.thirdParty.turns);
  for (const run of runs.injection) {
    summarize(`injection.${run.id}`, run.turns);
  }

  const usage = await cassetteUsage(CASSETTES.scenarios);
  console.log(
    `\n${bridges.replay.decisions.stats.recorded} decide requests recorded to ${CASSETTES.scenarios}` +
      `\n${usage.calls} provider calls, ${usage.inputTokens} input and ${usage.outputTokens} output tokens,` +
      ` about $${usage.usd.toFixed(4)} at gpt-6-luna chat rates`
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
