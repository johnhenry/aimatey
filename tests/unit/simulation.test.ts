/**
 * @johnhenry/aimatey-simulation: virtual clock, routines, and the budgeted
 * scheduler, run over the village fixture with scripted turn callbacks. No
 * model is called anywhere in this file.
 */

import { describe, it, expect } from 'vitest';
import {
  createEngine,
  parseEvents,
  replay,
  serializeWorld,
  verifyLog,
  getFact,
} from '@johnhenry/aimatey-interactions';
import type { Engine, Id } from '@johnhenry/aimatey-interactions';
import {
  VILLAGE_AGENTS,
  createVillageWorld,
  villageCatalog,
  villageVocabulary,
} from '@johnhenry/aimatey-interactions/fixtures';
import {
  SimulationError,
  checkRoutines,
  createSimulation,
  createVirtualClock,
  dueEntries,
  entriesFromIntervals,
  occurrenceOf,
} from '@johnhenry/aimatey-simulation';
import type {
  Routines,
  SimulationOptions,
  TickRecord,
  Turn,
  TurnContext,
  TurnResult,
} from '@johnhenry/aimatey-simulation';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const villageEngine = (clock: () => number): Engine =>
  createEngine({ catalog: villageCatalog, initial: createVillageWorld(), clock });

/**
 * A scripted stand-in for a model turn: pick a listed interaction and legal
 * parameters with the turn's seeded randomness, and commit it.
 */
function pickAndCommit(engine: Engine, actorId: Id, ctx: TurnContext<unknown>): void {
  const menu = engine.available(actorId);
  const choice = ctx.random.pick(menu.interactions);
  const params: Record<string, string | number> = {};
  for (let i = 0; i < choice.params.length; i += 1) {
    const domain = engine.paramDomains(actorId, choice.id, params)?.[i];
    if (domain === undefined) {
      throw new Error('no domain');
    }
    params[domain.name] =
      domain.kind === 'enum'
        ? ctx.random.pick(domain.options).id
        : domain.min +
          domain.step * ctx.random.int(0, Math.floor((domain.max - domain.min) / domain.step));
  }
  const { verdict } = engine.propose({
    actorId,
    interactionId: choice.id,
    params,
    expectSeq: menu.seq,
  });
  expect(verdict.status).toBe('accepted');
}

const scriptedTurn: Turn = async (engine, actorId, ctx) => {
  // Yield first: the callback is allowed to be asynchronous.
  await Promise.resolve();
  pickAndCommit(engine, actorId, ctx);
  return { usedModel: true };
};

function village<S = unknown, R extends TurnResult = TurnResult>(
  options: Omit<SimulationOptions<S, R>, 'engine'> = {}
) {
  return createSimulation<S, R>({ engine: villageEngine, ...options });
}

/** Keep every agent supplied with a stimulus, so all of them ask for a turn every tick. */
function keepEveryoneAsking(sim: { enqueue(id: Id, s: unknown): void; pending(id: Id): number }) {
  for (const id of VILLAGE_AGENTS) {
    if (sim.pending(id) === 0) {
      sim.enqueue(id, { heard: 'something' });
    }
  }
}

const modelTurnsIn = (record: TickRecord): number =>
  record.turns.filter((turn) => turn.usedModel).length;

const WAIT = { interaction: 'wait' } as const;

// ---------------------------------------------------------------------------
// Virtual clock
// ---------------------------------------------------------------------------

describe('virtual clock', () => {
  it('counts ticks of a configurable size and never reads wall time', () => {
    const clock = createVirtualClock({ start: 6, tickSize: 0.5, dayLength: 24 });
    expect(clock.now()).toBe(6);
    expect(clock.tick()).toBe(0);
    for (let i = 0; i < 40; i += 1) {
      clock.advance();
    }
    expect(clock.tick()).toBe(40);
    expect(clock.now()).toBe(26);
    expect(clock.day()).toBe(1);
    expect(clock.timeOfDay()).toBe(2);
  });

  it('does not drift with a fractional tick size', () => {
    const clock = createVirtualClock({ tickSize: 0.1 });
    for (let i = 0; i < 1000; i += 1) {
      clock.advance();
    }
    expect(clock.now()).toBe(1000 * 0.1);
  });

  it('rejects a tick size or day length that is not positive', () => {
    expect(() => createVirtualClock({ tickSize: 0 })).toThrow(SimulationError);
    expect(() => createVirtualClock({ dayLength: -1 })).toThrow(SimulationError);
    expect(() => createVirtualClock({ start: Number.NaN })).toThrow(SimulationError);
  });

  it('stamps engine events with simulation time', async () => {
    const sim = village({
      tickSize: 0.25,
      start: 8,
      routines: { mira: [{ do: { interaction: 'bake' } }] },
    });
    await sim.run({ ticks: 4 });
    expect(sim.engine.events().map((event) => event.at)).toEqual([8, 8.25, 8.5, 8.75]);
    expect(sim.engine.world().time).toBe(8.75);
    expect(sim.clock.now()).toBe(9);
  });

  it('accepts an engine built beforehand only together with its clock', async () => {
    const clock = createVirtualClock({ tickSize: 2 });
    const engine = villageEngine(clock.now);
    const sim = createSimulation({
      engine,
      clock,
      routines: { mira: [{ do: { interaction: 'bake' } }] },
    });
    await sim.run({ ticks: 3 });
    expect(engine.events().map((event) => event.at)).toEqual([0, 2, 4]);

    const bare = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
    expect(() => createSimulation({ engine: bare })).toThrowError(
      expect.objectContaining({ code: 'clock_required' })
    );
    expect(() => createSimulation({ engine: villageEngine, clock, tickSize: 2 })).toThrowError(
      expect.objectContaining({ code: 'invalid_options' })
    );
  });

  it('refuses to go on when the engine runs on some other clock', async () => {
    const other = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
    const sim = createSimulation({
      engine: other,
      clock: createVirtualClock({ start: 100 }),
      routines: { mira: [{ do: { interaction: 'bake' } }] },
    });
    await expect(sim.step()).rejects.toMatchObject({ code: 'clock_mismatch' });
  });
});

// ---------------------------------------------------------------------------
// Routines
// ---------------------------------------------------------------------------

