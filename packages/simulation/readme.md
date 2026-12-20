# @johnhenry/aimatey-simulation

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-simulation.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-simulation)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-simulation.svg)](LICENSE)

> **Note:** New in the `@johnhenry` scope; there is no earlier unscoped name. Not published yet.

A scheduler that runs many agents over one
[`@johnhenry/aimatey-interactions`](../interactions) engine, for the
[aimatey](https://github.com/johnhenry/aimatey) Universal AI Adapter System. Most of what a
village of agents does on most ticks needs no model: the baker bakes in the morning. This package
makes that the default and treats a model turn as a budgeted exception.

```bash
npm install @johnhenry/aimatey-simulation @johnhenry/aimatey-interactions
```

It calls no model. The turn is a callback you inject, and the only dependency is the interactions
package.

## What happens in a tick

```
tick ──▶ seeded order ──▶ for each agent, one at a time:
           stimulus waiting?  ──▶ turn callback, if the budgets allow
           routine entry due? ──▶ first available action, no model
           idle policy says so? ─▶ turn callback, if the budgets allow
           refused / nothing available ──▶ fallback action, or nothing
```

- **Virtual clock.** Time is `start + tick * tickSize`. Nothing reads the wall clock, and the
  engine stamps events with simulation time.
- **Routines.** Plain data: "inside this window, do X with these parameters if the engine allows
  it, otherwise Y".
- **Budgets.** Caps on model turns per tick, per agent per simulation day, and over the whole run.
  An agent over budget falls back to its routine or the fallback action, and the skip is counted.
- **Deterministic.** The order within a tick is a seeded shuffle. Turns are awaited one at a time,
  so the engine has a single writer. The same seed and the same turn behaviour give the same event
  log, byte for byte.

## Quick start

```typescript
import { createEngine } from '@johnhenry/aimatey-interactions';
import { villageCatalog, createVillageWorld } from '@johnhenry/aimatey-interactions/fixtures';
import { createSimulation } from '@johnhenry/aimatey-simulation';

const sim = createSimulation({
  // Built from the simulation clock, so event timestamps are simulation time.
  engine: (clock) => createEngine({ catalog: villageCatalog, initial: createVillageWorld(), clock }),
  seed: 42,
  tickSize: 1, // one tick = one hour, with the default dayLength of 24
  routines: {
    mira: [
      { from: 5, to: 9, repeat: 'daily', do: { interaction: 'bake' } },
      { do: { interaction: 'wait' } },
    ],
    wren: [
      { from: 9, to: 10, repeat: 'daily', once: true, do: { interaction: 'move', params: { to: 'bakery' } } },
      {
        from: 10,
        to: 11,
        repeat: 'daily',
        once: true,
        do: { interaction: 'buy', params: { target: 'mira', item: 'bread', quantity: 1 } },
      },
    ],
  },
  // Your model turn. Here: a stand-in that uses no model.
  turn: async (engine, actorId, ctx) => {
    const menu = engine.available(actorId);
    engine.propose({ actorId, interactionId: 'wait', expectSeq: menu.seq });
    return { usedModel: false };
  },
  budgets: { perTick: 2, perAgentPerDay: 6, total: 500 },
  fallback: { interaction: 'wait' },
});

sim.enqueue('tomas', { from: 'wren', heard: 'I carry word from the crown.' });
await sim.run({ until: 72 }); // three simulation days
sim.stats(); // { ticks: 72, modelTurns, routineTurns, skips: { tick_budget, ... }, agents: { ... } }
sim.engine.serialize(); // the event log
```

## The clock

`createSimulation` owns a `VirtualClock` (`sim.clock`): `now()`, `tick()`, `day()`, `timeOfDay()`,
`advance()`. `tickSize` (default 1), `start` (default 0) and `dayLength` (default 24) are in
whatever unit you choose; only their ratios matter. A tick runs at time `now()`, every event
committed in it carries that time, and then the clock advances.

The engine takes its clock when it is created, so pass `engine` as a function of the clock, as
above. To use an engine you built yourself, build the clock first and pass both:

```typescript
import { createVirtualClock } from '@johnhenry/aimatey-simulation';

const clock = createVirtualClock({ tickSize: 0.25 });
const engine = createEngine({ catalog, initial, clock: clock.now });
const sim = createSimulation({ engine, clock });
```

An engine passed without its clock is refused (`clock_required`), and a tick that finds the engine
stamping events with some other time throws `clock_mismatch`.

## Routines

`routines` maps an agent id to an ordered list of entries:

| Field | Meaning |
| --- | --- |
| `from`, `to` | The window `[from, to)`. Without `repeat`: simulation times; either may be omitted for "no bound". With `repeat`: offsets into the period; a `to` below `from` wraps into the next period ("from 22 to 6"). |
| `repeat` | `'daily'` (every `dayLength`) or a period in simulation time. Omit for a one-off window. |
| `do` | `{ interaction, params? }`: the interaction to perform, with fixed parameters. |
| `otherwise` | One action or a list, tried in order when `do` is not available. |
| `once` | Act at most once per occurrence of the window. Default: act on every tick inside it. |
| `interruptible` | `false` keeps the agent on this entry even when a stimulus is waiting. Default `true`. |
| `id` | A label carried into turn records. |

Each tick, an agent's due entries are tried in declaration order and the first available action is
committed. "Available" means `engine.validate()` accepts it at that moment, so a routine never puts
a rejected proposal in the log. If entries were due and none had an available action, the skip
`routine_unavailable` is recorded and the `fallback` action is tried.

`checkRoutines(catalog, routines, dayLength?)` validates routines on their own; `createSimulation`
calls it. `occurrenceOf` and `dueEntries` expose the window arithmetic.

### Interval sequences (optional)

The built-in windows cover one-off, daily and fixed-period schedules. For calendar-shaped schedules
(the second Tuesday, business days), generate intervals with a scheduling library and convert them.
`entriesFromIntervals` takes any iterable of `{ start, end }`, which is the shape
[`@johnhenry/temporals`](https://www.npmjs.com/package/@johnhenry/temporals) yields from `chunks`
and `windows`, plus your mapping from a point to simulation time:

```typescript
import { windows } from '@johnhenry/temporals';
import { entriesFromIntervals } from '@johnhenry/aimatey-simulation';

const epoch = Temporal.PlainDateTime.from('2026-01-01T00:00');
const toTime = (point: Temporal.PlainDateTime) => epoch.until(point, { largestUnit: 'hours' }).total('hours');

const shifts = windows({
  start: epoch.add({ hours: 9 }),
  end: epoch.add({ days: 30 }),
  size: { hours: 8 },
  step: { days: 1 },
});
const routine = entriesFromIntervals(shifts, toTime, { do: { interaction: 'wait' } }, { until: 72 });
// [{ from: 9, to: 17, do }, { from: 33, to: 41, do }, { from: 57, to: 65, do }]
```

`temporals` is not a dependency of this package; install it yourself if you want it. Reading stops
at `until` or after `limit` intervals (default 1000), so an endless sequence is safe.

## The turn callback

```typescript
type Turn<S, R extends TurnResult> = (
  engine: Engine,
  actorId: string,
  ctx: TurnContext<S>
) => Promise<R> | R;

interface TurnResult {
  usedModel: boolean; // only `true` counts against budgets
}

interface TurnContext<S> {
  tick: number;
  time: number; // the engine stamps this turn's events with the same value
  day: number;
  timeOfDay: number;
  reason: 'stimulus' | 'idle';
  stimuli: readonly S[]; // what was waiting when the tick began, oldest first
  signal: AbortSignal | undefined;
  random: SeededRandom; // repeatable, per agent and tick
  enqueue(agentId: string, stimulus: S): void; // seen from the next tick
}
```

The callback resolves to `{ usedModel, consumed? }`. `consumed` is how many of `ctx.stimuli` it dealt
with, oldest first (default: all); the rest stay queued, in order, ahead of anything queued later.
If the callback throws, none are consumed.

The callback reads `engine.available(actorId)`, decides, and commits through `engine.propose()`.
It may be asynchronous; the scheduler awaits it before the next agent acts. Whatever else it
resolves to (a spoken line, token counts) is passed to `onTurn` as `record.result` and is not kept.

An agent is put forward for a turn when:

- a **stimulus** is waiting for it (`sim.enqueue(agentId, stimulus)`), unless a due routine entry
  is marked `interruptible: false`; or
- it has no stimulus and no due routine, and the **idle policy** says so: `idle: { every: n }`
  (no turn for `n` ticks) or a pure function of `IdleInfo`. The default is `false`.

Stimuli are opaque. The scheduler holds them in a per-agent queue, hands the whole queue to the
agent's next turn, and keeps no copy afterwards. If the turn throws, they go back to the front of
the queue. `maxPendingStimuli` bounds the queue; the oldest is discarded first and counted in
`stats().stimuli.dropped`.

## Budgets and fairness

```typescript
budgets: { perTick?: number; perAgentPerDay?: number; total?: number }
```

Each counts turns that reported `usedModel: true`. Omitted means no limit. An agent that is put
forward and refused is recorded with the first reason that applies, checked in this order:
`agent_day_budget`, `total_budget`, `tick_budget`. It then acts by routine if an entry is due, or
by the `fallback` action, or not at all. Its stimuli stay queued.

`stats().skips` counts `agent_day_budget` and `total_budget` once per wait: an agent that keeps
asking while its budget stays spent is counted once, and again only after it has been served or
has stopped asking. `tick_budget` is counted on every tick it applies. Each `TurnRecord.skips`
still lists what applied in that tick.

When more agents ask than the budgets admit, the one that has gone longest without a turn goes
first; a waiting stimulus breaks a tie, then the tick's seeded order. So an agent that keeps asking
is passed over by each other agent at most once: with `n` agents and at least one model turn per
tick, it waits at most `n` ticks (as long as its own daily cap and the total cap have room).

A turn that was admitted but reports `usedModel: false` costs nothing, and its place is offered to
agents refused later in the same tick.

## Run API

| Member | |
| --- | --- |
| `step({ signal? })` | Run one tick. Resolves to a `TickRecord` (`tick`, `time`, `day`, `order`, `turns`, `aborted`). |
| `run({ until?, ticks?, signal? })` | Run while time is below `until`, for at most `ticks` ticks, until `signal` aborts. Resolves to `{ ticks, time, stopped: 'until' \| 'ticks' \| 'aborted' }`. |
| `enqueue(agentId, stimulus)` | Queue a stimulus. |
| `pending(agentId)` | Stimuli waiting for an agent. |
| `stats()` | `ticks`, `time`, `day`, `turns` (callback runs), `modelTurns`, `routineTurns`, `fallbackTurns`, `idleTicks`, `skips` by reason, `stimuli` counters, and the same per agent under `agents`. |
| `engine`, `clock`, `agents` | What the simulation runs over. |

Hooks: `onTurn(record)` after each agent's part of a tick, `onTick(record)` after each tick. Both
are awaited.

**Abort.** The signal is checked before each agent acts and is passed to the turn callback. When it
aborts, the agents that have not acted yet are skipped (`aborted`), the tick ends and `run`
resolves with `stopped: 'aborted'`. A turn that rejects after the signal aborted is treated the
same way, not as an error. Every event the engine committed is whole, so the log replays to the
world the engine is in, and the simulation can be run again from the next tick.

**Errors.** If the turn callback throws for any other reason, the tick still ends (the clock moves
on) and the error is rethrown from `step` / `run`. Mistakes in options throw `SimulationError`
with a `code`: `invalid_options`, `invalid_routine`, `unknown_agent`, `clock_required`,
`clock_mismatch`, `busy`.

## Reproducibility

Two simulations with the same options and a turn callback that behaves the same way produce the
same `engine.serialize()`. For that to hold, the callback must take its randomness from
`ctx.random` (or be otherwise deterministic), the idle policy must be pure, and stimuli must be
queued at the same points in the run. Pair this with a record/replay model backend to make runs
with real model turns repeatable.

## Not in this package

The model turn itself (context assembly, decide, validate, commit, voice) belongs to the layer
that calls a model. Scheduler state (queues, counters, the position in the seeded order) is not
serialized; a simulation resumes from an engine's log but starts its own counters afresh.

## License

MIT
