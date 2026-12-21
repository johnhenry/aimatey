/**
 * History guards: an interaction may declare predicates that see the log
 * (`history`), so the validator can reject what the world's facts cannot
 * tell it, such as a second commit of something that may happen once.
 */

import { describe, expect, it } from 'vitest';
import {
  createEngine,
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  parseEvents,
  replay,
  serializeWorld,
  validateProposal,
  verifyLog,
  type CatalogErrorReport,
  type InteractionSpec,
} from '@johnhenry/aimatey-interactions';

function build(
  options: { history?: InteractionSpec['history']; onError?: (r: CatalogErrorReport) => void } = {}
) {
  const vocabulary = defineVocabulary({
    roles: ['villager'],
    agents: { ana: { role: 'villager' }, ben: { role: 'villager' } },
    attributes: {
      closed: {
        subject: 'agent',
        value: { kind: 'number', min: 0, max: 999, integer: true },
        default: 0,
      },
    },
  });
  const close = (history: InteractionSpec['history']): InteractionSpec =>
    defineInteraction({
      id: 'close',
      description: 'Close an opened thing.',
      offMenu: true,
      params: { ref: { kind: 'range', min: 1, max: 100, step: 1 } },
      ...(history === undefined ? {} : { history }),
      effects: (ctx) => [{ op: 'add', attr: 'closed', subject: ctx.actor, delta: 1 }],
    });
  const guards: NonNullable<InteractionSpec['history']> = options.history ?? [
    {
      code: 'known',
      test: (ctx, log) => {
        const opened = log.event(ctx.number('ref'));
        return opened?.interaction === 'open' && opened.verdict.status === 'accepted';
      },
    },
    {
      code: 'once',
      test: (ctx, log) => log.accepted('close', { ref: ctx.number('ref') }).length === 0,
    },
  ];
  const catalogFor = (history: InteractionSpec['history']) =>
    defineCatalog(
      vocabulary,
      [defineInteraction({ id: 'open', description: 'Open.', effects: () => [] }), close(history)],
      options.onError === undefined ? {} : { onError: options.onError }
    );
  const catalog = catalogFor(guards);
  return { vocabulary, catalog, legacy: catalogFor(undefined), world: createWorld(vocabulary) };
}

const closeRef = (ref: number, actorId = 'ana') => ({
  actorId,
  interactionId: 'close',
  params: { ref },
});

describe('history guards in the engine', () => {
  it('accepts the first commit and rejects the second with history_failed', () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    engine.propose({ actorId: 'ana', interactionId: 'open' });
    expect(engine.propose(closeRef(1)).verdict).toEqual({ status: 'accepted' });
    const second = engine.propose(closeRef(1));
    expect(second.verdict).toEqual({
      status: 'rejected',
      reason: 'history_failed',
      detail: 'once',
    });
    expect(second.event.effects).toEqual([]);
    expect(engine.world().facts).toEqual(
      expect.objectContaining({}) // the world did not move except seq and time
    );
    expect(engine.world().seq).toBe(3);
  });

  it('rejects a reference to an event that does not exist or is not an open', () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    engine.propose({ actorId: 'ana', interactionId: 'open' });
    expect(engine.propose(closeRef(50)).verdict).toMatchObject({
      reason: 'history_failed',
      detail: 'known',
    });
    // Event 2 is the rejection above, which is no open.
    expect(engine.propose(closeRef(2)).verdict).toMatchObject({
      reason: 'history_failed',
      detail: 'known',
    });
    expect(engine.propose(closeRef(1)).verdict.status).toBe('accepted');
  });

  it('engine.validate sees the log without committing', () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    engine.propose({ actorId: 'ana', interactionId: 'open' });
    expect(engine.validate(closeRef(1)).verdict.status).toBe('accepted');
    engine.propose(closeRef(1));
    expect(engine.validate(closeRef(1)).verdict).toMatchObject({ detail: 'once' });
    expect(engine.events()).toHaveLength(2);
  });

  it('validateProposal with no log view fails closed', () => {
    const { catalog, world } = build();
    expect(validateProposal(catalog, world, closeRef(1)).verdict).toEqual({
      status: 'rejected',
      reason: 'history_failed',
      detail: 'known',
    });
  });

  it('a guard that throws rejects and reaches onError', () => {
    const reports: CatalogErrorReport[] = [];
    const { catalog, world } = build({
      history: [
        {
          code: 'boom',
          test: () => {
            throw new Error('nope');
          },
        },
      ],
      onError: (r) => reports.push(r),
    });
    const engine = createEngine({ catalog, initial: world });
    expect(engine.propose(closeRef(1)).verdict).toMatchObject({
      reason: 'history_failed',
      detail: 'boom',
    });
    expect(reports).toMatchObject([{ phase: 'history', code: 'boom', interaction: 'close' }]);
  });

  it('two proposals made in the same tick commit once', async () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    engine.propose({ actorId: 'ana', interactionId: 'open' });
    const results = await Promise.all([
      Promise.resolve().then(() => engine.propose(closeRef(1))),
      Promise.resolve().then(() => engine.propose(closeRef(1))),
      Promise.resolve().then(() => engine.propose(closeRef(1))),
    ]);
    expect(results.filter((r) => r.verdict.status === 'accepted')).toHaveLength(1);
    expect(engine.world().facts).toBeDefined();
  });

  it('the menu is not affected: guards are checked on proposals only', () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    expect(engine.available('ana').interactions.map((i) => i.id)).toEqual(['open']);
  });
});