describe('routines', () => {
  it('finds the occurrence of one-off, daily, periodic and wrapping windows', () => {
    expect(occurrenceOf({ from: 3, to: 5, do: WAIT }, 2, 24)).toBeNull();
    expect(occurrenceOf({ from: 3, to: 5, do: WAIT }, 3, 24)).toBe(0);
    expect(occurrenceOf({ from: 3, to: 5, do: WAIT }, 5, 24)).toBeNull();
    expect(occurrenceOf({ do: WAIT }, -1000, 24)).toBe(0);

    const morning = { from: 6, to: 10, repeat: 'daily', do: WAIT } as const;
    expect(occurrenceOf(morning, 5, 24)).toBeNull();
    expect(occurrenceOf(morning, 6, 24)).toBe(0);
    expect(occurrenceOf(morning, 24 + 9, 24)).toBe(1);
    expect(occurrenceOf(morning, 24 + 10, 24)).toBeNull();

    const night = { from: 22, to: 2, repeat: 'daily', do: WAIT } as const;
    expect(occurrenceOf(night, 23, 24)).toBe(0);
    expect(occurrenceOf(night, 24 + 1, 24)).toBe(0); // still the night that began on day 0
    expect(occurrenceOf(night, 24 + 2, 24)).toBeNull();
    expect(occurrenceOf(night, 24 + 22, 24)).toBe(1);

    const everyFive = { from: 0, to: 1, repeat: 5, do: WAIT } as const;
    expect([0, 1, 4, 5, 10, 11].map((t) => occurrenceOf(everyFive, t, 24))).toEqual([
      0,
      null,
      null,
      1,
      2,
      null,
    ]);
    expect(dueEntries([morning, night, everyFive], 25, 24).map((due) => due.index)).toEqual([1, 2]);
  });

  it('fires at the right simulation times, every day', async () => {
    const sim = village({
      routines: {
        mira: [
          { id: 'morning_bake', from: 6, to: 9, repeat: 'daily', do: { interaction: 'bake' } },
        ],
      },
    });
    await sim.run({
      until: 72,
    });
    const events = sim.engine.events();
    expect(events.map((event) => event.at)).toEqual([6, 7, 8, 30, 31, 32, 54, 55, 56]);
    expect(events.every((event) => event.actor === 'mira' && event.interaction === 'bake')).toBe(
      true
    );
    expect(getFact(villageVocabulary, sim.engine.world(), 'holds', 'mira', 'bread')).toBe(5 + 9);
    expect(sim.stats().agents['mira']?.routineTurns).toBe(9);
    expect(sim.stats().agents['mira']?.idleTicks).toBe(72 - 9);
  });

  it('acts once per occurrence when asked to', async () => {
    const sim = village({
      routines: {
        mira: [{ from: 6, to: 12, repeat: 'daily', once: true, do: { interaction: 'bake' } }],
      },
    });
    await sim.run({ until: 48 });
    expect(sim.engine.events().map((event) => event.at)).toEqual([6, 30]);
  });

  it('falls back to the next action, then the next entry, when one is unavailable', async () => {
    const records: Array<{ at: number; interaction: Id | undefined; entryId: string | undefined }> =
      [];
    const sim = village({
      agents: ['mira'],
      routines: {
        mira: [
          // Mira starts in the bakery: walking there is unavailable, so she bakes.
          {
            id: 'to_work',
            from: 0,
            to: 2,
            do: { interaction: 'move', params: { to: 'bakery' } },
            otherwise: [{ interaction: 'bake' }],
          },
          // Baking is impossible in the square, and so is walking to where she is.
          { id: 'lunch', from: 2, to: 3, do: { interaction: 'move', params: { to: 'square' } } },
          {
            id: 'afternoon',
            from: 3,
            to: 5,
            do: { interaction: 'bake' },
            otherwise: { interaction: 'move', params: { to: 'square' } },
          },
          // The last entry catches whatever the earlier ones could not do.
          { id: 'rest', do: WAIT },
        ],
      },
      onTurn: (record) => {
        records.push({
          at: record.time,
          interaction: record.action?.interaction,
          entryId: record.action?.entryId,
        });
      },
    });
    await sim.run({ ticks: 5 });
    expect(records).toEqual([
      { at: 0, interaction: 'bake', entryId: 'to_work' },
      { at: 1, interaction: 'bake', entryId: 'to_work' },
      { at: 2, interaction: 'move', entryId: 'lunch' },
      { at: 3, interaction: 'wait', entryId: 'rest' },
      { at: 4, interaction: 'wait', entryId: 'rest' },
    ]);
    // Only what was available was proposed: nothing in the log was rejected.
    expect(sim.engine.events().every((event) => event.verdict.status === 'accepted')).toBe(true);
  });

  it('records a skip, and uses the fallback action, when a due routine has nothing available', async () => {
    const routines: Routines = {
      // A guard cannot bake.
      tomas: [{ from: 0, to: 2, do: { interaction: 'bake' } }],
    };
    const silent = village({ agents: ['tomas'], routines });
    const first = await silent.step();
    expect(first.turns[0]).toMatchObject({
      kind: 'idle',
      skips: ['routine_unavailable'],
      events: 0,
    });
    expect(silent.engine.events()).toHaveLength(0);

    const sim = village({ agents: ['tomas'], routines, fallback: WAIT });
    await sim.run({ ticks: 4 });
    expect(sim.engine.events().map((event) => [event.at, event.interaction])).toEqual([
      [0, 'wait'],
      [1, 'wait'],
    ]);
    const stats = sim.stats();
    expect(stats.skips.routine_unavailable).toBe(2);
    expect(stats.fallbackTurns).toBe(2);
    // Outside the window nothing was withheld, so the fallback is not used.
    expect(stats.idleTicks).toBe(2);
  });

  it('rejects routines that do not fit the catalog', () => {
    const bad = (routines: unknown) => () => checkRoutines(villageCatalog, routines);
    expect(bad({ nobody: [] })).toThrowError(expect.objectContaining({ code: 'invalid_routine' }));
    expect(bad({ mira: [{ do: { interaction: 'fly' } }] })).toThrow(/not in the catalog/);
    expect(bad({ mira: [{ from: 5, to: 5, do: WAIT }] })).toThrow(/below to/);
    expect(bad({ mira: [{ from: 30, repeat: 'daily', do: WAIT }] })).toThrow(/from must be in/);
    expect(bad({ mira: [{ repeat: 0, do: WAIT }] })).toThrow(/repeat/);
    expect(bad({ mira: [{ do: { interaction: 'wait', params: { note: {} } } }] })).toThrow(
      /ids or finite numbers/
    );
    expect(bad({ mira: [{ do: WAIT, otherwise: [{ interaction: 'nope' }] }] })).toThrow(
      /otherwise\[0\]/
    );
    expect(() => village({ agents: ['mira'], routines: { finn: [{ do: WAIT }] } })).toThrow(
      /does not take part/
    );
    expect(() => village({ agents: ['mira', 'ghost'] })).toThrowError(
      expect.objectContaining({ code: 'unknown_agent' })
    );
    expect(() => village({ fallback: { interaction: 'nope' } })).toThrow(SimulationError);
  });

  it('turns interval sequences into one-off windows without reading any clock', () => {
    // The shape `@johnhenry/temporals` yields from `chunks` / `windows`, with opaque points.
    function* shifts(): Generator<{ start: { hour: number }; end: { hour: number } }> {
      for (let day = 0; ; day += 1) {
        yield { start: { hour: day * 24 + 9 }, end: { hour: day * 24 + 17 } };
      }
    }
    const entries = entriesFromIntervals(
      shifts(),
      (point) => point.hour,
      { id: 'shift', do: WAIT },
      { until: 72 }
    );
    expect(entries.map(({ from, to, id }) => [id, from, to])).toEqual([
      ['shift', 9, 17],
      ['shift', 33, 41],
      ['shift', 57, 65],
    ]);
    expect(
      entriesFromIntervals(shifts(), (point) => point.hour, { do: WAIT }, { limit: 2 })
    ).toHaveLength(2);
    expect(() => checkRoutines(villageCatalog, { tomas: entries })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Reproducibility
// ---------------------------------------------------------------------------

describe('reproducibility', () => {
  const routines: Routines = {
    mira: [{ from: 6, to: 10, repeat: 'daily', do: { interaction: 'bake' } }],
    tomas: [{ from: 0, to: 4, repeat: 12, interruptible: false, do: WAIT }],
  };

  async function runOnce(seed: number): Promise<{ log: string; stats: unknown }> {
    const sim = village({
      seed,
      routines,
      turn: scriptedTurn,
      budgets: { perTick: 2, perAgentPerDay: 6 },
      idle: { every: 3 },
      fallback: WAIT,
      // A scripted "someone spoke to you", on a schedule that depends on nothing but the tick.
      onTick: ({ tick }) => {
        if (tick % 3 === 0) {
          sim.enqueue(VILLAGE_AGENTS[tick % VILLAGE_AGENTS.length] as Id, { tick });
        }
      },
    });
    const result = await sim.run({ until: 60 });
    expect(result).toEqual({ ticks: 60, time: 60, stopped: 'until' });
    return { log: sim.engine.serialize(), stats: sim.stats() };
  }

  it('same seed and same scripted turns give a byte-identical event log', async () => {
    const [a, b] = await Promise.all([runOnce(42), runOnce(42)]);
    expect(a.log.length).toBeGreaterThan(1000);
    expect(b.log).toBe(a.log);
    expect(b.stats).toEqual(a.stats);
  });

  it('a different seed gives a different order, hence a different log', async () => {
    const [a, b] = await Promise.all([runOnce(42), runOnce(43)]);
    expect(b.log).not.toBe(a.log);
  });

  it('the log replays to the world the simulation ended in', async () => {
    const { log } = await runOnce(7);
    const events = parseEvents(villageCatalog, log);
    const { world, mismatches } = verifyLog(villageCatalog, createVillageWorld(), events);
    expect(mismatches).toEqual([]);
    expect(serializeWorld(replay(villageCatalog, createVillageWorld(), events))).toBe(
      serializeWorld(world)
    );
    // Simulation time only: whole ticks, never ahead of the run.
    expect(events.every((event) => Number.isInteger(event.at) && event.at < 60)).toBe(true);
  });

  it('the order of agents within a tick is a seeded shuffle', async () => {
    const orders = async (seed: number): Promise<string[]> => {
      const sim = village({ seed });
      const seen: string[] = [];
      for (let i = 0; i < 20; i += 1) {
        seen.push((await sim.step()).order.join(','));
      }
      return seen;
    };
    const first = await orders(5);
    expect(await orders(5)).toEqual(first);
    expect(await orders(6)).not.toEqual(first);
    expect(new Set(first).size).toBeGreaterThan(5);
    for (const order of first) {
      expect(order.split(',').sort()).toEqual([...VILLAGE_AGENTS].sort());
    }
  });

  it("a turn's randomness does not depend on where in the tick it runs", async () => {
    const draws = async (seed: number): Promise<Map<string, number>> => {
      const seen = new Map<string, number>();
      const sim = village({
        seed,
        idle: { every: 1 },
        turn: (_engine, actorId, ctx) => {
          seen.set(`${ctx.tick}:${actorId}`, ctx.random.next());
          return { usedModel: false };
        },
      });
      await sim.run({ ticks: 6 });
      return seen;
    };
    const a = await draws(1);
    expect(await draws(1)).toEqual(a);
    expect(a.size).toBe(30);
    expect(new Set(a.values()).size).toBe(30);
  });
});

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

describe('budgets', () => {
  it('caps model turns per tick and records who was refused', async () => {
    const sim = village({ seed: 3, turn: scriptedTurn, budgets: { perTick: 2 } });
    const ticks: TickRecord[] = [];
    for (let i = 0; i < 10; i += 1) {
      keepEveryoneAsking(sim);
      ticks.push(await sim.step());
    }
    for (const record of ticks) {
      expect(modelTurnsIn(record)).toBe(2);
      expect(record.turns.filter((turn) => turn.skips.includes('tick_budget'))).toHaveLength(3);
      for (const turn of record.turns) {
        expect(turn.reason).toBe('stimulus');
      }
    }
    const stats = sim.stats();
    expect(stats.modelTurns).toBe(20);
    expect(stats.skips.tick_budget).toBe(30);
    expect(stats.skips.agent_day_budget + stats.skips.total_budget).toBe(0);
  });

  it('caps model turns per agent per simulation day, and starts again the next day', async () => {
    const sim = village({
      turn: scriptedTurn,
      idle: { every: 1 },
      dayLength: 4,
      budgets: { perAgentPerDay: 1 },
    });
    await sim.run({ ticks: 3 });
    for (const id of VILLAGE_AGENTS) {
      expect(sim.stats().agents[id]?.modelTurnsToday).toBe(1);
    }
    await sim.step();
    let stats = sim.stats();
    expect(stats.modelTurns).toBe(5);
    expect(stats.skips.agent_day_budget).toBe(5);
    for (const id of VILLAGE_AGENTS) {
      expect(stats.agents[id]).toMatchObject({ modelTurns: 1, modelTurnsToday: 0 });
      expect(stats.agents[id]?.skips.agent_day_budget).toBe(1);
    }
    // A new day has begun: nothing has been spent in it yet.
    expect(stats.day).toBe(1);
    await sim.run({ ticks: 8 });
    stats = sim.stats();
    expect(stats.modelTurns).toBe(15);
    for (const id of VILLAGE_AGENTS) {
      expect(stats.agents[id]?.modelTurns).toBe(3);
    }
  });

  it('caps model turns over the whole run', async () => {
    const sim = village({ turn: scriptedTurn, idle: { every: 1 }, budgets: { total: 7 } });
    await sim.run({ ticks: 6 });
    const stats = sim.stats();
    expect(stats.modelTurns).toBe(7);
    expect(stats.turns).toBe(7);
    // Each agent is counted once for running into the cap, not on every tick after.
    expect(stats.skips.total_budget).toBe(5);
    expect(sim.engine.events()).toHaveLength(7);
  });

  it('applies all three caps at once and never exceeds any of them', async () => {
    const sim = village({
      seed: 11,
      turn: scriptedTurn,
      dayLength: 6,
      budgets: { perTick: 3, perAgentPerDay: 2, total: 23 },
    });
    const perAgentDay = new Map<string, number>();
    for (let i = 0; i < 30; i += 1) {
      keepEveryoneAsking(sim);
      const record = await sim.step();
      expect(modelTurnsIn(record)).toBeLessThanOrEqual(3);
      for (const turn of record.turns.filter((item) => item.usedModel)) {
        const key = `${record.day}:${turn.agentId}`;
        perAgentDay.set(key, (perAgentDay.get(key) ?? 0) + 1);
      }
    }
    expect(Math.max(...perAgentDay.values())).toBe(2);
    const stats = sim.stats();
    expect(stats.modelTurns).toBe(23);
    expect(stats.skips.tick_budget).toBeGreaterThan(0);
    expect(stats.skips.agent_day_budget).toBeGreaterThan(0);
    expect(stats.skips.total_budget).toBeGreaterThan(0);
  });

  it('a refused agent falls back to its routine, or to the fallback action', async () => {
    const sim = village({
      agents: ['mira', 'finn'],
      turn: scriptedTurn,
      budgets: { perTick: 0 },
      routines: { mira: [{ do: { interaction: 'bake' } }] },
      fallback: WAIT,
    });
    sim.enqueue('mira', 'hello');
    sim.enqueue('finn', 'hello');
    const record = await sim.step();
    const byAgent = Object.fromEntries(record.turns.map((turn) => [turn.agentId, turn]));
    expect(byAgent['mira']).toMatchObject({
      kind: 'routine',
      reason: 'stimulus',
      skips: ['tick_budget'],
      action: { interaction: 'bake', verdict: { status: 'accepted' } },
    });
    expect(byAgent['finn']).toMatchObject({
      kind: 'fallback',
      skips: ['tick_budget'],
      action: { interaction: 'wait' },
    });
    expect(sim.stats().modelTurns).toBe(0);
    // Nobody was given a turn, so the stimuli are still waiting.
    expect(sim.pending('mira')).toBe(1);
    expect(sim.pending('finn')).toBe(1);
  });

  it('a turn that reports no model use costs nothing', async () => {
    const sim = village({
      idle: { every: 1 },
      budgets: { perAgentPerDay: 1, total: 3 },
      turn: () => ({ usedModel: false }),
    });
    await sim.run({ ticks: 10 });
    const stats = sim.stats();
    expect(stats.turns).toBe(50);
    expect(stats.modelTurns).toBe(0);
    expect(stats.skips.agent_day_budget + stats.skips.total_budget).toBe(0);
  });

  it('a place freed by a turn that used no model is offered again later in the same tick', async () => {
    // Only Wren's turns use a model. One place per tick, five agents asking.
    const sim = village({
      seed: 5,
      idle: { every: 1 },
      budgets: { perTick: 1 },
      turn: (_engine, actorId) => ({ usedModel: actorId === 'wren' }),
    });
    let most = 0;
    for (let i = 0; i < 40; i += 1) {
      const record = await sim.step();
      expect(modelTurnsIn(record)).toBeLessThanOrEqual(1);
      const kinds = record.turns.map((turn) => turn.kind);
      most = Math.max(most, kinds.filter((kind) => kind === 'turn').length);
      // Once Wren has used the place, the tick is full for everyone after her.
      const used = record.turns.findIndex((turn) => turn.usedModel);
      if (used >= 0) {
        for (const turn of record.turns.slice(used + 1)) {
          expect(turn).toMatchObject({ kind: 'idle', skips: ['tick_budget'] });
        }
      }
    }
    // More than one callback ran in some tick, though only one place existed.
    expect(most).toBeGreaterThan(1);
    expect(sim.stats().turns).toBeGreaterThan(40);
  });

  it('rejects caps that are not counts', () => {
    expect(() => village({ budgets: { perTick: -1 } })).toThrow(SimulationError);
    expect(() => village({ budgets: { total: 1.5 } })).toThrow(SimulationError);
    expect(() => village({ budgets: { perAgentPerDay: Number.NaN } })).toThrow(SimulationError);
    expect(() => village({ budgets: { perTick: Infinity } })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Fairness
// ---------------------------------------------------------------------------

describe('fairness under a tight budget', () => {
  it.each([1, 2, 3, 99, 2026])(
    'with one model turn per tick, nobody waits more than a full round (seed %i)',
    async (seed) => {
      const sim = village({ seed, turn: scriptedTurn, budgets: { perTick: 1 } });
      const served: Id[] = [];
      for (let i = 0; i < 100; i += 1) {
        keepEveryoneAsking(sim);
        const record = await sim.step();
        const turn = record.turns.find((item) => item.usedModel);
        expect(turn).toBeDefined();
        served.push(turn?.agentId as Id);
      }
      const stats = sim.stats();
      for (const id of VILLAGE_AGENTS) {
        // 100 turns among 5 agents: exactly 20 each.
        expect(stats.agents[id]?.modelTurns).toBe(20);
        const ticks = served.flatMap((agent, tick) => (agent === id ? [tick] : []));
        expect(ticks[0]).toBeLessThan(VILLAGE_AGENTS.length);
        for (let i = 1; i < ticks.length; i += 1) {
          expect((ticks[i] as number) - (ticks[i - 1] as number)).toBeLessThanOrEqual(
            VILLAGE_AGENTS.length
          );
        }
      }
    }
  );

  it('an agent that starts asking late is served within a round, ahead of those just served', async () => {
    const sim = village({ seed: 8, turn: scriptedTurn, budgets: { perTick: 1 } });
    const busy: Id[] = ['wren', 'mira', 'tomas', 'finn'];
    for (let i = 0; i < 12; i += 1) {
      busy.forEach((id) => sim.pending(id) === 0 && sim.enqueue(id, i));
      await sim.step();
    }
    expect(sim.stats().agents['edda']?.modelTurns).toBe(0);
    sim.enqueue('edda', 'at last');
    busy.forEach((id) => sim.pending(id) === 0 && sim.enqueue(id, 'more'));
    const record = await sim.step();
    // Edda has never had a turn, so she is first in line.
    expect(record.turns.find((turn) => turn.usedModel)?.agentId).toBe('edda');
  });

  it('idle thinkers and agents with stimuli share one queue: neither starves the other', async () => {
    const sim = village({
      seed: 4,
      turn: scriptedTurn,
      idle: { every: 1 },
      budgets: { perTick: 1 },
    });
    for (let i = 0; i < 50; i += 1) {
      sim.enqueue('wren', i);
      sim.enqueue('finn', i);
      await sim.step();
    }
    for (const id of VILLAGE_AGENTS) {
      expect(sim.stats().agents[id]?.modelTurns).toBe(10);
    }
  });
});

// ---------------------------------------------------------------------------
// Stimuli
// ---------------------------------------------------------------------------

describe('stimuli', () => {
  interface Heard {
    readonly from: Id;
    readonly words: string;
  }

  it('reach the right agent, untouched, and leave the queue after the turn', async () => {
    const seen: Array<{ actorId: Id; stimuli: readonly Heard[]; reason: string }> = [];
    const first: Heard = { from: 'wren', words: 'I carry word from the crown.' };
    const second: Heard = { from: 'finn', words: 'Do not believe her.' };
    const sim = village<Heard>({
      turn: (_engine, actorId, ctx) => {
        seen.push({ actorId, stimuli: ctx.stimuli, reason: ctx.reason });
        return { usedModel: true };
      },
    });
    sim.enqueue('tomas', first);
    sim.enqueue('tomas', second);
    expect(sim.pending('tomas')).toBe(2);

    const record = await sim.step();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.actorId).toBe('tomas');
    expect(seen[0]?.reason).toBe('stimulus');
    // The very objects that were queued, oldest first.
    expect(seen[0]?.stimuli[0]).toBe(first);
    expect(seen[0]?.stimuli[1]).toBe(second);
    expect(record.turns.find((turn) => turn.agentId === 'tomas')).toMatchObject({
      kind: 'turn',
      stimuli: 2,
    });
    expect(sim.pending('tomas')).toBe(0);
    expect(sim.stats().stimuli).toEqual({ enqueued: 2, delivered: 2, dropped: 0, pending: 0 });

    // Nothing is waiting any more, so nobody gets a turn.
    await sim.step();
    expect(seen).toHaveLength(1);
    // The payload never reaches the log.
    expect(sim.engine.serialize()).not.toContain('crown');
  });

  it('wait in the queue while the agent is over budget, and arrive later', async () => {
    const seen: Array<[number, Id, number]> = [];
    const sim = village<string>({
      seed: 1,
      budgets: { perTick: 1 },
      turn: (_engine, actorId, ctx) => {
        seen.push([ctx.tick, actorId, ctx.stimuli.length]);
        return { usedModel: true };
      },
    });
    sim.enqueue('mira', 'a');
    sim.enqueue('edda', 'b');
    const first = await sim.step();
    expect(seen).toHaveLength(1);
    const [, served] = seen[0] as [number, Id, number];
    const waiting: Id = served === 'mira' ? 'edda' : 'mira';
    expect(sim.pending(served)).toBe(0);
    expect(sim.pending(waiting)).toBe(1);
    expect(first.turns.find((turn) => turn.agentId === waiting)?.skips).toEqual(['tick_budget']);
    sim.enqueue(waiting, 'c');
    await sim.step();
    expect(seen[1]).toEqual([1, waiting, 2]);
    expect(sim.pending(waiting)).toBe(0);
  });

  it('queued from inside a turn are seen from the next tick', async () => {
    const seen: Array<[number, Id, readonly string[]]> = [];
    const sim = village<string>({
      turn: (_engine, actorId, ctx) => {
        seen.push([ctx.tick, actorId, ctx.stimuli]);
        if (actorId === 'wren') {
          ctx.enqueue('tomas', 'wren spoke to you');
        }
        return { usedModel: true };
      },
    });
    sim.enqueue('wren', 'go on');
    await sim.run({ ticks: 3 });
    expect(seen).toEqual([
      [0, 'wren', ['go on']],
      [1, 'tomas', ['wren spoke to you']],
    ]);
  });

  it('stay queued when the turn fails', async () => {
    let fail = true;
    const sim = village<string>({
      turn: (_engine, _actorId, ctx) => {
        if (fail) {
          throw new Error('model unavailable');
        }
        expect(ctx.stimuli).toEqual(['one', 'two']);
        return { usedModel: true };
      },
    });
    sim.enqueue('finn', 'one');
    sim.enqueue('finn', 'two');
    await expect(sim.step()).rejects.toThrow('model unavailable');
    expect(sim.pending('finn')).toBe(2);
    // The failed tick still ended; the simulation can go on.
    expect(sim.clock.tick()).toBe(1);
    fail = false;
    await sim.step();
    expect(sim.pending('finn')).toBe(0);
    expect(sim.stats().stimuli.delivered).toBe(2);
  });

  it('do not interrupt a routine entry marked as not interruptible', async () => {
    const turns: number[] = [];
    const sim = village<string>({
      agents: ['mira'],
      routines: { mira: [{ from: 0, to: 3, interruptible: false, do: { interaction: 'bake' } }] },
      turn: (_engine, _actorId, ctx) => {
        turns.push(ctx.tick);
        return { usedModel: true };
      },
    });
    sim.enqueue('mira', 'excuse me');
    await sim.run({ ticks: 5 });
    expect(turns).toEqual([3]);
    expect(sim.engine.events().map((event) => event.interaction)).toEqual(['bake', 'bake', 'bake']);
  });

  it('come before an interruptible routine when the budget allows', async () => {
    const sim = village<string>({
      agents: ['mira'],
      routines: { mira: [{ do: { interaction: 'bake' } }] },
      turn: () => ({ usedModel: true }),
    });
    await sim.step();
    sim.enqueue('mira', 'excuse me');
    const record = await sim.step();
    expect(record.turns[0]?.kind).toBe('turn');
    expect((await sim.step()).turns[0]?.kind).toBe('routine');
  });

  it('are bounded when a limit is set: the oldest goes first', async () => {
    const seen: string[][] = [];
    const sim = village<string>({
      maxPendingStimuli: 2,
      turn: (_engine, _actorId, ctx) => {
        seen.push([...ctx.stimuli]);
        return { usedModel: true };
      },
    });
    ['a', 'b', 'c', 'd'].forEach((word) => sim.enqueue('edda', word));
    expect(sim.pending('edda')).toBe(2);
    await sim.step();
    expect(seen).toEqual([['c', 'd']]);
    expect(sim.stats().stimuli).toEqual({ enqueued: 4, delivered: 2, dropped: 2, pending: 0 });
  });

  it('need a known agent and a turn callback', () => {
    const sim = village({ turn: scriptedTurn, agents: ['mira'] });
    expect(() => sim.enqueue('ghost', 1)).toThrowError(
      expect.objectContaining({ code: 'unknown_agent' })
    );
    expect(() => sim.enqueue('finn', 1)).toThrowError(
      expect.objectContaining({ code: 'unknown_agent' })
    );
    expect(() => village().enqueue('mira', 1)).toThrowError(
      expect.objectContaining({ code: 'invalid_options' })
    );
  });
});

// ---------------------------------------------------------------------------
// Idle thinking
// ---------------------------------------------------------------------------

describe('idle thinking', () => {
  it('is off unless asked for', async () => {
    let calls = 0;
    const sim = village({
      turn: () => {
        calls += 1;
        return { usedModel: true };
      },
    });
    await sim.run({ ticks: 10 });
    expect(calls).toBe(0);
    expect(sim.stats().idleTicks).toBe(50);
  });

  it('puts an agent forward every so many ticks, but not while a routine is due', async () => {
    const ticks: Record<string, number[]> = {};
    const sim = village({
      agents: ['mira', 'finn'],
      idle: { every: 4 },
      routines: { mira: [{ from: 0, to: 6, do: { interaction: 'bake' } }] },
      turn: (_engine, actorId, ctx) => {
        expect(ctx.reason).toBe('idle');
        (ticks[actorId] ??= []).push(ctx.tick);
        return { usedModel: true };
      },
    });
    await sim.run({ ticks: 12 });
    expect(ticks).toEqual({ finn: [0, 4, 8], mira: [6, 10] });
  });

  it('accepts a pure function as the policy', async () => {
    const ticks: number[] = [];
    const sim = village({
      agents: ['edda'],
      idle: (info) => info.agentId === 'edda' && info.timeOfDay === 12,
      turn: (_engine, _actorId, ctx) => {
        ticks.push(ctx.time);
        expect(ctx.timeOfDay).toBe(12);
        return { usedModel: true };
      },
    });
    await sim.run({ until: 72 });
    expect(ticks).toEqual([12, 36, 60]);
    expect(() => village({ idle: { every: 0 } })).toThrow(SimulationError);
  });
});

// ---------------------------------------------------------------------------
// Run API, hooks, abort
// ---------------------------------------------------------------------------

describe('run API', () => {
  it('runs by tick count or up to a simulation time, and needs a bound', async () => {
    const sim = village({ tickSize: 0.5 });
    expect(await sim.run({ ticks: 3 })).toEqual({ ticks: 3, time: 1.5, stopped: 'ticks' });
    expect(await sim.run({ until: 4 })).toEqual({ ticks: 5, time: 4, stopped: 'until' });
    expect(await sim.run({ until: 4 })).toEqual({ ticks: 0, time: 4, stopped: 'until' });
    expect(await sim.run({ until: 100, ticks: 2 })).toEqual({
      ticks: 2,
      time: 5,
      stopped: 'ticks',
    });
    await expect(sim.run({})).rejects.toMatchObject({ code: 'invalid_options' });
    await expect(sim.run({ ticks: -1 })).rejects.toMatchObject({ code: 'invalid_options' });
    expect(sim.stats().ticks).toBe(10);
  });

  it('calls onTurn for every agent and onTick for every tick, in order', async () => {
    const calls: string[] = [];
    const sim = village({
      seed: 2,
      routines: { mira: [{ do: { interaction: 'bake' } }] },
      onTurn: async (record) => {
        await Promise.resolve();
        calls.push(`turn ${record.tick} ${record.agentId} ${record.kind}`);
      },
      onTick: (record) => {
        calls.push(`tick ${record.tick} ${record.turns.length}`);
        expect(record.order).toEqual(record.turns.map((turn) => turn.agentId));
      },
    });
    await sim.run({ ticks: 2 });
    expect(calls).toHaveLength(12);
    expect(calls[5]).toBe('tick 0 5');
    expect(calls[11]).toBe('tick 1 5');
    expect(calls.filter((call) => call.endsWith('mira routine'))).toHaveLength(2);
  });

  it('passes what the turn resolved to through to onTurn', async () => {
    interface Spoken extends TurnResult {
      readonly line: string;
    }
    const lines: string[] = [];
    const sim = village<string, Spoken>({
      turn: (_engine, actorId) => ({ usedModel: true, line: `${actorId} speaks` }),
      onTurn: (record) => {
        if (record.result !== undefined) {
          lines.push(record.result.line);
        }
      },
    });
    sim.enqueue('edda', 'well?');
    await sim.step();
    expect(lines).toEqual(['edda speaks']);
  });

  it('counts the events a turn commits, including more than one', async () => {
    const sim = village({
      agents: ['mira'],
      idle: { every: 1 },
      turn: (engine, actorId) => {
        engine.propose({ actorId, interactionId: 'bake' });
        engine.propose({ actorId, interactionId: 'not a thing' });
        return { usedModel: true };
      },
    });
    const record = await sim.step();
    expect(record.turns[0]?.events).toBe(2);
    expect(sim.engine.events().map((event) => event.verdict.status)).toEqual([
      'accepted',
      'rejected',
    ]);
  });

  it('refuses a second tick while one is running', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sim = village({
      idle: { every: 1 },
      turn: async () => {
        await gate;
        return { usedModel: true };
      },
    });
    const running = sim.step();
    await expect(sim.step()).rejects.toMatchObject({ code: 'busy' });
    release();
    await running;
    expect(sim.stats().ticks).toBe(1);
  });

  it('rejects a turn that does not say whether it used a model', async () => {
    const sim = village({
      idle: { every: 1 },
      turn: (() => ({})) as unknown as Turn,
    });
    await expect(sim.step()).rejects.toMatchObject({ code: 'invalid_options' });
  });
});

describe('abort', () => {
  const consistent = (engine: Engine): void => {
    const events = parseEvents(villageCatalog, engine.serialize());
    const { world, mismatches } = verifyLog(villageCatalog, createVillageWorld(), events);
    expect(mismatches).toEqual([]);
    expect(serializeWorld(world)).toBe(serializeWorld(engine.world()));
    expect(events.map((event) => event.seq)).toEqual(events.map((_event, index) => index + 1));
  };

  it('mid-tick: the rest of the tick is skipped and the log is consistent', async () => {
    const controller = new AbortController();
    let turns = 0;
    const sim = village({
      seed: 9,
      idle: { every: 1 },
      turn: async (engine, actorId, ctx) => {
        await Promise.resolve();
        pickAndCommit(engine, actorId, ctx);
        turns += 1;
        if (turns === 12) {
          controller.abort();
        }
        return { usedModel: true };
      },
    });
    const result = await sim.run({ until: 1000, signal: controller.signal });
    // Twelve turns is two full ticks and two agents into the third.
    expect(result).toEqual({ ticks: 3, time: 3, stopped: 'aborted' });
    expect(turns).toBe(12);
    expect(sim.engine.events()).toHaveLength(12);
    const stats = sim.stats();
    expect(stats.modelTurns).toBe(12);
    expect(stats.skips.aborted).toBe(3);
    consistent(sim.engine);

    // The simulation is at a tick boundary and can carry on.
    await sim.run({ ticks: 1 });
    expect(sim.engine.events()).toHaveLength(17);
    expect(sim.engine.events().at(-1)?.at).toBe(3);
    consistent(sim.engine);
  });

  it('a turn that gives up on the signal is not an error, and keeps its stimuli', async () => {
    const controller = new AbortController();
    const sim = village<string>({
      agents: ['mira', 'finn'],
      turn: (_engine, _actorId, ctx) =>
        new Promise<TurnResult>((_resolve, reject) => {
          ctx.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          controller.abort();
        }),
    });
    sim.enqueue('mira', 'hello');
    sim.enqueue('finn', 'hello');
    const result = await sim.run({ ticks: 5, signal: controller.signal });
    expect(result.stopped).toBe('aborted');
    expect(result.ticks).toBe(1);
    expect(sim.pending('mira') + sim.pending('finn')).toBe(2);
    expect(sim.stats().skips.aborted).toBe(2);
    expect(sim.stats().turns).toBe(0);
    consistent(sim.engine);
  });

  it('before the run starts: nothing happens', async () => {
    const sim = village({ routines: { mira: [{ do: { interaction: 'bake' } }] } });
    const result = await sim.run({ ticks: 5, signal: AbortSignal.abort() });
    expect(result).toEqual({ ticks: 0, time: 0, stopped: 'aborted' });
    expect(sim.engine.events()).toHaveLength(0);
  });

  it('a signal alone is a valid bound', async () => {
    const controller = new AbortController();
    const sim = village({
      onTick: ({ tick }) => {
        if (tick === 6) {
          controller.abort();
        }
      },
    });
    const result = await sim.run({ signal: controller.signal });
    expect(result).toEqual({ ticks: 7, time: 7, stopped: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// A village on routines alone
// ---------------------------------------------------------------------------

describe('five agents, three simulation days, no model', () => {
  const daily = (from: number, to: number) => ({ from, to, repeat: 'daily' as const });
  const routines: Routines = {
    mira: [
      { id: 'bake', ...daily(5, 9), do: { interaction: 'bake' } },
      { id: 'rest', do: WAIT },
    ],
    wren: [
      {
        id: 'to_bakery',
        ...daily(9, 10),
        once: true,
        do: { interaction: 'move', params: { to: 'bakery' } },
      },
      {
        id: 'buy_bread',
        ...daily(10, 11),
        once: true,
        do: { interaction: 'buy', params: { target: 'mira', item: 'bread', quantity: 1 } },
      },
      {
        id: 'to_gate',
        ...daily(17, 18),
        once: true,
        do: { interaction: 'move', params: { to: 'gate' } },
      },
      { id: 'rest', ...daily(22, 5), do: WAIT },
    ],
    tomas: [
      {
        id: 'check_papers',
        ...daily(18, 19),
        once: true,
        do: { interaction: 'inspect', params: { target: 'wren' } },
      },
      { id: 'stand_guard', do: WAIT },
    ],
    edda: [
      {
        id: 'greet',
        ...daily(8, 9),
        once: true,
        do: { interaction: 'greet', params: { target: 'finn' } },
        // Already greeted from the second day on.
        otherwise: WAIT,
      },
    ],
    finn: [
      {
        id: 'lunch',
        ...daily(12, 13),
        once: true,
        do: { interaction: 'move', params: { to: 'bakery' } },
      },
      {
        id: 'back',
        ...daily(13, 14),
        once: true,
        do: { interaction: 'move', params: { to: 'square' } },
      },
    ],
  };

  it('runs on routines only and ends where the routines lead', async () => {
    const sim = village({ seed: 123, routines });
    const result = await sim.run({ until: 72 });
    expect(result).toEqual({ ticks: 72, time: 72, stopped: 'until' });

    const stats = sim.stats();
    expect(stats.turns).toBe(0);
    expect(stats.modelTurns).toBe(0);
    expect(stats.fallbackTurns).toBe(0);
    expect(stats.day).toBe(3);
    for (const id of VILLAGE_AGENTS) {
      expect(stats.agents[id]?.routineTurns).toBeGreaterThan(0);
      expect(stats.agents[id]?.modelTurns).toBe(0);
    }
    expect(stats.agents['mira']?.routineTurns).toBe(72);
    expect(stats.agents['tomas']?.routineTurns).toBe(72);
    expect(stats.agents['edda']?.routineTurns).toBe(3);
    expect(stats.agents['finn']?.routineTurns).toBe(6);
    expect(stats.routineTurns).toBe(sim.engine.events().length);

    const world = sim.engine.world();
    const fact = (attr: string, subject: string, object?: string) =>
      getFact(villageVocabulary, world, attr, subject, object);
    // Three loaves bought at 2 coins each.
    expect(fact('holds', 'wren', 'bread')).toBe(3);
    expect(fact('holds', 'wren', 'coin')).toBe(4);
    // 5 to start, 4 baked a day, 3 sold.
    expect(fact('holds', 'mira', 'bread')).toBe(5 + 12 - 3);
    expect(fact('location', 'wren')).toBe('gate');
    expect(fact('location', 'finn')).toBe('square');
    expect(fact('greeted', 'edda', 'finn')).toBe(true);

    const events = sim.engine.events();
    expect(events.every((event) => event.verdict.status === 'accepted')).toBe(true);
    expect(events.filter((event) => event.interaction === 'buy').map((event) => event.at)).toEqual([
      10, 34, 58,
    ]);
    expect(
      events.filter((event) => event.interaction === 'inspect').map((event) => event.at)
    ).toEqual([18, 42, 66]);
    expect(serializeWorld(replay(villageCatalog, createVillageWorld(), events))).toBe(
      serializeWorld(world)
    );
  });

  it('is the same run every time, and the seed only changes the order within a tick', async () => {
    const run = async (seed: number) => {
      const sim = village({ seed, routines });
      await sim.run({ until: 72 });
      return sim.engine;
    };
    const [a, b, c] = await Promise.all([run(123), run(123), run(124)]);
    expect(b.serialize()).toBe(a.serialize());
    expect(c.serialize()).not.toBe(a.serialize());
    // These routines do not race each other, so the outcome is the same.
    const facts = (engine: Engine) => JSON.stringify(engine.world().facts);
    expect(facts(c)).toBe(facts(a));
  });
});

describe('review fixes', () => {
  it('counts a spent day budget once per wait, while each tick record still lists it', async () => {
    const records: TickRecord[] = [];
    const sim = village<string>({
      agents: ['mira', 'finn'],
      dayLength: 10,
      budgets: { perAgentPerDay: 1 },
      turn: () => ({ usedModel: true }),
      onTick: (record) => {
        records.push(record);
      },
    });
    sim.enqueue('mira', 'one');
    await sim.step();
    sim.enqueue('mira', 'two');
    await sim.run({ ticks: 5 });
    const mira = (record: TickRecord) => record.turns.find((turn) => turn.agentId === 'mira');
    expect(records.slice(1).map((record) => mira(record)?.skips)).toEqual(
      Array(5).fill(['agent_day_budget'])
    );
    expect(sim.stats().skips.agent_day_budget).toBe(1);
    expect(sim.stats().agents['mira']?.skips.agent_day_budget).toBe(1);
    expect(sim.pending('mira')).toBe(1);
    // The next day serves it; a later wait is a new episode.
    await sim.run({ until: 11 });
    expect(sim.pending('mira')).toBe(0);
    sim.enqueue('mira', 'three');
    await sim.step();
    expect(sim.stats().skips.agent_day_budget).toBe(2);
  });

  it('keeps counting tick_budget contention per tick', async () => {
    const sim = village<string>({
      agents: ['mira', 'finn'],
      budgets: { perTick: 1 },
      turn: (_engine, _id, ctx) => ({ usedModel: true, consumed: ctx.stimuli.length }),
    });
    for (let i = 0; i < 4; i += 1) {
      sim.enqueue('mira', 'x');
      sim.enqueue('finn', 'x');
      await sim.step();
    }
    expect(sim.stats().skips.tick_budget).toBe(4);
  });

  it('puts day boundaries and window edges where they are written, with a fractional tick size', () => {
    const clock = createVirtualClock({ tickSize: 0.29, dayLength: 1 });
    for (let i = 0; i < 100; i += 1) {
      clock.advance();
    }
    expect(clock.now()).toBe(29);
    expect(clock.day()).toBe(29);
    expect(clock.timeOfDay()).toBe(0);
    const entry = { from: 0, to: 0.5, do: WAIT, repeat: 'daily' } as const;
    expect(occurrenceOf(entry, clock.now(), 1)).toBe(29);
    expect(occurrenceOf({ ...entry, repeat: 0.29, to: 0.1 }, clock.now(), 1)).toBe(100);
  });

  it('hands over only the stimuli queued when the tick began', async () => {
    const seen: Array<[Id, readonly string[]]> = [];
    const sim = village<string>({
      seed: 3,
      agents: ['mira', 'finn'],
      turn: (_engine, actorId, ctx) => {
        seen.push([actorId, [...ctx.stimuli]]);
        // Whoever goes first speaks to the other.
        ctx.enqueue(actorId === 'mira' ? 'finn' : 'mira', `from ${actorId}`);
        return { usedModel: true };
      },
    });
    sim.enqueue('mira', 'a');
    sim.enqueue('finn', 'b');
    await sim.step();
    expect(seen.flatMap(([, stimuli]) => stimuli).sort()).toEqual(['a', 'b']);
    expect(sim.pending('mira')).toBe(1);
    expect(sim.pending('finn')).toBe(1);
  });

  it('leaves unconsumed stimuli queued, in order, ahead of newer ones', async () => {
    const seen: string[][] = [];
    const sim = village<string>({
      turn: (_engine, _id, ctx) => {
        seen.push([...ctx.stimuli]);
        if (seen.length === 1) {
          ctx.enqueue('finn', 'd');
          return { usedModel: true, consumed: 1 };
        }
        return { usedModel: true };
      },
    });
    ['a', 'b', 'c'].forEach((word) => sim.enqueue('finn', word));
    const first = await sim.step();
    expect(first.turns.find((turn) => turn.agentId === 'finn')).toMatchObject({
      stimuli: 3,
      consumed: 1,
    });
    expect(sim.pending('finn')).toBe(3);
    await sim.step();
    expect(seen).toEqual([
      ['a', 'b', 'c'],
      ['b', 'c', 'd'],
    ]);
    expect(sim.stats().stimuli).toEqual({ enqueued: 4, delivered: 4, dropped: 0, pending: 0 });
  });

  it('rejects a consumed count that does not fit, and keeps every stimulus', async () => {
    for (const consumed of [-1, 3, 1.5, Number.NaN]) {
      const sim = village<string>({ turn: () => ({ usedModel: false, consumed }) });
      sim.enqueue('finn', 'a');
      sim.enqueue('finn', 'b');
      await expect(sim.step()).rejects.toMatchObject({ code: 'invalid_options' });
      expect(sim.pending('finn')).toBe(2);
      expect(sim.stats().stimuli.delivered).toBe(0);
    }
  });

  it('does not duplicate or exceed the limit when a turn throws after new stimuli arrived', async () => {
    const sim = village<string>({
      maxPendingStimuli: 3,
      turn: (_engine, _id, ctx) => {
        ctx.enqueue('finn', 'c');
        ctx.enqueue('finn', 'd');
        throw new Error('model unavailable');
      },
    });
    sim.enqueue('finn', 'a');
    sim.enqueue('finn', 'b');
    await expect(sim.step()).rejects.toThrow('model unavailable');
    expect(sim.pending('finn')).toBe(3);
    expect(sim.stats().stimuli).toMatchObject({
      enqueued: 4,
      delivered: 0,
      dropped: 1,
      pending: 3,
    });
    const seen: string[][] = [];
    const again = village<string>({
      maxPendingStimuli: 3,
      turn: (_engine, _id, ctx) => {
        seen.push([...ctx.stimuli]);
        return { usedModel: false };
      },
    });
    again.enqueue('finn', 'a');
    await again.step();
    expect(seen).toEqual([['a']]);
  });
});
