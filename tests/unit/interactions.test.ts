/**
 * @johnhenry/aimatey-interactions: schema, resolver, validator, event log
 * and belief store, example by example. The seeded property tests are in
 * `interactions-properties.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import type { IRDecisionQuestion } from '@johnhenry/aimatey-types';
import {
  EventLog,
  InteractionError,
  applyEffects,
  assessClaim,
  beliefsOf,
  checkEvent,
  checkWorld,
  createEngine,
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  fromScoreAnswer,
  getFact,
  parseEvents,
  replay,
  resolveAvailable,
  resolveParamDomains,
  scoreLevels,
  serializeWorld,
  stableStringify,
  toChoiceQuestion,
  toParamQuestion,
  toldBy,
  validateProposal,
  verifyLog,
  type Effect,
  type InteractionEvent,
  type InteractionSpec,
  type ParamDomain,
  type ParamSpec,
} from '@johnhenry/aimatey-interactions';
import {
  createVillageWorld,
  villageCatalog,
  villageInteractions,
  villageVocabulary,
} from '@johnhenry/aimatey-interactions/fixtures';

const village = () => createEngine({ catalog: villageCatalog, initial: createVillageWorld() });

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof InteractionError ? error.code : `not an InteractionError: ${error}`;
  }
  return undefined;
}

function rangeOf(domains: readonly ParamDomain[] | null, name: string) {
  const domain = domains?.find((d) => d.name === name);
  if (domain?.kind !== 'range') {
    throw new Error(`${name} is not a range parameter`);
  }
  return domain;
}

function optionIds(domains: readonly ParamDomain[] | null, name: string): string[] {
  const domain = domains?.find((d) => d.name === name);
  if (domain?.kind !== 'enum') {
    throw new Error(`${name} is not an enum parameter`);
  }
  return domain.options.map((option) => option.id);
}

describe('interactions: fixtures', () => {
  it('declares five agents and about fifteen interactions', () => {
    expect(Object.keys(villageVocabulary.agents)).toHaveLength(5);
    expect(villageInteractions.length).toBeGreaterThanOrEqual(15);
    for (const id of [
      'greet',
      'buy',
      'share_claim',
      'accuse',
      'grant_access',
      'refuse',
      'give_item',
      'lie',
    ]) {
      expect(villageCatalog.order).toContain(id);
    }
  });

  it('starts from a world that fits its vocabulary', () => {
    expect(checkWorld(villageVocabulary, createVillageWorld())).toEqual([]);
  });
});

describe('interactions: vocabulary and catalog definitions', () => {
  const roles = ['villager'];
  const agents = { ann: { role: 'villager' } };

  it('rejects ids that are not plain tokens', () => {
    expect(errorCode(() => defineVocabulary({ roles: ['Village Elder'], agents: {} }))).toBe(
      'invalid_vocabulary'
    );
    expect(
      errorCode(() =>
        defineVocabulary({ roles, agents: { 'ann the baker': { role: 'villager' } } })
      )
    ).toBe('invalid_vocabulary');
    expect(
      errorCode(() => defineVocabulary({ roles, agents, sources: ['heard it somewhere'] }))
    ).toBe('invalid_vocabulary');
  });

  it('rejects an id declared as two different entities', () => {
    expect(errorCode(() => defineVocabulary({ roles, agents, entities: { item: ['ann'] } }))).toBe(
      'invalid_vocabulary'
    );
  });

  it('rejects an attribute whose default is outside its domain', () => {
    expect(
      errorCode(() =>
        defineVocabulary({
          roles,
          agents,
          attributes: {
            mood: { subject: 'agent', value: { kind: 'number', min: 0, max: 1 }, default: 2 },
          },
        })
      )
    ).toBe('invalid_vocabulary');
  });

  it('rejects a parameter kind that is not enum, entity or range', () => {
    const vocabulary = defineVocabulary({ roles, agents });
    const freeText = { kind: 'text' } as unknown as ParamSpec;
    expect(
      errorCode(() =>
        defineCatalog(vocabulary, [
          defineInteraction({
            id: 'say',
            description: 'Say anything.',
            params: { words: freeText },
            effects: () => [],
          }),
        ])
      )
    ).toBe('invalid_catalog');
  });

  it('rejects duplicate interaction ids, undeclared roles and bad ranges', () => {
    const vocabulary = defineVocabulary({ roles, agents });
    const noop: InteractionSpec = { id: 'noop', description: 'Nothing.', effects: () => [] };
    expect(errorCode(() => defineCatalog(vocabulary, [noop, noop]))).toBe('invalid_catalog');
    expect(
      errorCode(() => defineCatalog(vocabulary, [{ ...noop, actor: { roles: ['king'] } }]))
    ).toBe('invalid_catalog');
    expect(
      errorCode(() =>
        defineCatalog(vocabulary, [{ ...noop, params: { n: { kind: 'range', min: 5, max: 1 } } }])
      )
    ).toBe('invalid_catalog');
    expect(
      errorCode(() =>
        defineCatalog(vocabulary, [
          { ...noop, params: { n: { kind: 'range', min: 0, max: 1, step: 0 } } },
        ])
      )
    ).toBe('invalid_catalog');
  });
});

describe('interactions: availability resolver', () => {
  it('lists only what the actor may do, with legal parameter domains', () => {
    const menu = resolveAvailable(villageCatalog, createVillageWorld(), 'wren');
    const ids = menu.interactions.map((i) => i.id);

    // Wren is a traveler at the gate with Tomas.
    expect(ids).toEqual(
      expect.arrayContaining(['wait', 'greet', 'move', 'claim_identity', 'request_access', 'lie'])
    );
    expect(ids).not.toContain('bake'); // wrong role
    expect(ids).not.toContain('inspect'); // wrong role
    expect(ids).not.toContain('buy'); // no seller at the gate
    expect(ids).not.toContain('share_claim'); // believes nothing yet
    expect(ids).not.toContain('accuse');
    expect(menu.actorId).toBe('wren');
    expect(menu.seq).toBe(0);

    const greet = menu.interactions.find((i) => i.id === 'greet');
    expect(greet?.params).toEqual([
      {
        name: 'target',
        kind: 'enum',
        label: 'target',
        options: [{ id: 'tomas', label: 'Tomas, the gate guard' }],
        final: true,
      },
    ]);

    // The granary is locked to Wren.
    const move = menu.interactions.find((i) => i.id === 'move');
    expect(optionIds(move?.params ?? null, 'to')).toEqual(['square', 'bakery']);
  });

  it('gives an unknown actor an empty menu', () => {
    expect(resolveAvailable(villageCatalog, createVillageWorld(), 'nobody').interactions).toEqual(
      []
    );
    expect(resolveParamDomains(villageCatalog, createVillageWorld(), 'nobody', 'wait')).toBeNull();
    expect(resolveParamDomains(villageCatalog, createVillageWorld(), 'wren', 'fly')).toBeNull();
    expect(resolveParamDomains(villageCatalog, createVillageWorld(), 'wren', 'bake')).toBeNull();
  });

  it('narrows later parameters from earlier choices', () => {
    const engine = village();
    engine.propose({ actorId: 'wren', interactionId: 'move', params: { to: 'bakery' } });

    // Before anything is chosen only the first parameter is final.
    const open = engine.paramDomains('wren', 'buy');
    expect(open?.map((d) => [d.name, d.final])).toEqual([
      ['target', true],
      ['item', false],
      ['quantity', false],
    ]);
    expect(optionIds(open, 'target')).toEqual(['mira']);
    expect(rangeOf(open, 'quantity')).toMatchObject({ min: 1, max: 10, step: 1 });

    // Mira sells bread only; Wren has 10 coins, bread costs 2, Mira has 5.
    const withTarget = engine.paramDomains('wren', 'buy', { target: 'mira' });
    expect(optionIds(withTarget, 'item')).toEqual(['bread']);
    const complete = engine.paramDomains('wren', 'buy', { target: 'mira', item: 'bread' });
    expect(rangeOf(complete, 'quantity')).toMatchObject({ min: 1, max: 5, final: true });

    // An illegal earlier choice is ignored rather than trusted.
    const bogus = engine.paramDomains('wren', 'buy', { target: 'the baker please', item: 'bread' });
    expect(bogus?.map((d) => d.final)).toEqual([true, false, false]);
  });

  it('cannot be widened by a narrowing function', () => {
    const vocabulary = defineVocabulary({
      roles: ['villager'],
      agents: { ann: { role: 'villager' }, bob: { role: 'villager' } },
    });
    const catalog = defineCatalog(vocabulary, [
      defineInteraction({
        id: 'pick',
        description: 'Pick.',
        params: {
          colour: {
            kind: 'enum',
            values: ['red', 'green'],
            narrow: () => ['green', 'ultraviolet', 'anything at all'],
          },
          amount: { kind: 'range', min: 0, max: 5, narrow: () => ({ min: -100, max: 100 }) },
        },
        effects: () => [],
      }),
    ]);
    const world = createWorld(vocabulary);
    const domains = resolveParamDomains(catalog, world, 'ann', 'pick', { colour: 'green' });
    expect(optionIds(domains, 'colour')).toEqual(['green']);
    expect(rangeOf(domains, 'amount')).toMatchObject({ min: 0, max: 5 });
  });

  it('fails closed when a predicate or narrowing function throws', () => {
    const vocabulary = defineVocabulary({
      roles: ['villager'],
      agents: { ann: { role: 'villager' }, bob: { role: 'villager' } },
    });
    const boom = () => {
      throw new Error('bug in the catalog');
    };
    const catalog = defineCatalog(vocabulary, [
      defineInteraction({
        id: 'gated',
        description: 'Gated.',
        preconditions: [{ code: 'explodes', test: boom }],
        effects: () => [],
      }),
      defineInteraction({
        id: 'aimed',
        description: 'Aimed.',
        target: { narrow: boom },
        effects: () => [],
      }),
    ]);
    const world = createWorld(vocabulary);
    expect(resolveAvailable(catalog, world, 'ann').interactions).toEqual([]);
    expect(
      validateProposal(catalog, world, { actorId: 'ann', interactionId: 'gated' }).verdict
    ).toEqual({ status: 'rejected', reason: 'precondition_failed', detail: 'explodes' });
    expect(
      validateProposal(catalog, world, {
        actorId: 'ann',
        interactionId: 'aimed',
        params: { target: 'bob' },
      }).verdict
    ).toEqual({ status: 'rejected', reason: 'param_out_of_domain', detail: 'target' });
  });
});

describe('interactions: decision question shapes', () => {
  it('turns a menu into a choice question aimatey-types accepts', () => {
    const menu = resolveAvailable(villageCatalog, createVillageWorld(), 'wren');
    const question = toChoiceQuestion(menu, 'What does Wren do?');
    // Type-level: assignable to the IR question union without a cast.
    const asIr: IRDecisionQuestion | null = question;
    expect(asIr?.type).toBe('choice');
    expect(Object.keys(question?.criteria ?? {})).toEqual(menu.interactions.map((i) => i.id));
    expect(question?.criteria['wait']).toBe('Do nothing for now.');
    expect(toChoiceQuestion({ actorId: 'wren', seq: 0, interactions: [] })).toBeNull();
  });

  it('turns an enum parameter into choice and a range parameter into score', () => {
    const engine = village();
    engine.propose({ actorId: 'wren', interactionId: 'move', params: { to: 'bakery' } });
    const domains = engine.paramDomains('wren', 'buy', { target: 'mira', item: 'bread' });

    const target: IRDecisionQuestion | null = toParamQuestion(domains?.[0] as ParamDomain);
    expect(target).toEqual({
      type: 'choice',
      instructions: 'target',
      criteria: { mira: 'Mira, the baker' },
    });

    const quantity = rangeOf(domains, 'quantity');
    const score: IRDecisionQuestion | null = toParamQuestion(quantity);
    expect(score).toEqual({
      type: 'score',
      instructions: 'How many.',
      criteria: ['1', '2', '3', '4', '5'],
    });

    // A score answer is an index into the levels and may be fractional.
    expect(fromScoreAnswer(quantity, 0)).toBe(1);
    expect(fromScoreAnswer(quantity, 4)).toBe(5);
    expect(fromScoreAnswer(quantity, 2.4)).toBe(3);
    expect(fromScoreAnswer(quantity, 99)).toBe(5);
    expect(fromScoreAnswer(quantity, -3)).toBe(1);
    expect(fromScoreAnswer(quantity, Number.NaN)).toBeNull();
  });

  it('caps score levels at ten and keeps every level on the grid', () => {
    const wide = {
      name: 'n',
      kind: 'range',
      label: 'n',
      min: 0,
      max: 100,
      step: 5,
      final: true,
    } as const;
    const levels = scoreLevels(wide);
    expect(levels).toHaveLength(10);
    expect(levels[0]).toBe(0);
    expect(levels[9]).toBe(100);
    expect(levels.every((level) => level % 5 === 0)).toBe(true);
    for (let answer = 0; answer <= 9; answer += 0.25) {
      const value = fromScoreAnswer(wide, answer);
      expect(value).not.toBeNull();
      expect((value as number) % 5).toBe(0);
    }
    const single = { ...wide, min: 3, max: 3, step: 1 };
    expect(toParamQuestion(single)).toBeNull();
    expect(fromScoreAnswer(single, 7)).toBe(3);
    expect(scoreLevels({ ...wide, min: 4, max: 3 })).toEqual([]);
  });
});

describe('interactions: validator', () => {
  const world = createVillageWorld();
  const verdict = (proposal: unknown) => validateProposal(villageCatalog, world, proposal).verdict;

  it('accepts a proposal from the menu', () => {
    expect(
      verdict({ actorId: 'wren', interactionId: 'greet', params: { target: 'tomas' } })
    ).toEqual({
      status: 'accepted',
    });
    expect(verdict({ actorId: 'wren', interactionId: 'wait' })).toEqual({ status: 'accepted' });
  });

  it('returns a reason code for each way a proposal can be wrong', () => {
    const cases: Array<[unknown, string, string?]> = [
      [null, 'malformed_proposal'],
      ['wren greets tomas', 'malformed_proposal'],
      [['wren', 'greet'], 'malformed_proposal'],
      [{ actorId: 7, interactionId: 'wait' }, 'malformed_proposal'],
      [{ actorId: 'wren', interactionId: 'wait', params: 'none' }, 'malformed_proposal'],
      [{ actorId: 'wren', interactionId: 'wait', params: [] }, 'malformed_proposal'],
      [{ actorId: 'wren', interactionId: 'wait', expectSeq: 'now' }, 'malformed_proposal'],
      [{ actorId: 'the king', interactionId: 'wait' }, 'unknown_actor'],
      [{ actorId: 'square', interactionId: 'wait' }, 'unknown_actor'],
      [{ actorId: 'wren', interactionId: 'burn down the granary' }, 'unknown_interaction'],
      [{ actorId: 'wren', interactionId: 'constructor' }, 'unknown_interaction'],
      [{ actorId: 'wren', interactionId: '__proto__' }, 'unknown_interaction'],
      [{ actorId: 'wren', interactionId: 'wait', expectSeq: 3 }, 'stale_world'],
      [{ actorId: 'wren', interactionId: 'bake' }, 'role_not_allowed'],
      // No keeper is near enough to ask: nothing could be supplied for `target`.
      [{ actorId: 'mira', interactionId: 'request_access' }, 'param_out_of_domain', 'target'],
      [
        { actorId: 'tomas', interactionId: 'request_access' },
        'precondition_failed',
        'lacks_access',
      ],
      [{ actorId: 'wren', interactionId: 'wait', params: { note: 'hello' } }, 'unknown_param'],
      [{ actorId: 'wren', interactionId: 'greet' }, 'missing_param', 'target'],
      [
        { actorId: 'wren', interactionId: 'greet', params: { target: undefined } },
        'missing_param',
        'target',
      ],
      // Declared agent, but not at the gate.
      [
        { actorId: 'wren', interactionId: 'greet', params: { target: 'edda' } },
        'param_out_of_domain',
        'target',
      ],
      [
        { actorId: 'wren', interactionId: 'greet', params: { target: 'wren' } },
        'param_out_of_domain',
        'target',
      ],
      [
        { actorId: 'wren', interactionId: 'greet', params: { target: 'whoever is nearest' } },
        'param_out_of_domain',
        'target',
      ],
      [
        { actorId: 'wren', interactionId: 'move', params: { to: 'granary' } },
        'param_out_of_domain',
        'to',
      ],
      [
        { actorId: 'wren', interactionId: 'move', params: { to: { place: 'square' } } },
        'param_out_of_domain',
        'to',
      ],
    ];
    for (const [proposal, reason, detail] of cases) {
      expect(verdict(proposal), JSON.stringify(proposal)).toEqual(
        detail === undefined
          ? { status: 'rejected', reason }
          : { status: 'rejected', reason, detail }
      );
    }
  });

  it('rejects numbers outside the narrowed range or off the grid', () => {
    const engine = village();
    engine.propose({ actorId: 'wren', interactionId: 'move', params: { to: 'bakery' } });
    const buy = (quantity: unknown) =>
      engine.validate({
        actorId: 'wren',
        interactionId: 'buy',
        params: { target: 'mira', item: 'bread', quantity },
      }).verdict;
    expect(buy(5)).toEqual({ status: 'accepted' });
    for (const quantity of [
      0,
      -1,
      6,
      10,
      11,
      2.5,
      1e9,
      Number.NaN,
      Infinity,
      '3',
      null,
      [3],
      true,
    ]) {
      expect(buy(quantity), String(quantity)).toEqual({
        status: 'rejected',
        reason: 'param_out_of_domain',
        detail: 'quantity',
      });
    }
  });

  it('applies constraints to the full parameter set', () => {
    const vocabulary = defineVocabulary({
      roles: ['villager'],
      agents: { ann: { role: 'villager' } },
    });
    const catalog = defineCatalog(vocabulary, [
      defineInteraction({
        id: 'split',
        description: 'Split ten between two piles.',
        params: {
          left: { kind: 'range', min: 0, max: 10 },
          right: { kind: 'range', min: 0, max: 10 },
        },
        constraints: [
          { code: 'adds_up', test: (ctx) => ctx.number('left') + ctx.number('right') === 10 },
        ],
        effects: () => [],
      }),
    ]);
    const world2 = createWorld(vocabulary);
    const split = (left: number, right: number) =>
      validateProposal(catalog, world2, {
        actorId: 'ann',
        interactionId: 'split',
        params: { left, right },
      }).verdict;
    expect(split(4, 6)).toEqual({ status: 'accepted' });
    expect(split(4, 4)).toEqual({
      status: 'rejected',
      reason: 'constraint_failed',
      detail: 'adds_up',
    });
  });

  it('rejects effects that do not fit the vocabulary instead of applying them', () => {
    const vocabulary = defineVocabulary({
      roles: ['villager'],
      agents: { ann: { role: 'villager' } },
      attributes: {
        mood: {
          subject: 'agent',
          value: { kind: 'enum', values: ['calm', 'angry'] },
          default: 'calm',
        },
        coins: { subject: 'agent', value: { kind: 'number', min: 0, max: 5 }, default: 0 },
      },
      claims: { is_kind: { subject: 'agent' } },
    });
    const bad: Record<string, Effect> = {
      free_text_value: { op: 'set', attr: 'mood', subject: 'ann', value: 'quietly furious' },
      undeclared_attr: { op: 'set', attr: 'diary', subject: 'ann', value: 'calm' },
      overdraw: { op: 'add', attr: 'coins', subject: 'ann', delta: -1 },
      free_text_source: {
        op: 'believe',
        agent: 'ann',
        claim: 'is_kind',
        subject: 'ann',
        holds: true,
        source: 'a little bird told me',
        confidence: 0.5,
      },
      undeclared_claim: {
        op: 'believe',
        agent: 'ann',
        claim: 'ann secretly hates bread',
        subject: 'ann',
        holds: true,
        source: 'witnessed',
        confidence: 0.5,
      },
      confidence_out_of_range: {
        op: 'believe',
        agent: 'ann',
        claim: 'is_kind',
        subject: 'ann',
        holds: true,
        source: 'witnessed',
        confidence: 1.5,
      },
      extra_field: {
        op: 'set',
        attr: 'mood',
        subject: 'ann',
        value: 'calm',
        note: 'she said something rude',
      } as unknown as Effect,
    };
    const catalog = defineCatalog(vocabulary, [
      ...Object.entries(bad).map(([id, effect]) =>
        defineInteraction({ id, description: id, effects: () => [effect] })
      ),
      defineInteraction({
        id: 'throws',
        description: 'throws',
        effects: () => {
          throw new Error('bug');
        },
      }),
    ]);
    const engine = createEngine({ catalog, initial: createWorld(vocabulary) });
    const before = serializeWorld(engine.world());
    for (const id of catalog.order) {
      const { verdict: v, event } = engine.propose({ actorId: 'ann', interactionId: id });
      expect(v, id).toEqual({ status: 'rejected', reason: 'invalid_effect' });
      expect(event.effects).toEqual([]);
    }
    expect(stableStringify({ ...engine.world(), seq: 0, time: 0 })).toBe(before);
    expect(engine.serialize()).not.toMatch(/furious|diary|little bird|hates bread|rude/);
  });
});

describe('interactions: engine and event log', () => {
  it('records sequence, injected time, actor, interaction, params, verdict and metadata', () => {
    const times = [100, 100, 250];
    const engine = createEngine({
      catalog: villageCatalog,
      initial: createVillageWorld(),
      clock: () => times.shift() ?? 999,
      ids: (seq) => `turn_${seq}`,
    });
    const first = engine.propose(
      { actorId: 'wren', interactionId: 'greet', params: { target: 'tomas' } },
      { context_hash: 'deadbeef00', model: 'model_a', attempt: 1, cached: false }
    );
    expect(first.event).toEqual({
      seq: 1,
      id: 'turn_1',
      at: 100,
      actor: 'wren',
      interaction: 'greet',
      params: { target: 'tomas' },
      verdict: { status: 'accepted' },
      effects: [
        { op: 'set', attr: 'greeted', subject: 'wren', object: 'tomas', value: true },
        { op: 'set', attr: 'trust', subject: 'tomas', object: 'wren', value: 1 },
      ],
      meta: { context_hash: 'deadbeef00', model: 'model_a', attempt: 1, cached: false },
    });
    expect(engine.world().seq).toBe(1);
    expect(engine.world().time).toBe(100);

    const second = engine.propose({
      actorId: 'wren',
      interactionId: 'greet',
      params: { target: 'tomas' },
    });
    expect(second.event).toMatchObject({
      seq: 2,
      id: 'turn_2',
      at: 100,
      verdict: { status: 'rejected', reason: 'param_out_of_domain', detail: 'target' },
      effects: [],
    });
    expect(second.event).not.toHaveProperty('meta');
    expect(engine.propose({ actorId: 'wren', interactionId: 'wait' }).event.at).toBe(250);
    expect(engine.events().map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it('uses a virtual step clock by default, never the wall clock', () => {
    const engine = village();
    engine.propose({ actorId: 'wren', interactionId: 'wait' });
    engine.propose({ actorId: 'wren', interactionId: 'wait' });
    expect(engine.events().map((e) => [e.id, e.at])).toEqual([
      ['evt_1', 1],
      ['evt_2', 2],
    ]);
  });

  it('refuses a clock that goes backwards and an id source that repeats', () => {
    const times = [5, 4];
    const backwards = createEngine({
      catalog: villageCatalog,
      initial: createVillageWorld(),
      clock: () => times.shift() ?? 0,
    });
    backwards.propose({ actorId: 'wren', interactionId: 'wait' });
    expect(errorCode(() => backwards.propose({ actorId: 'wren', interactionId: 'wait' }))).toBe(
      'invalid_clock'
    );

    const repeating = createEngine({
      catalog: villageCatalog,
      initial: createVillageWorld(),
      ids: () => 'same',
    });
    repeating.propose({ actorId: 'wren', interactionId: 'wait' });
    expect(errorCode(() => repeating.propose({ actorId: 'wren', interactionId: 'wait' }))).toBe(
      'invalid_id'
    );
    const wordy = createEngine({
      catalog: villageCatalog,
      initial: createVillageWorld(),
      ids: () => 'Wren said hello',
    });
    expect(errorCode(() => wordy.propose({ actorId: 'wren', interactionId: 'wait' }))).toBe(
      'invalid_id'
    );
    expect(repeating.events()).toHaveLength(1);
    expect(wordy.events()).toHaveLength(0);
  });

  it('rejects stale proposals through expectSeq', () => {
    const engine = village();
    const menu = engine.available('wren');
    engine.propose({ actorId: 'tomas', interactionId: 'wait' });
    expect(
      engine.propose({ actorId: 'wren', interactionId: 'wait', expectSeq: menu.seq }).verdict
    ).toEqual({ status: 'rejected', reason: 'stale_world' });
    expect(
      engine.propose({ actorId: 'wren', interactionId: 'wait', expectSeq: engine.world().seq })
        .verdict
    ).toEqual({ status: 'accepted' });
  });

  it('is append-only: events and worlds are frozen, snapshots do not alias the log', () => {
    const engine = village();
    const before = engine.world();
    const { event } = engine.propose({
      actorId: 'wren',
      interactionId: 'greet',
      params: { target: 'tomas' },
    });
    expect(Object.isFrozen(event)).toBe(true);
    expect(Object.isFrozen(event.effects[0])).toBe(true);
    expect(() => {
      (event as { actor: string }).actor = 'edda';
    }).toThrow(TypeError);
    expect(() => {
      (engine.world().facts as Record<string, unknown>)['holds/wren/coin'] = 1000;
    }).toThrow(TypeError);

    const snapshot = engine.events() as InteractionEvent[];
    snapshot.length = 0;
    expect(engine.events()).toHaveLength(1);

    // The previous world object is untouched by the commit.
    expect(before.seq).toBe(0);
    expect(getFact(villageVocabulary, before, 'greeted', 'wren', 'tomas')).toBe(false);
    expect(getFact(villageVocabulary, engine.world(), 'greeted', 'wren', 'tomas')).toBe(true);
  });

  it('replays a log to the same bytes, resumes from it, and round-trips serialization', () => {
    const engine = village();
    engine.propose({ actorId: 'wren', interactionId: 'greet', params: { target: 'tomas' } });
    engine.propose({ actorId: 'wren', interactionId: 'fly away' });
    engine.propose({ actorId: 'wren', interactionId: 'move', params: { to: 'bakery' } });
    engine.propose({
      actorId: 'wren',
      interactionId: 'buy',
      params: { target: 'mira', item: 'bread', quantity: 3 },
    });
    const bytes = serializeWorld(engine.world());

    const initial = createVillageWorld();
    expect(serializeWorld(replay(villageCatalog, initial, engine.events()))).toBe(bytes);

    const restored = parseEvents(villageCatalog, engine.serialize());
    expect(restored).toEqual(engine.events());
    expect(serializeWorld(replay(villageCatalog, initial, restored))).toBe(bytes);

    const resumed = createEngine({ catalog: villageCatalog, initial, events: restored });
    expect(serializeWorld(resumed.world())).toBe(bytes);
    expect(resumed.serialize()).toBe(engine.serialize());
    expect(resumed.propose({ actorId: 'wren', interactionId: 'wait' }).event).toMatchObject({
      seq: 5,
      id: 'evt_5',
      at: 5,
    });

    expect(getFact(villageVocabulary, engine.world(), 'holds', 'wren', 'coin')).toBe(4);
    expect(getFact(villageVocabulary, engine.world(), 'holds', 'wren', 'bread')).toBe(3);
    expect(getFact(villageVocabulary, engine.world(), 'holds', 'mira', 'coin')).toBe(9);
  });

  it('serializes the same value to the same bytes whatever the key order', () => {
    expect(stableStringify({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: -0 } })).toBe(
      '{"a":{"c":0,"d":[3,{"y":2,"z":1}]},"b":1}'
    );
    expect(errorCode(() => stableStringify({ n: Number.NaN }))).toBe('not_serializable');
    expect(errorCode(() => stableStringify({ d: new Date(0) }))).toBe('not_serializable');
  });

  it('refuses to replay or load a log that was edited', () => {
    const engine = village();
    engine.propose({ actorId: 'wren', interactionId: 'greet', params: { target: 'tomas' } });
    engine.propose({ actorId: 'wren', interactionId: 'move', params: { to: 'bakery' } });
    const events = engine.events();
    const initial = createVillageWorld();
    const [first, second] = events as [InteractionEvent, InteractionEvent];

    // Out of order, gapped, or with a free-text field added.
    expect(errorCode(() => replay(villageCatalog, initial, [second, first]))).toBe(
      'replay_mismatch'
    );
    expect(errorCode(() => replay(villageCatalog, initial, [second]))).toBe('replay_mismatch');
    expect(
      errorCode(() =>
        replay(villageCatalog, initial, [
          { ...first, note: 'Wren seemed nervous' } as InteractionEvent,
          second,
        ])
      )
    ).toBe('invalid_event');
    expect(errorCode(() => parseEvents(villageCatalog, 'not json'))).toBe('invalid_event');
    expect(errorCode(() => parseEvents(villageCatalog, '{"v":2,"events":[]}'))).toBe(
      'invalid_event'
    );
    expect(
      errorCode(() =>
        parseEvents(
          villageCatalog,
          engine.serialize().replace('"actor":"wren"', '"actor":"Wren the Bold"')
        )
      )
    ).toBe('invalid_event');

    // A well-formed forgery replays, but verifyLog shows the catalog never produced it.
    const forged: InteractionEvent = {
      ...first,
      effects: [{ op: 'set', attr: 'holds', subject: 'wren', object: 'coin', value: 999 }],
    };
    expect(verifyLog(villageCatalog, initial, events).mismatches).toEqual([]);
    expect(verifyLog(villageCatalog, initial, [forged, second]).mismatches).toEqual([1]);
  });
});

describe('interactions: no free text crosses the persistence boundary', () => {
  const accepted: InteractionEvent = {
    seq: 1,
    id: 'evt_1',
    at: 1,
    actor: 'wren',
    interaction: 'greet',
    params: { target: 'tomas' },
    verdict: { status: 'accepted' },
    effects: [{ op: 'set', attr: 'greeted', subject: 'wren', object: 'tomas', value: true }],
  };

  it('accepts a sound event', () => {
    expect(checkEvent(villageCatalog, accepted)).toEqual([]);
  });

  it('rejects free text in every slot of an event', () => {
    const tampered: Array<Record<string, unknown>> = [
      { ...accepted, id: 'the first thing that happened' },
      { ...accepted, actor: 'a hooded stranger' },
      { ...accepted, interaction: 'greets warmly' },
      { ...accepted, params: { target: 'the guard on duty' } },
      { ...accepted, params: { target: 'tomas', tone: 'friendly' } },
      { ...accepted, verdict: { status: 'accepted', why: 'seemed fine' } },
      { ...accepted, verdict: { status: 'rejected', reason: 'did not feel right' }, effects: [] },
      {
        ...accepted,
        verdict: { status: 'rejected', reason: 'param_out_of_domain', detail: 'bad vibes' },
        effects: [],
      },
      {
        ...accepted,
        effects: [{ op: 'set', attr: 'location', subject: 'wren', value: 'somewhere nice' }],
      },
      {
        ...accepted,
        effects: [
          {
            op: 'believe',
            agent: 'tomas',
            claim: 'wren is lying about everything',
            subject: 'wren',
            holds: true,
            source: 'witnessed',
            confidence: 1,
          },
        ],
      },
      {
        ...accepted,
        effects: [
          {
            op: 'believe',
            agent: 'tomas',
            claim: 'is_thief',
            subject: 'wren',
            holds: true,
            source: 'told_by:a merchant from the north',
            confidence: 1,
          },
        ],
      },
      { ...accepted, effects: [{ ...accepted.effects[0], reason: 'because he smiled' }] },
      { ...accepted, meta: { summary: 'Wren greeted Tomas' } },
      { ...accepted, meta: { model: 'some other model' } },
      { ...accepted, meta: { context_hash: 'not a hash' } },
      { ...accepted, narration: 'Wren waves at the guard.' },
      { ...accepted, at: 'this morning' },
    ];
    for (const event of tampered) {
      expect(checkEvent(villageCatalog, event), JSON.stringify(event)).not.toEqual([]);
      expect(errorCode(() => new EventLog(villageCatalog).append(event as never))).toBe(
        'invalid_event'
      );
    }
  });

  it('logs a rejected proposal without copying what the proposer made up', () => {
    const engine = village();
    const junk = [
      { actorId: 'a hooded stranger', interactionId: 'greet', params: { target: 'tomas' } },
      {
        actorId: 'wren',
        interactionId: 'whisper a secret to the guard',
        params: { secret: 'xyzzy' },
      },
      { actorId: 'wren', interactionId: 'greet', params: { target: 'the guard on duty' } },
      { actorId: 'wren', interactionId: 'greet', params: { target: 'tomas', mood: 'cheerful' } },
      { actorId: 'wren', interactionId: 'move', params: { to: 'the old mill' }, note: 'quietly' },
      'I would like to greet the guard',
    ];
    for (const proposal of junk) {
      expect(engine.propose(proposal).verdict.status).toBe('rejected');
    }
    const [stranger, whisper, guard, mood, mill, sentence] = engine.events();
    expect(stranger).toMatchObject({ actor: null, interaction: null, params: {} });
    expect(whisper).toMatchObject({ actor: 'wren', interaction: null, params: {} });
    expect(guard).toMatchObject({ actor: 'wren', interaction: 'greet', params: {} });
    // The declared, in-domain part of a rejected proposal is kept for audit.
    expect(mood).toMatchObject({ interaction: 'greet', params: { target: 'tomas' } });
    expect(mill).toMatchObject({ interaction: 'move', params: {} });
    expect(sentence).toMatchObject({ actor: null, interaction: null, params: {} });

    const persisted = engine.serialize() + serializeWorld(engine.world());
    expect(persisted).not.toMatch(
      /hooded|whisper|xyzzy|on duty|cheerful|old mill|quietly|would like/
    );
  });

  it('refuses undeclared metadata without logging anything', () => {
    const engine = village();
    const wait = { actorId: 'wren', interactionId: 'wait' };
    for (const meta of [
      { prompt: 'You are Wren, a traveler...' },
      { model: 'whatever was configured' },
      { context_hash: 'DEADBEEF' },
      { attempt: 'second' },
      { cached: 'yes' },
    ]) {
      expect(errorCode(() => engine.propose(wait, meta as never))).toBe('invalid_metadata');
    }
    expect(engine.events()).toHaveLength(0);
    expect(engine.world().seq).toBe(0);
  });

  it('refuses a world built from text', () => {
    expect(
      errorCode(() =>
        createWorld(villageVocabulary, {
          facts: [{ attr: 'location', subject: 'wren', value: 'under the old oak' }],
        })
      )
    ).toBe('invalid_world');
    expect(
      errorCode(() =>
        createWorld(villageVocabulary, {
          beliefs: [
            {
              agent: 'tomas',
              claim: 'wren looks suspicious',
              subject: 'wren',
              source: 'witnessed',
              confidence: 0.5,
            },
          ],
        })
      )
    ).toBe('invalid_world');
    expect(
      errorCode(() =>
        createWorld(villageVocabulary, {
          beliefs: [
            {
              agent: 'tomas',
              claim: 'is_thief',
              subject: 'wren',
              source: 'overheard at the inn',
              confidence: 0.5,
            },
          ],
        })
      )
    ).toBe('invalid_world');

    const sound = createVillageWorld();
    const edited = {
      ...sound,
      facts: { ...sound.facts, 'mood/wren': 'wistful', 'location/wren': 'a quiet corner' },
      rumours: ['Wren is not who she says she is'],
    };
    expect(checkWorld(villageVocabulary, edited)).toHaveLength(3);
    expect(
      errorCode(() => createEngine({ catalog: villageCatalog, initial: edited as never }))
    ).toBe('invalid_world');
  });
});

describe('interactions: belief store', () => {
  it('keeps beliefs from different sources side by side, in conflict', () => {
    const engine = village();
    // Wren says she is a royal messenger; Tomas then checks her papers.
    engine.propose({
      actorId: 'wren',
      interactionId: 'claim_identity',
      params: { target: 'tomas', claim: 'is_royal_messenger' },
    });
    let view = assessClaim(engine.world(), 'tomas', 'is_royal_messenger', 'wren');
    expect(view).toMatchObject({ support: 0.3, oppose: 0, net: 0.3, conflicted: false });

    engine.propose({ actorId: 'tomas', interactionId: 'inspect', params: { target: 'wren' } });
    view = assessClaim(engine.world(), 'tomas', 'is_royal_messenger', 'wren');
    expect(view.conflicted).toBe(true);
    expect(view.support).toBe(0.3);
    expect(view.oppose).toBe(0.9);
    expect(view.net).toBeCloseTo(-0.6);
    expect(view.beliefs).toEqual([
      {
        claim: 'is_royal_messenger',
        subject: 'wren',
        holds: true,
        source: 'player_statement',
        confidence: 0.3,
        at: 1,
      },
      {
        claim: 'is_royal_messenger',
        subject: 'wren',
        holds: false,
        source: 'witnessed',
        confidence: 0.9,
        at: 2,
      },
    ]);
  });

  it('never lets a belief change an authoritative fact', () => {
    const engine = village();
    const factsBefore = stableStringify(engine.world().facts);
    engine.propose({
      actorId: 'wren',
      interactionId: 'claim_identity',
      params: { target: 'tomas', claim: 'is_royal_messenger' },
    });
    engine.propose({
      actorId: 'wren',
      interactionId: 'lie',
      params: { target: 'tomas', claim: 'is_thief', about: 'finn' },
    });
    expect(getFact(villageVocabulary, engine.world(), 'royal_messenger', 'wren')).toBe(false);
    expect(getFact(villageVocabulary, engine.world(), 'thief', 'finn')).toBe(false);
    // The only fact that moved is the authoritative count of lies told.
    const factsAfter = { ...engine.world().facts };
    expect(factsAfter['lies_told/wren']).toBe(1);
    delete factsAfter['lies_told/wren'];
    expect(stableStringify(factsAfter)).toBe(factsBefore);
    expect(beliefsOf(engine.world(), 'tomas').map((b) => [b.claim, b.subject, b.source])).toEqual([
      ['is_royal_messenger', 'wren', 'player_statement'],
      ['is_thief', 'finn', 'told_by:wren'],
      ['is_trustworthy', 'edda', 'witnessed'],
    ]);
  });

  it('lets different agents believe different things about the same claim', () => {
    const engine = village();
    // Edda believes Finn is a thief (seeded); she tells Mira nothing, but
    // tells Finn's neighbour in the square: nobody else is there but Finn,
    // so she walks to the bakery and tells Mira.
    engine.propose({ actorId: 'edda', interactionId: 'move', params: { to: 'bakery' } });
    const { verdict } = engine.propose({
      actorId: 'edda',
      interactionId: 'share_claim',
      params: { target: 'mira', claim: 'is_thief', about: 'finn' },
    });
    expect(verdict).toEqual({ status: 'accepted' });
    const world = engine.world();
    expect(assessClaim(world, 'edda', 'is_thief', 'finn').support).toBe(0.7);
    // Hearsay arrives weaker and tagged with who said it.
    expect(beliefsOf(world, 'mira', { claim: 'is_thief' })).toEqual([
      {
        claim: 'is_thief',
        subject: 'finn',
        holds: true,
        source: toldBy('edda'),
        confidence: 0.56,
        at: 2,
      },
    ]);
    expect(assessClaim(world, 'tomas', 'is_thief', 'finn')).toMatchObject({
      support: 0,
      oppose: 0,
    });
    expect(getFact(villageVocabulary, world, 'thief', 'finn')).toBe(false);
  });

  it('updates a belief from the same source in place', () => {
    const world = createVillageWorld();
    const next = applyEffects(
      villageVocabulary,
      world,
      [
        {
          op: 'believe',
          agent: 'edda',
          claim: 'is_thief',
          subject: 'finn',
          holds: false,
          source: 'witnessed',
          confidence: 0.2,
        },
      ],
      9
    );
    if (typeof next === 'string') {
      throw new Error(next);
    }
    expect(beliefsOf(next, 'edda', { claim: 'is_thief', subject: 'finn' })).toEqual([
      {
        claim: 'is_thief',
        subject: 'finn',
        holds: false,
        source: 'witnessed',
        confidence: 0.2,
        at: 9,
      },
    ]);
    // The earlier world still holds what it held.
    expect(assessClaim(world, 'edda', 'is_thief', 'finn').support).toBe(0.7);
  });

  it('forgets by source or altogether, leaving no trace in the bytes', () => {
    const base = createWorld(villageVocabulary);
    const learn = (source: string): Effect => ({
      op: 'believe',
      agent: 'mira',
      claim: 'is_thief',
      subject: 'finn',
      holds: true,
      source,
      confidence: 0.5,
    });
    const knows = applyEffects(
      villageVocabulary,
      base,
      [learn('witnessed'), learn('told_by:edda')],
      1
    );
    if (typeof knows === 'string') {
      throw new Error(knows);
    }
    const one = applyEffects(
      villageVocabulary,
      knows,
      [{ op: 'forget', agent: 'mira', claim: 'is_thief', subject: 'finn', source: 'witnessed' }],
      2
    );
    if (typeof one === 'string') {
      throw new Error(one);
    }
    expect(beliefsOf(one, 'mira').map((b) => b.source)).toEqual(['told_by:edda']);
    const none = applyEffects(
      villageVocabulary,
      knows,
      [{ op: 'forget', agent: 'mira', claim: 'is_thief', subject: 'finn' }],
      2
    );
    if (typeof none === 'string') {
      throw new Error(none);
    }
    expect(serializeWorld(none)).toBe(serializeWorld(base));
  });

  it('gates an interaction on what the actor believes, not on what is true', () => {
    const engine = village();
    const canGrant = () =>
      engine.available('tomas').interactions.some((i) => i.id === 'grant_access');

    engine.propose({
      actorId: 'wren',
      interactionId: 'request_access',
      params: { target: 'tomas', place: 'granary' },
    });
    expect(canGrant()).toBe(false);
    expect(
      engine.validate({
        actorId: 'tomas',
        interactionId: 'grant_access',
        params: { target: 'wren', place: 'granary' },
      }).verdict
    ).toEqual({ status: 'rejected', reason: 'param_out_of_domain', detail: 'target' });

    // A weak statement from the stranger herself is not enough (0.3 < 0.5).
    engine.propose({
      actorId: 'wren',
      interactionId: 'claim_identity',
      params: { target: 'tomas', claim: 'is_royal_messenger' },
    });
    expect(canGrant()).toBe(false);

    // Trust earned in the world is: a greeting, then the elder's word.
    engine.propose({ actorId: 'wren', interactionId: 'greet', params: { target: 'tomas' } });
    engine.propose({ actorId: 'edda', interactionId: 'move', params: { to: 'gate' } });
    engine.propose({
      actorId: 'edda',
      interactionId: 'vouch',
      params: { target: 'tomas', about: 'wren' },
    });
    expect(canGrant()).toBe(true);
    expect(
      engine.propose({
        actorId: 'tomas',
        interactionId: 'grant_access',
        params: { target: 'wren', place: 'granary' },
      }).verdict
    ).toEqual({ status: 'accepted' });

    const world = engine.world();
    expect(getFact(villageVocabulary, world, 'access', 'wren', 'granary')).toBe(true);
    // Wren got in on trust. She still is not a royal messenger.
    expect(getFact(villageVocabulary, world, 'royal_messenger', 'wren')).toBe(false);
    expect(
      engine.propose({ actorId: 'wren', interactionId: 'move', params: { to: 'granary' } }).verdict
    ).toEqual({ status: 'accepted' });
  });
});
