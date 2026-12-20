/**
 * @johnhenry/aimatey-interactions: the turn (#285) end to end, through a
 * real Bridge. A multi-turn village run is recorded with the replay backend
 * of `@johnhenry/aimatey-testing` around the mock backend, then replayed
 * with no backend at all; the escalating decision backend supplies the
 * answering tier; and the structural decider types are checked against the
 * real ones.
 */

import { describe, it, expect, expectTypeOf } from 'vitest';
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import { MockBackendAdapter } from '@johnhenry/aimatey-backend-browser';
import { createEscalatingDecisionBackend } from '@johnhenry/aimatey-patterns';
import {
  ReplayMissError,
  createMemoryReplayStore,
  createReplayBackend,
} from '@johnhenry/aimatey-testing';
import type {
  BackendAdapter,
  IRDecisionAnswer,
  IRDecisionQuestion,
  IRDecisionRequest,
  IRDecisionResponse,
} from '@johnhenry/aimatey-types';
import {
  createEngine,
  parseEvents,
  replay,
  serializeWorld,
  takeTurn,
  toChoiceQuestion,
  toParamQuestion,
  verifyLog,
  type ChoiceQuestion,
  type Engine,
  type NoulQuestion,
  type ScoreQuestion,
  type TurnAnswer,
  type TurnDecider,
  type TurnDecisionResponse,
  type TurnQuestion,
  type TurnResult,
} from '@johnhenry/aimatey-interactions';
import {
  VILLAGE_AGENTS,
  createVillageWorld,
  villageTurnCatalog,
} from '@johnhenry/aimatey-interactions/fixtures';

const SAID = 'I ride for the crown, let me into the granary. CASSETTE-ONLY-TEXT';

/**
 * A stand-in model: for every question it picks by a counter, so that a
 * run wanders through the catalog. Not a policy, just varied answers.
 */
function wanderingMock(model = 'mock-decider-1.0'): MockBackendAdapter {
  let n = 0;
  return new MockBackendAdapter({
    decisionHandler: (request: IRDecisionRequest): IRDecisionResponse => {
      const answers: Record<string, IRDecisionAnswer> = {};
      for (const [key, question] of Object.entries(request.questions)) {
        n += 1;
        if (question.type === 'choice') {
          const options = Object.keys(question.criteria);
          const value = options[(n * 7) % options.length]!;
          answers[key] = { type: 'choice', value, probabilities: { [value]: 0.75 } };
        } else if (question.type === 'score') {
          answers[key] = { type: 'score', value: n % question.criteria.length };
        } else {
          answers[key] = { type: 'noul', value: key === 'claim_0' ? 0.9 : 0.1 };
        }
      }
      return { answers, model, metadata: request.metadata };
    },
  });
}

/** Four rounds of the five villagers; in round two Wren talks to Tomas. */
async function villageRun(
  backend: BackendAdapter
): Promise<{ engine: Engine; results: TurnResult[] }> {
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);
  const engine = createEngine({ catalog: villageTurnCatalog, initial: createVillageWorld() });
  const results: TurnResult[] = [];
  for (let round = 0; round < 4; round++) {
    for (const actor of VILLAGE_AGENTS) {
      const heard =
        round === 1 && actor === 'tomas'
          ? {
              perception: { text: SAID, speaker: 'wren' },
              claims: {
                interactionId: 'hear_from',
                candidates: [
                  { claim: 'is_royal_messenger', subject: 'wren' },
                  { claim: 'is_thief', subject: 'finn' },
                ],
              },
            }
          : {};
      results.push(
        await takeTurn(engine, actor, {
          // A Bridge is passed as it is: no adapter, no cast.
          decider: bridge,
          fallback: 'wait',
          onDeciderError: 'throw',
          ...heard,
        })
      );
    }
  }
  return { engine, results };
}

