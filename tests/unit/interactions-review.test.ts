/**
 * @johnhenry/aimatey-interactions: regressions found in review (off-grid
 * range values, malformed events reaching `replay` / `verifyLog`, grids too
 * fine to resolve) and the ids-as-object-keys cases.
 */

import { describe, it, expect } from 'vitest';
import {
  InteractionError,
  createEngine,
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  parseEvents,
  replay,
  serializeWorld,
  verifyLog,
  type InteractionEvent,
} from '@johnhenry/aimatey-interactions';

const vocabulary = defineVocabulary({
  roles: ['constructor', 'plain'],
  agents: { constructor: { role: 'constructor' }, ann: { role: 'plain' } },
  attributes: {
    total: { subject: 'agent', value: { kind: 'number', min: 0, max: 10 }, default: 0 },
  },
  claims: { trusted: { subject: 'agent' } },
});

const catalog = defineCatalog(vocabulary, [
  defineInteraction({
    id: 'pour',
    description: 'Pour some.',
    params: { amount: { kind: 'range', min: 0, max: 1, step: 0.1 } },
    effects: (ctx) => [
      { op: 'add', attr: 'total', subject: ctx.actor, delta: ctx.number('amount') },
    ],
  }),
  defineInteraction({
    id: 'constructor',
    description: 'An interaction named like an Object.prototype member.',
    effects: (ctx) => [
      {
        op: 'believe',
        agent: ctx.actor,
        claim: 'trusted',
        subject: ctx.actor,
        source: 'witnessed',
        holds: true,
        confidence: 0.5,
      },
    ],
  }),
]);

const engine = () => createEngine({ catalog, initial: createWorld(vocabulary) });

describe('interactions: range values are stored as grid points', () => {
  it('snaps float noise to the grid before it is logged or applied', () => {
    const e = engine();
    const r = e.propose({ actorId: 'ann', interactionId: 'pour', params: { amount: 0.1 + 0.2 } });
    expect(r.verdict.status).toBe('accepted');
    expect(r.event.params).toEqual({ amount: 0.3 });
    expect(r.event.effects).toEqual([{ op: 'add', attr: 'total', subject: 'ann', delta: 0.3 }]);
  });

  it('does not let a near-miss move the world by an amount the menu never offered', () => {
    const e = engine();
    const r = e.propose({
      actorId: 'ann',
      interactionId: 'pour',
      params: { amount: 0.3000000001 },
    });
    expect(r.event.params).toEqual({ amount: 0.3 });
    expect(e.world().facts['total/ann']).toBe(0.3);
  });

  it('keeps the snapped value on a rejected proposal too', () => {
    const e = engine();
    const r = e.propose({
      actorId: 'ann',
      interactionId: 'pour',
      params: { amount: 0.1 + 0.2 },
      expectSeq: 99,
    });
    expect(r.verdict).toEqual({ status: 'rejected', reason: 'stale_world' });
    expect(r.event.params).toEqual({ amount: 0.3 });
  });

  it('still rejects values that are not near the grid, and non-finite numbers', () => {
    const e = engine();
    for (const amount of [0.35, -0.1, 1.1, NaN, Infinity, -Infinity, '0.1']) {
      const r = e.propose({ actorId: 'ann', interactionId: 'pour', params: { amount } });
      expect(r.verdict).toEqual({
        status: 'rejected',
        reason: 'param_out_of_domain',
        detail: 'amount',
      });
      expect(r.event.params).toEqual({});
    }
  });

  it('writes -0 as 0', () => {
    const e = engine();
    const r = e.propose({ actorId: 'ann', interactionId: 'pour', params: { amount: -0 } });
    expect(Object.is(r.event.params['amount'], 0)).toBe(true);
  });

  it('refuses a stored event whose range value is off the grid', () => {
    const e = engine();
    e.propose({ actorId: 'ann', interactionId: 'pour', params: { amount: 0.3 } });
    const text = e.serialize().replace('"amount":0.3', '"amount":0.3000000001');
    expect(() => parseEvents(catalog, text)).toThrow(InteractionError);
  });

  it('rejects a grid finer than the engine can resolve', () => {
    expect(() =>
      defineCatalog(vocabulary, [
        defineInteraction({
          id: 'fine',
          description: 'x',
          params: { n: { kind: 'range', min: 0, max: 1, step: 1e-12 } },
          effects: () => [],
        }),
      ])
    ).toThrow(/step/);
  });
});

describe('interactions: replay and verifyLog on malformed events', () => {
  const initial = createWorld(vocabulary);

  it('replay throws InteractionError (not TypeError) for a null or empty event', () => {
    for (const bad of [null, {}, 5]) {
      expect(() => replay(catalog, initial, [bad as unknown as InteractionEvent])).toThrow(
        InteractionError
      );
    }
  });

  it('verifyLog checks events like replay does, instead of crashing or trusting them', () => {
    for (const bad of [null, {}, { seq: 1, verdict: { status: 'accepted' } }]) {
      expect(() => verifyLog(catalog, initial, [bad as unknown as InteractionEvent])).toThrow(
        InteractionError
      );
    }
  });

  it('verifyLog still returns an empty mismatch list for an honest log', () => {
    const e = engine();
    e.propose({ actorId: 'ann', interactionId: 'pour', params: { amount: 0.5 } });
    const { world, mismatches } = verifyLog(catalog, initial, e.events());
    expect(mismatches).toEqual([]);
    expect(serializeWorld(world)).toBe(serializeWorld(e.world()));
  });
});

describe('interactions: ids that collide with Object.prototype members', () => {
  it('an agent and an interaction named "constructor" work end to end', () => {
    const e = engine();
    const r = e.propose({ actorId: 'constructor', interactionId: 'constructor' });
    expect(r.verdict.status).toBe('accepted');
    expect(e.world().beliefs['constructor']?.['trusted/constructor/witnessed']?.confidence).toBe(
      0.5
    );
    const again = replay(catalog, e.initial, e.events());
    expect(serializeWorld(again)).toBe(serializeWorld(e.world()));
    expect(parseEvents(catalog, e.serialize())).toHaveLength(1);
  });

  it('names that are not declared stay undeclared, whatever Object.prototype holds', () => {
    const plain = defineCatalog(vocabulary, [catalog.interactions['pour']!]);
    const e = createEngine({ catalog: plain, initial: createWorld(vocabulary) });
    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      const r = e.propose({ actorId: 'ann', interactionId: id });
      expect(r.verdict).toEqual({ status: 'rejected', reason: 'unknown_interaction' });
      expect(r.event.interaction).toBeNull();
    }
    const r = e.propose({ actorId: '__proto__', interactionId: 'pour' });
    expect(r.event.actor).toBeNull();
  });
});
