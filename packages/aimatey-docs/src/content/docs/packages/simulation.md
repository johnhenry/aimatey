---
title: "@johnhenry/aimatey-simulation"
description: "Guide to @johnhenry/aimatey-simulation: a scheduler that runs many agents over one interaction engine on a virtual clock, with model-free routines by default and model turns on a budget."
---

A scheduler that runs many agents over one [`@johnhenry/aimatey-interactions`](/packages/interactions/) engine. Most of what a village of agents does on most ticks needs no model: the baker bakes in the morning. This package makes that the default and treats a model turn as a budgeted exception.

## Installation

```bash
npm install @johnhenry/aimatey-simulation @johnhenry/aimatey-interactions
```

It calls no model. The turn is a callback you inject, and the only dependency is the interactions package.

## Overview

```
tick ──▶ seeded order ──▶ for each agent, one at a time:
           stimulus waiting?  ──▶ turn callback, if the budgets allow
           routine entry due? ──▶ first available action, no model
           idle policy says so? ─▶ turn callback, if the budgets allow
           refused / nothing available ──▶ fallback action, or nothing
```

- **Virtual clock.** Time is `start + tick * tickSize`. Nothing reads the wall clock, and the engine stamps events with simulation time.
- **Routines.** Plain data: "inside this window, do X with these parameters if the engine allows it, otherwise Y".
- **Budgets.** Caps on model turns per tick, per agent per simulation day, and over the whole run. An agent over budget falls back to its routine or the fallback action, and the skip is counted.
- **Deterministic.** The order within a tick is a seeded shuffle. Turns are awaited one at a time, so the engine has a single writer. The same seed and the same turn behaviour give the same event log, byte for byte.

## Quick Start