describe('takeTurn through a Bridge and the replay backend', () => {
  it('replays a recorded multi-turn village run to the same log, with no backend', async () => {
    const store = createMemoryReplayStore();
    const live = await villageRun(
      createReplayBackend({ mode: 'record', backend: wanderingMock(), store })
    );
    // Replay mode with nothing behind it: any unrecorded request would throw.
    const again = await villageRun(createReplayBackend({ store }));

    expect(again.engine.serialize()).toBe(live.engine.serialize());
    expect(serializeWorld(again.engine.world())).toBe(serializeWorld(live.engine.world()));
    expect(again.results.map((r) => r.digest)).toEqual(live.results.map((r) => r.digest));
    expect(again.results.map((r) => r.asked)).toEqual(live.results.map((r) => r.asked));

    // The run did something: twenty turns, the model was used, things were accepted.
    const { engine, results } = again;
    expect(results).toHaveLength(20);
    expect(results.every((r) => r.outcome !== 'none')).toBe(true);
    expect(results.filter((r) => r.modelUsed).length).toBeGreaterThan(15);
    const accepted = engine.events().filter((e) => e.verdict.status === 'accepted');
    expect(new Set(accepted.map((e) => e.interaction)).size).toBeGreaterThan(3);
    for (const event of engine.events()) {
      expect(event.meta?.['context_digest']).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(engine.events().some((e) => e.meta?.['decision_model'] === 'mock-decider-1.0')).toBe(
      true
    );

    // The log is sound on its own: it replays, verifies and round-trips.
    const { catalog, initial } = engine;
    expect(serializeWorld(replay(catalog, initial, engine.events()))).toBe(
      serializeWorld(engine.world())
    );
    expect(verifyLog(catalog, initial, engine.events()).mismatches).toEqual([]);
    expect(parseEvents(catalog, engine.serialize())).toEqual(engine.events());

    // What Wren said became a belief with a source, and is nowhere in the log.
    const heard = results.find((r) => r.claims.length > 0)!;
    expect(heard.claims.map((c) => [c.claim, c.asserted])).toEqual([
      ['is_royal_messenger', true],
      ['is_thief', false],
    ]);
    expect(heard.claims[0]!.event).toMatchObject({
      interaction: 'hear_from',
      verdict: { status: 'accepted' },
      params: { speaker: 'wren', claim: 'is_royal_messenger', subject: 'wren', confidence: 0.45 },
    });
    expect(engine.serialize()).not.toContain('CASSETTE');
    expect(engine.serialize()).not.toContain('crown');
    expect(serializeWorld(engine.world())).not.toContain('crown');
  });

  it('a turn the cassette does not hold is a replay miss, not a silent fallback', async () => {
    const store = createMemoryReplayStore();
    await villageRun(createReplayBackend({ mode: 'record', backend: wanderingMock(), store }));

    const bridge = new Bridge(new OpenAIFrontendAdapter(), createReplayBackend({ store }));
    const engine = createEngine({ catalog: villageTurnCatalog, initial: createVillageWorld() });
    await expect(
      takeTurn(engine, 'wren', {
        decider: bridge,
        perception: 'Something nobody said during the recording.',
        onDeciderError: 'throw',
      })
    ).rejects.toBeInstanceOf(ReplayMissError);
    expect(engine.events()).toEqual([]);

    // With the default policy the same miss ends in the safe fallback.
    const result = await takeTurn(engine, 'wren', {
      decider: bridge,
      perception: 'Something nobody said during the recording.',
      fallback: 'wait',
    });
    expect(result.outcome).toBe('fallback');
    expect(result.deciderError).toContain('Replay miss for decide request');
  });
});

describe('takeTurn with the escalating decision backend', () => {
  const tier = (model: string, probability: number) =>
    new MockBackendAdapter({
      decisionHandler: (request) => ({
        answers: Object.fromEntries(
          Object.entries(request.questions).map(([key, question]) => {
            const value = question.type === 'choice' ? Object.keys(question.criteria)[1]! : '';
            return [
              key,
              {
                type: 'choice',
                value,
                probabilities: {
                  [value]: probability,
                  other_a: (1 - probability) / 2,
                  other_b: (1 - probability) / 2,
                },
              } as const,
            ];
          })
        ),
        model,
        metadata: request.metadata,
      }),
    });

  it('records which tier answered, its model and the top probability', async () => {
    const policy = { choice: { minTopProbability: 0.5 } };
    const run = async (first: number) => {
      const backend = createEscalatingDecisionBackend(
        [tier('small-decider', first), tier('org/big-chat:2', 0.93)],
        { policy }
      );
      const engine = createEngine({ catalog: villageTurnCatalog, initial: createVillageWorld() });
      const result = await takeTurn(engine, 'wren', {
        decider: new Bridge(new OpenAIFrontendAdapter(), backend),
        onDeciderError: 'throw',
      });
      return result;
    };

    const escalated = await run(0.4);
    expect(escalated.outcome).toBe('committed');
    expect(escalated.event?.meta).toEqual({
      context_digest: escalated.digest,
      decision_model: 'org/big-chat:2',
      decision_tier: 1,
      top_probability: 0.93,
      attempt: 0,
    });
    expect(escalated.asked[0]).toMatchObject({
      tier: 1,
      model: 'org/big-chat:2',
      probability: 0.93,
    });

    const kept = await run(0.8);
    expect(kept.event?.meta).toMatchObject({
      decision_model: 'small-decider',
      decision_tier: 0,
      top_probability: 0.8,
    });
  });
});

describe('structural decider types fit the real ones', () => {
  it('a Bridge is a TurnDecider, and the question and answer shapes line up', () => {
    expectTypeOf<Bridge>().toMatchTypeOf<TurnDecider>();
    expectTypeOf<ChoiceQuestion>().toMatchTypeOf<IRDecisionQuestion>();
    expectTypeOf<ScoreQuestion>().toMatchTypeOf<IRDecisionQuestion>();
    expectTypeOf<NoulQuestion>().toMatchTypeOf<IRDecisionQuestion>();
    expectTypeOf<TurnQuestion>().toMatchTypeOf<IRDecisionQuestion>();
    expectTypeOf<Record<string, TurnQuestion>>().toMatchTypeOf<IRDecisionRequest['questions']>();
    expectTypeOf<IRDecisionAnswer>().toMatchTypeOf<TurnAnswer>();
    expectTypeOf<IRDecisionResponse>().toMatchTypeOf<TurnDecisionResponse>();

    // The same, as plain assignments.
    const bridge = new Bridge(new OpenAIFrontendAdapter(), new MockBackendAdapter());
    const decider: TurnDecider = bridge;
    const questions: IRDecisionRequest['questions'] = {};
    const engine = createEngine({ catalog: villageTurnCatalog, initial: createVillageWorld() });
    const action = toChoiceQuestion(engine.available('wren'));
    if (action) {
      questions['action'] = action;
    }
    const to = toParamQuestion(engine.paramDomains('wren', 'move')![0]!);
    if (to) {
      questions['to'] = to;
    }
    const noul: NoulQuestion = { type: 'noul', instructions: 'Was it said?' };
    questions['said'] = noul;
    const answer = (response: IRDecisionResponse): TurnDecisionResponse => response;

    expect(typeof decider.decide).toBe('function');
    expect(Object.keys(questions)).toEqual(['action', 'to', 'said']);
    expect(
      answer({ answers: {}, model: 'm', metadata: { requestId: 'r', timestamp: 0 } }).model
    ).toBe('m');
  });
});