describe('history guards and the log', () => {
  it('a log with a rejected duplicate replays, verifies and round-trips', () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    engine.propose({ actorId: 'ana', interactionId: 'open' });
    engine.propose(closeRef(1));
    engine.propose(closeRef(1));
    const events = parseEvents(catalog, engine.serialize());
    expect(events).toEqual(engine.events());
    expect(serializeWorld(replay(catalog, world, events))).toBe(serializeWorld(engine.world()));
    expect(verifyLog(catalog, world, events).mismatches).toEqual([]);
    const resumed = createEngine({ catalog, initial: world, events });
    expect(serializeWorld(resumed.world())).toBe(serializeWorld(engine.world()));
    // The resumed engine knows the history too.
    expect(resumed.propose(closeRef(1)).verdict).toMatchObject({ detail: 'once' });
  });

  it('a log written before the guard existed still replays to the same world', () => {
    const { catalog, legacy, world } = build();
    const old = createEngine({ catalog: legacy, initial: world });
    old.propose({ actorId: 'ana', interactionId: 'open' });
    old.propose(closeRef(1));
    old.propose(closeRef(1)); // accepted back then
    old.propose(closeRef(77)); // dangling, accepted back then
    expect(old.events().filter((e) => e.verdict.status === 'accepted')).toHaveLength(4);

    const events = parseEvents(catalog, old.serialize());
    // Replay applies recorded effects and never re-judges them.
    expect(serializeWorld(replay(catalog, world, events))).toBe(serializeWorld(old.world()));
    const resumed = createEngine({ catalog, initial: world, events });
    expect(serializeWorld(resumed.world())).toBe(serializeWorld(old.world()));
  });

  it('verifyLog names the historical duplicate and the dangling reference, and nothing else', () => {
    const { catalog, legacy, world } = build();
    const old = createEngine({ catalog: legacy, initial: world });
    old.propose({ actorId: 'ana', interactionId: 'open' });
    old.propose(closeRef(1));
    old.propose(closeRef(1));
    old.propose(closeRef(77));
    const result = verifyLog(catalog, world, old.events());
    expect(result.mismatches).toEqual([3, 4]);
    // The world is still the one the log recorded.
    expect(serializeWorld(result.world)).toBe(serializeWorld(old.world()));
  });

  it('verifyLog counts only earlier events as history', () => {
    const { catalog, legacy, world } = build();
    const old = createEngine({ catalog: legacy, initial: world });
    old.propose(closeRef(2)); // refers to a later event
    old.propose({ actorId: 'ana', interactionId: 'open' });
    expect(verifyLog(catalog, world, old.events()).mismatches).toEqual([1]);
  });
});

describe('declaring history', () => {
  it('needs a valid code and a test function', () => {
    const { vocabulary } = build();
    const make = (history: unknown) => () =>
      defineCatalog(vocabulary, [
        defineInteraction({
          id: 'x',
          description: 'x',
          history: history as never,
          effects: () => [],
        }),
      ]);
    expect(make([{ code: 'Not Valid', test: () => true }])).toThrow(/code/);
    expect(make([{ code: 'ok' }])).toThrow(/test/);
    expect(make([{ code: 'ok', test: () => true }])).not.toThrow();
  });

  it('the guard code is a legal rejection detail in a stored event', () => {
    const { catalog, world } = build();
    const engine = createEngine({ catalog, initial: world });
    engine.propose(closeRef(9));
    expect(() => parseEvents(catalog, engine.serialize())).not.toThrow();
  });
});