Three villagers on routines for a day. When someone speaks to the guard, he takes one model turn through [`takeTurn`](/packages/interactions/#taking-a-turn). The decider here is a script; a `Bridge` over a decision backend goes in the same place.

```typescript
import {
  createEngine,
  replay,
  serializeWorld,
  takeTurn,
  type TurnAnswer,
  type TurnDecider,
} from '@johnhenry/aimatey-interactions';
import { createVillageWorld, villageTurnCatalog } from '@johnhenry/aimatey-interactions/fixtures';
import { createSimulation } from '@johnhenry/aimatey-simulation';

// Something said to a villager. Stimuli are opaque to the scheduler.
interface Heard {
  text: string;
  speaker: string;
}

const decider: TurnDecider = {
  async decide(_state, questions) {
    const answers: Record<string, TurnAnswer> = {};
    for (const [key, question] of Object.entries(questions)) {
      if (question.type === 'choice') {
        const offered = Object.keys(question.criteria);
        answers[key] = { type: 'choice', value: offered.includes('inspect') ? 'inspect' : 'wait' };
      } else {
        answers[key] = { type: question.type, value: 0 };
      }
    }
    return { answers };
  },
};

const initial = createVillageWorld();

const sim = createSimulation<Heard>({
  // Built from the simulation clock, so events carry simulation time.
  engine: (clock) => createEngine({ catalog: villageTurnCatalog, initial, clock }),
  seed: 42,
  tickSize: 1, // one tick is one hour, with the default dayLength of 24
  routines: {
    mira: [
      { from: 5, to: 9, repeat: 'daily', do: { interaction: 'bake' } },
      { do: { interaction: 'wait' } },
    ],
    tomas: [{ do: { interaction: 'wait' } }],
    wren: [
      {
        from: 6,
        to: 7,
        once: true,
        do: { interaction: 'request_access', params: { target: 'tomas', place: 'granary' } },
      },
      { do: { interaction: 'wait' } },
    ],
  },
  // Called only for an agent with a stimulus waiting, and only inside the budgets.
  turn: async (engine, actorId, ctx) => {
    const turn = await takeTurn(engine, actorId, {
      decider,
      fallback: 'wait',
      perception: ctx.stimuli.map((heard) => ({ text: heard.text, speaker: heard.speaker })),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    // modelAttempted, not modelUsed: a call that threw may still have been billed.
    return { usedModel: turn.modelAttempted };
  },
  budgets: { perTick: 1, perAgentPerDay: 4, total: 12 },
  fallback: { interaction: 'wait' },
});

await sim.run({ until: 7 });
sim.enqueue('tomas', { text: 'I ride for the crown. Open the granary.', speaker: 'wren' });
const run = await sim.run({ until: 24 }); // { ticks: 17, time: 24, stopped: 'until' }

const stats = sim.stats();
stats.modelTurns; // 1: the guard's turn at 07:00, which committed `inspect`
stats.routineTurns; // 71

// The log replays to the world the simulation ended in.
const replays =
  serializeWorld(replay(villageTurnCatalog, initial, sim.engine.events())) ===
  serializeWorld(sim.engine.world()); // true
```

## The clock

`createSimulation` owns a `VirtualClock` (`sim.clock`): `now()`, `tick()`, `day()`, `timeOfDay()`, `advance()`. `tickSize` (default 1), `start` (default 0) and `dayLength` (default 24) are in whatever unit you choose; only their ratios matter. A tick runs at time `now()`, every event committed in it carries that time, and then the clock advances.

The engine takes its clock when it is created, so pass `engine` as a function of the clock, as above. To use an engine you built yourself, build the clock first with `createVirtualClock` and pass both `engine` and `clock`. An engine passed without its clock is refused (`clock_required`), and a tick that finds the engine stamping events with some other time throws `clock_mismatch`.

## Routines

`routines` maps an agent id to an ordered list of entries:

| Field | Meaning |
| --- | --- |
| `from`, `to` | The window `[from, to)`. Without `repeat`: simulation times; either may be omitted for "no bound". With `repeat`: offsets into the period; a `to` below `from` wraps into the next period. |
| `repeat` | `'daily'` (every `dayLength`) or a period in simulation time. Omit for a one-off window. |
| `do` | `{ interaction, params? }`: the interaction to perform, with fixed parameters. |
| `otherwise` | One action or a list, tried in order when `do` is not available. |
| `once` | Act at most once per occurrence of the window. Default: act on every tick inside it. |
| `interruptible` | `false` keeps the agent on this entry even when a stimulus is waiting. Default `true`. |
| `id` | A label carried into turn records. |

Each tick, an agent's due entries are tried in declaration order and the first available action is committed. "Available" means `engine.validate()` accepts it at that moment, so a routine never puts a rejected proposal in the log. If entries were due and none had an available action, the skip `routine_unavailable` is recorded and the `fallback` action is tried.

`checkRoutines(catalog, routines, dayLength?)` validates routines on their own; `createSimulation` calls it. `entriesFromIntervals` converts any iterable of `{ start, end }` intervals into entries, for calendar-shaped schedules generated elsewhere.

## The turn callback

The callback receives `(engine, actorId, ctx)` and resolves to `{ usedModel, consumed? }`. Only `usedModel: true` counts against the budgets. `consumed` is how many of `ctx.stimuli` it dealt with, oldest first (default: all); the rest stay queued. If the callback throws, none are consumed.

`ctx` carries `tick`, `time`, `day`, `timeOfDay`, `reason` (`'stimulus'` or `'idle'`), `stimuli`, `signal`, a per-agent, per-tick `random`, and `enqueue(agentId, stimulus)` for stimuli seen from the next tick.

An agent is put forward for a turn when:

- a **stimulus** is waiting for it (`sim.enqueue(agentId, stimulus)`), unless a due routine entry is marked `interruptible: false`; or
- it has no stimulus and no due routine, and the **idle policy** says so: `idle: { every: n }` or a pure function. The default is `false`.

`maxPendingStimuli` bounds each queue; the oldest is discarded first and counted in `stats().stimuli.dropped`.

## Budgets and fairness

```ts
budgets: { perTick?: number; perAgentPerDay?: number; total?: number }
```

Each counts turns that reported `usedModel: true`. Omitted means no limit. An agent that is put forward and refused is recorded with the first reason that applies, checked in this order: `agent_day_budget`, `total_budget`, `tick_budget`. It then acts by routine if an entry is due, or by the `fallback` action, or not at all. Its stimuli stay queued.

When more agents ask than the budgets admit, the one that has gone longest without a turn goes first; a waiting stimulus breaks a tie, then the tick's seeded order. A turn that was admitted but reports `usedModel: false` costs nothing, and its place is offered to agents refused later in the same tick.

## Run API

| Member | |
| --- | --- |
| `step({ signal? })` | Run one tick. Resolves to a `TickRecord` (`tick`, `time`, `day`, `order`, `turns`, `aborted`). |
| `run({ until?, ticks?, signal? })` | Run while time is below `until`, for at most `ticks` ticks, until `signal` aborts. Resolves to `{ ticks, time, stopped }`, where `stopped` is `'until'`, `'ticks'` or `'aborted'`. |
| `enqueue(agentId, stimulus)` | Queue a stimulus. |
| `pending(agentId)` | Stimuli waiting for an agent. |
| `stats()` | `ticks`, `time`, `day`, `turns`, `modelTurns`, `routineTurns`, `fallbackTurns`, `idleTicks`, `skips` by reason, `stimuli` counters, and the same per agent under `agents`. |
| `engine`, `clock`, `agents` | What the simulation runs over. |

Hooks: `onTurn(record)` after each agent's part of a tick, `onTick(record)` after each tick. Both are awaited.

When the signal aborts, the agents that have not acted yet are skipped, the tick ends and `run` resolves with `stopped: 'aborted'`. Every event the engine committed is whole, so the log replays to the world the engine is in. If the turn callback throws for any other reason, the tick still ends and the error is rethrown from `step` / `run`.

Mistakes in options throw `SimulationError` with a `code`: `invalid_options`, `invalid_routine`, `unknown_agent`, `clock_required`, `clock_mismatch`, `busy`.

## Reproducibility

Two simulations with the same options and a turn callback that behaves the same way produce the same `engine.serialize()`. For that to hold, the callback must take its randomness from `ctx.random` (or be otherwise deterministic), the idle policy must be pure, and stimuli must be queued at the same points in the run. To make runs with real model turns repeatable, put the [record/replay backend](/guides/testing/#record-and-replay) under the decider.

Scheduler state (queues, counters, the position in the seeded order) is not serialized. A simulation resumes from an engine's log but starts its own counters afresh.

## See Also

- [Package readme](https://github.com/johnhenry/aimatey/blob/main/packages/simulation/readme.md), the full reference
- [`@johnhenry/aimatey-interactions`](/packages/interactions/)
- [Bounded interactions guide](/guides/bounded-interactions/#which-model-for-which-job), for where a model turn fits
- [`examples/village`](https://github.com/johnhenry/aimatey/tree/main/examples/village): five villagers on this scheduler, with stimuli that carry claims
- Symbol-level documentation under **Complete API Reference** in the sidebar
