/**
 * The scheduler. Each tick it decides, for every agent, whether the agent
 * acts by routine (no model), gets a turn through the injected callback
 * (which may use a model, within budget), falls back, or does nothing; then
 * it carries those decisions out one at a time, in an order fixed by the
 * seed.
 *
 * @module
 */

import { createSeededRandom, isAgent } from '@johnhenry/aimatey-interactions';
import type { Engine, Id, SeededRandom, Verdict } from '@johnhenry/aimatey-interactions';

import { createVirtualClock } from './clock.js';
import type { VirtualClock } from './clock.js';
import { SimulationError } from './errors.js';
import { actionsOf, checkAction, checkRoutines, dueEntries, firstAvailable } from './routines.js';
import type { DueEntry, RoutineAction, Routines } from './routines.js';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Caps on turns that use a model. Omit a cap for "no limit". */
export interface Budgets {
  /** Most model turns in one tick, across all agents. */
  readonly perTick?: number;
  /** Most model turns one agent may take in one simulation day. */
  readonly perAgentPerDay?: number;
  /** Most model turns over the life of the simulation. */
  readonly total?: number;
}

/** Why an agent did not get what it would otherwise have had this tick. */
export type SkipReason =
  | 'tick_budget'
  | 'agent_day_budget'
  | 'total_budget'
  | 'routine_unavailable'
  | 'aborted';

export const SKIP_REASONS: readonly SkipReason[] = [
  'tick_budget',
  'agent_day_budget',
  'total_budget',
  'routine_unavailable',
  'aborted',
];

/** Why an agent was put forward for a turn. */
export type TurnReason = 'stimulus' | 'idle';

/** What the turn callback must resolve to. Extra fields are passed through to `onTurn`. */
export interface TurnResult {
  /** Whether the turn called a model. Only such turns count against budgets. */
  readonly usedModel: boolean;
  /**
   * How many of `ctx.stimuli` (oldest first) the turn dealt with. The rest
   * stay queued, in order, ahead of anything queued later. Default: all.
   * Must be a whole number from 0 to `ctx.stimuli.length`.
   */
  readonly consumed?: number;
}

/** What the turn callback is told about the moment it runs in. */
export interface TurnContext<S = unknown> {
  /** Index of the tick: 0, 1, 2, ... */
  readonly tick: number;
  /** Simulation time of the tick; the engine stamps events with the same value. */
  readonly time: number;
  /** Index of the simulation day. */
  readonly day: number;
  /** Time since the day began. */
  readonly timeOfDay: number;
  readonly reason: TurnReason;
  /**
   * The stimuli that were waiting for this agent when the tick began,
   * oldest first. The first `consumed` of them (default: all) leave the
   * queue when the turn resolves; if it throws, none do.
   */
  readonly stimuli: readonly S[];
  /** The signal given to `step()` / `run()`, if any. */
  readonly signal: AbortSignal | undefined;
  /** Repeatable randomness for this agent and tick, independent of turn order. */
  readonly random: SeededRandom;
  /** Queue a stimulus for an agent (heard speech, say). It is seen from the next tick on. */
  enqueue(agentId: Id, stimulus: S): void;
}

/**
 * One agent's turn. It is expected to read `engine.available(actorId)`,
 * decide, and commit through `engine.propose(...)`. Turns are awaited one
 * at a time, so the engine has a single writer.
 */
export type Turn<S = unknown, R extends TurnResult = TurnResult> = (
  engine: Engine,
  actorId: Id,
  ctx: TurnContext<S>
) => Promise<R> | R;

/** What the idle policy is told. */
export interface IdleInfo {
  readonly agentId: Id;
  readonly tick: number;
  readonly time: number;
  readonly day: number;
  readonly timeOfDay: number;
  /** Ticks since this agent was last given a turn; `Infinity` if never. */
  readonly ticksSinceTurn: number;
}

/**
 * When an agent with no due routine and no stimulus should be put forward
 * for a turn anyway. `false`: never (default). `{ every }`: when it has had
 * no turn for that many ticks. A function: must be pure.
 */
export type IdlePolicy = false | { readonly every: number } | ((info: IdleInfo) => boolean);

/** What one agent did in one tick. */
export interface TurnRecord<R extends TurnResult = TurnResult> {
  readonly tick: number;
  readonly time: number;
  readonly agentId: Id;
  /**
   * `turn`: the callback ran. `routine`: a routine entry acted.
   * `fallback`: the fallback action was used. `idle`: nothing was done.
   */
  readonly kind: 'turn' | 'routine' | 'fallback' | 'idle';
  /** Whether the callback ran and reported using a model. */
  readonly usedModel: boolean;
  /** Set when the agent was put forward for a turn, whether or not it got one. */
  readonly reason?: TurnReason;
  /** What was withheld from the agent this tick, and why. */
  readonly skips: readonly SkipReason[];
  /** The routine or fallback action that was committed. */
  readonly action?: {
    readonly interaction: Id;
    readonly params: Readonly<Record<string, string | number>>;
    /** Index of the routine entry; absent for the fallback action. */
    readonly entry?: number;
    readonly entryId?: string;
    readonly verdict: Verdict;
  };
  /** How many stimuli were handed to the callback. */
  readonly stimuli: number;
  /** How many of them the callback consumed; the rest were left queued. */
  readonly consumed: number;
  /** How many events the engine logged for this agent's part of the tick. */
  readonly events: number;
  /** What the callback resolved to. */
  readonly result?: R;
}

/** One tick, after it has run. */
export interface TickRecord<R extends TurnResult = TurnResult> {
  readonly tick: number;
  readonly time: number;
  readonly day: number;
  /** The order agents were taken in. */
  readonly order: readonly Id[];
  readonly turns: readonly TurnRecord<R>[];
  /** Whether the signal aborted during this tick. */
  readonly aborted: boolean;
}

export interface AgentStats {
  /** Times the callback ran for this agent. */
  readonly turns: number;
  /** Of those, the ones that used a model. */
  readonly modelTurns: number;
  readonly routineTurns: number;
  readonly fallbackTurns: number;
  /** Ticks in which the agent did nothing. */
  readonly idleTicks: number;
  /**
   * Times each reason withheld something. `agent_day_budget` and
   * `total_budget` count once per wait: an agent that keeps asking while its
   * budget stays spent is counted once, not once per tick, and counted again
   * only after it was served or stopped asking. Each `TurnRecord` still
   * lists the reasons that applied in its own tick.
   */
  readonly skips: Readonly<Record<SkipReason, number>>;
  /** Stimuli waiting for the agent. */
  readonly pending: number;
  /** Model turns taken in the current simulation day. */
  readonly modelTurnsToday: number;
}

export interface SimulationStats {
  /** Ticks completed. */
  readonly ticks: number;
  /** Current simulation time (the next tick's). */
  readonly time: number;
  readonly day: number;
  readonly turns: number;
  readonly modelTurns: number;
  readonly routineTurns: number;
  readonly fallbackTurns: number;
  readonly idleTicks: number;
  readonly skips: Readonly<Record<SkipReason, number>>;
  readonly stimuli: {
    readonly enqueued: number;
    readonly delivered: number;
    /** Discarded because an agent's queue was full. */
    readonly dropped: number;
    readonly pending: number;
  };
  readonly agents: Readonly<Record<Id, AgentStats>>;
}

export interface SimulationOptions<S = unknown, R extends TurnResult = TurnResult> {
  /**
   * The engine to run over, or a function that builds it from the
   * simulation clock: `(clock) => createEngine({ catalog, initial, clock })`.
   * An engine built beforehand must have been given `clock.now` of the
   * `clock` passed here, or its events would not carry simulation time.
   */
  readonly engine: Engine | ((clock: () => number) => Engine);
  /** The clock an already built `engine` uses. Not combined with `tickSize` / `start` / `dayLength`. */
  readonly clock?: VirtualClock;
  /** Who takes part, in a fixed base order. Default: every agent in the vocabulary. */
  readonly agents?: readonly Id[];
  /** Model-free behaviour per agent. */
  readonly routines?: Routines;
  /** The turn callback. Without it the simulation runs on routines alone. */
  readonly turn?: Turn<S, R>;
  readonly budgets?: Budgets;
  /** Seed for the tick order. Default 0. */
  readonly seed?: number;
  /** Simulation time per tick. Default 1. */
  readonly tickSize?: number;
  /** Simulation time of the first tick. Default 0. */
  readonly start?: number;
  /** Length of a simulation day. Default 24. */
  readonly dayLength?: number;
  /** When to put an agent with nothing to do forward for a turn. Default `false`. */
  readonly idle?: IdlePolicy;
  /**
   * What an agent does when it was refused a turn or its due routine had
   * nothing available, e.g. `{ interaction: 'wait' }`. Default: nothing.
   */
  readonly fallback?: RoutineAction;
  /** Most stimuli kept per agent; the oldest is discarded beyond that. Default: no limit. */
  readonly maxPendingStimuli?: number;
  /** Called after each agent's part of a tick. Awaited. */
  readonly onTurn?: (record: TurnRecord<R>) => void | Promise<void>;
  /** Called after each tick. Awaited. */
  readonly onTick?: (record: TickRecord<R>) => void | Promise<void>;
}

export interface StepOptions {
  readonly signal?: AbortSignal;
}

export interface RunOptions {
  /** Run ticks while simulation time is below this. */
  readonly until?: number;
  /** Run at most this many ticks. */
  readonly ticks?: number;
  /** Stop when this aborts. At least one of the three is required. */
  readonly signal?: AbortSignal;
}

export interface RunResult {
  /** Ticks run by this call. */
  readonly ticks: number;
  /** Simulation time afterwards. */
  readonly time: number;
  readonly stopped: 'until' | 'ticks' | 'aborted';
}

export interface Simulation<S = unknown, R extends TurnResult = TurnResult> {
  readonly engine: Engine;
  readonly clock: VirtualClock;
  /** The participating agents, in base order. */
  readonly agents: readonly Id[];
  /** Run one tick. */
  step(options?: StepOptions): Promise<TickRecord<R>>;
  /** Run ticks until a bound is reached or the signal aborts. Resolves either way. */
  run(options: RunOptions): Promise<RunResult>;
  /** Queue a stimulus for an agent. The payload is opaque and only ever handed to the turn callback. */
  enqueue(agentId: Id, stimulus: S): void;
  /** How many stimuli are waiting for an agent. */
  pending(agentId: Id): number;
  /** Counters so far. A fresh object each call. */
  stats(): SimulationStats;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

interface AgentState {
  readonly id: Id;
  readonly index: number;
  queue: unknown[];
  /** Tick this agent was last given a turn; -1 if never. */
  lastTurnTick: number;
  /** The spent-budget reason this agent has already been counted for, until it is served or stops asking. */
  waitingOn: SkipReason | undefined;
  modelDay: number;
  modelTurnsToday: number;
  /** `entryIndex:occurrence` of `once` entries that have acted. */
  readonly fired: Set<string>;
  turns: number;
  modelTurns: number;
  routineTurns: number;
  fallbackTurns: number;
  idleTicks: number;
  readonly skips: Record<SkipReason, number>;
}

interface Plan {
  readonly agent: AgentState;
  readonly due: readonly DueEntry[];
  readonly reason: TurnReason | undefined;
  /** Stimuli queued when the plan was made; later arrivals wait for the next tick. */
  readonly stimuli: number;
  granted: boolean;
  denied: SkipReason | undefined;
}

/** Budget bookkeeping for the tick being run. */
interface TickBudget {
  /** Turns admitted by the plan that have not started yet. */
  reserved: number;
  /** Turns in this tick that reported using a model. */
  used: number;
}

function emptySkips(): Record<SkipReason, number> {
  return {
    tick_budget: 0,
    agent_day_budget: 0,
    total_budget: 0,
    routine_unavailable: 0,
    aborted: 0,
  };
}

function cap(name: string, value: number | undefined): number {
  if (value === undefined) {
    return Infinity;
  }
  if (value !== Infinity && !(Number.isInteger(value) && value >= 0)) {
    throw new SimulationError(
      'invalid_options',
      `${name} must be a non-negative integer or Infinity`
    );
  }
  return value;
}

/** Read fresh each time: the flag changes while a turn is awaited. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** A seed for one agent's turn in one tick, so its randomness does not depend on turn order. */
function turnSeed(seed: number, tick: number, index: number): number {
  return (seed ^ Math.imul(tick + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0;
}

/**
 * Create a simulation over an interaction engine.
 *
 * Given the same options (the same seed above all) and a turn callback
 * that behaves the same way, two simulations produce the same event log,
 * byte for byte: `engine.serialize()` is equal.
 *
 * Throws `SimulationError` for options that do not fit the engine's
 * catalog.
 */
export function createSimulation<S = unknown, R extends TurnResult = TurnResult>(
  options: SimulationOptions<S, R>
): Simulation<S, R> {
  // -- clock and engine -----------------------------------------------------
  let clock: VirtualClock;
  let engine: Engine;
  if (options.clock !== undefined) {
    if (
      options.tickSize !== undefined ||
      options.start !== undefined ||
      options.dayLength !== undefined
    ) {
      throw new SimulationError(
        'invalid_options',
        'pass either clock or tickSize / start / dayLength, not both'
      );
    }
    clock = options.clock;
    engine = typeof options.engine === 'function' ? options.engine(clock.now) : options.engine;
  } else {
    if (typeof options.engine !== 'function') {
      throw new SimulationError(
        'clock_required',
        'an engine built beforehand needs the clock it was built with; pass clock, or pass engine as (clock) => createEngine({ ..., clock })'
      );
    }
    clock = createVirtualClock({
      ...(options.start === undefined ? {} : { start: options.start }),
      ...(options.tickSize === undefined ? {} : { tickSize: options.tickSize }),
      ...(options.dayLength === undefined ? {} : { dayLength: options.dayLength }),
    });
    engine = options.engine(clock.now);
  }
  const { catalog } = engine;
  const { vocabulary } = catalog;

  // -- options --------------------------------------------------------------
  const seed = options.seed ?? 0;
  if (typeof seed !== 'number' || !Number.isFinite(seed)) {
    throw new SimulationError('invalid_options', 'seed must be a finite number');
  }
  const perTick = cap('budgets.perTick', options.budgets?.perTick);
  const perAgentPerDay = cap('budgets.perAgentPerDay', options.budgets?.perAgentPerDay);
  const total = cap('budgets.total', options.budgets?.total);
  const maxPending = cap('maxPendingStimuli', options.maxPendingStimuli);

  const agentIds = options.agents ?? Object.keys(vocabulary.agents);
  const seen = new Set<Id>();
  for (const id of agentIds) {
    if (!isAgent(vocabulary, id)) {
      throw new SimulationError('unknown_agent', `agents: ${String(id)} is not a declared agent`);
    }
    if (seen.has(id)) {
      throw new SimulationError('invalid_options', `agents: ${id} is listed twice`);
    }
    seen.add(id);
  }

  const routines: Routines = options.routines ?? {};
  checkRoutines(catalog, routines, clock.dayLength);
  for (const id of Object.keys(routines)) {
    if (!seen.has(id)) {
      throw new SimulationError('invalid_routine', `${id}: has a routine but does not take part`);
    }
  }

  const { fallback, turn, onTurn, onTick } = options;
  if (fallback !== undefined) {
    const problems = checkAction(catalog, fallback, 'fallback');
    if (problems.length > 0) {
      throw new SimulationError('invalid_options', problems.join('; '));
    }
  }
  if (turn !== undefined && typeof turn !== 'function') {
    throw new SimulationError('invalid_options', 'turn must be a function');
  }
  const idle: IdlePolicy = options.idle ?? false;
  if (
    idle !== false &&
    typeof idle !== 'function' &&
    !(Number.isInteger(idle.every) && idle.every >= 1)
  ) {
    throw new SimulationError('invalid_options', 'idle.every must be an integer of at least 1');
  }

  // -- state ----------------------------------------------------------------
  const states: AgentState[] = agentIds.map((id, index) => ({
    id,
    index,
    queue: [],
    lastTurnTick: -1,
    waitingOn: undefined,
    modelDay: clock.day(),
    modelTurnsToday: 0,
    fired: new Set<string>(),
    turns: 0,
    modelTurns: 0,
    routineTurns: 0,
    fallbackTurns: 0,
    idleTicks: 0,
    skips: emptySkips(),
  }));
  const byId = new Map<Id, AgentState>(states.map((state) => [state.id, state]));
  const orderRandom = createSeededRandom(seed);
  let ticks = 0;
  let modelTurnsTotal = 0;
  let enqueued = 0;
  let delivered = 0;
  let dropped = 0;
  let busy = false;

  const stateOf = (agentId: Id): AgentState => {
    const state = byId.get(agentId);
    if (state === undefined) {
      throw new SimulationError('unknown_agent', `${String(agentId)} does not take part`);
    }
    return state;
  };

  const enqueue = (agentId: Id, stimulus: S): void => {
    const state = stateOf(agentId);
    if (turn === undefined) {
      throw new SimulationError(
        'invalid_options',
        'a stimulus needs a turn callback to receive it'
      );
    }
    enqueued += 1;
    state.queue.push(stimulus);
    while (state.queue.length > maxPending) {
      state.queue.shift();
      dropped += 1;
    }
  };

  const wantsIdleTurn = (state: AgentState, tick: number, time: number): boolean => {
    if (idle === false) {
      return false;
    }
    const ticksSinceTurn = state.lastTurnTick < 0 ? Infinity : tick - state.lastTurnTick;
    if (typeof idle === 'function') {
      return (
        idle({
          agentId: state.id,
          tick,
          time,
          day: clock.day(),
          timeOfDay: clock.timeOfDay(),
          ticksSinceTurn,
        }) === true
      );
    }
    return ticksSinceTurn >= idle.every;
  };

  /** Fisher-Yates with the seeded generator: the same draws every run. */
  const shuffled = (): AgentState[] => {
    const order = states.slice();
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = orderRandom.int(0, i);
      const held = order[i] as AgentState;
      order[i] = order[j] as AgentState;
      order[j] = held;
    }
    return order;
  };

  /** Decide who is put forward for a turn and which of them the budgets admit. */
  const plan = (
    order: readonly AgentState[],
    tick: number,
    time: number,
    day: number,
    budget: TickBudget
  ): Plan[] => {
    const plans = order.map((agent): Plan => {
      if (agent.modelDay !== day) {
        agent.modelDay = day;
        agent.modelTurnsToday = 0;
      }
      const due = dueEntries(routines[agent.id] ?? [], time, clock.dayLength).filter(
        ({ entry, index, occurrence }) =>
          entry.once !== true || !agent.fired.has(`${index}:${occurrence}`)
      );
      let reason: TurnReason | undefined;
      if (turn !== undefined) {
        if (agent.queue.length > 0) {
          if (!due.some(({ entry }) => entry.interruptible === false)) {
            reason = 'stimulus';
          }
        } else if (due.length === 0 && wantsIdleTurn(agent, tick, time)) {
          reason = 'idle';
        }
      }
      return { agent, due, reason, stimuli: agent.queue.length, granted: false, denied: undefined };
    });

    // Whoever has waited longest for a turn goes first; a stimulus breaks
    // a tie, then the tick order. An agent that keeps asking is therefore
    // behind at most every other agent once, and cannot starve.
    const position = new Map(order.map((agent, index) => [agent, index]));
    const asking = plans
      .filter((item) => item.reason !== undefined)
      .sort(
        (a, b) =>
          a.agent.lastTurnTick - b.agent.lastTurnTick ||
          Number(b.reason === 'stimulus') - Number(a.reason === 'stimulus') ||
          (position.get(a.agent) ?? 0) - (position.get(b.agent) ?? 0)
      );
    let granted = 0;
    for (const item of asking) {
      if (item.agent.modelTurnsToday >= perAgentPerDay) {
        item.denied = 'agent_day_budget';
      } else if (modelTurnsTotal + granted >= total) {
        item.denied = 'total_budget';
      } else if (granted >= perTick) {
        item.denied = 'tick_budget';
      } else {
        item.granted = true;
        granted += 1;
      }
    }
    budget.reserved = granted;
    return plans;
  };

  const commit = (
    agent: AgentState,
    action: RoutineAction
  ): { params: Readonly<Record<string, string | number>>; verdict: Verdict } => {
    const params = { ...(action.params ?? {}) };
    const { verdict } = engine.propose({
      actorId: agent.id,
      interactionId: action.interaction,
      params,
    });
    return { params, verdict };
  };

  /** Put stimuli back in front of what was queued since, and apply the queue limit. */
  const requeue = (agent: AgentState, back: readonly unknown[]): void => {
    if (back.length === 0) {
      return;
    }
    agent.queue.unshift(...back);
    while (agent.queue.length > maxPending) {
      agent.queue.shift();
      dropped += 1;
    }
  };

  /** Carry out one agent's part of the tick. */
  const act = async (
    item: Plan,
    tick: number,
    time: number,
    day: number,
    budget: TickBudget,
    signal: AbortSignal | undefined
  ): Promise<{ record: TurnRecord<R>; aborted: boolean }> => {
    const { agent, due, reason } = item;
    const seqBefore = engine.world().seq;
    const skips: SkipReason[] = [];
    const base = { tick, time, agentId: agent.id };
    const finish = (
      rest: Omit<
        TurnRecord<R>,
        'tick' | 'time' | 'agentId' | 'skips' | 'events' | 'reason' | 'consumed'
      > & { consumed?: number }
    ): TurnRecord<R> => {
      const world = engine.world();
      if (world.seq !== seqBefore && world.time !== time) {
        throw new SimulationError(
          'clock_mismatch',
          `the engine stamped an event with ${world.time} during the tick at ${time}; build the engine with the simulation clock`
        );
      }
      // Running out of a day or total budget is a state, not an event: count
      // it when the wait begins, not on every tick it lasts.
      const waiting = skips.find((skip) => skip === 'agent_day_budget' || skip === 'total_budget');
      for (const skip of skips) {
        if (skip !== waiting || agent.waitingOn !== waiting) {
          agent.skips[skip] += 1;
        }
      }
      if (rest.kind !== 'idle' || !skips.includes('aborted')) {
        agent.waitingOn = waiting;
      }
      return {
        ...base,
        consumed: 0,
        ...rest,
        ...(reason === undefined ? {} : { reason }),
        skips,
        events: world.seq - seqBefore,
      };
    };

    if (isAborted(signal)) {
      skips.push('aborted');
      return { record: finish({ kind: 'idle', usedModel: false, stimuli: 0 }), aborted: true };
    }

    if (item.granted) {
      budget.reserved -= 1;
    } else if (
      (item.denied === 'tick_budget' || item.denied === 'total_budget') &&
      budget.used + budget.reserved < perTick &&
      modelTurnsTotal + budget.reserved < total
    ) {
      // An earlier turn in this tick was admitted but used no model, so
      // its place is free again.
      item.granted = true;
      item.denied = undefined;
    }

    if (item.granted && turn !== undefined && reason !== undefined) {
      // What was queued when the tick began is handed over; anything queued
      // since (by an earlier turn this tick, say) is seen from the next tick.
      const stimuli = agent.queue.splice(0, item.stimuli) as S[];
      let result: R;
      let consumed = stimuli.length;
      try {
        result = await turn(engine, agent.id, {
          tick,
          time,
          day,
          timeOfDay: clock.timeOfDay(),
          reason,
          stimuli,
          signal,
          random: createSeededRandom(turnSeed(seed, tick, agent.index)),
          enqueue,
        });
        if (
          typeof result !== 'object' ||
          result === null ||
          typeof result.usedModel !== 'boolean'
        ) {
          throw new SimulationError(
            'invalid_options',
            'turn must resolve to an object with a boolean usedModel'
          );
        }
        if (result.consumed !== undefined) {
          if (
            !Number.isInteger(result.consumed) ||
            result.consumed < 0 ||
            result.consumed > stimuli.length
          ) {
            throw new SimulationError(
              'invalid_options',
              `turn consumed ${String(result.consumed)} of ${stimuli.length} stimuli; it must be a whole number in that range`
            );
          }
          consumed = result.consumed;
        }
      } catch (error) {
        // Not delivered: the stimuli go back to the front of the queue.
        requeue(agent, stimuli);
        if (isAborted(signal)) {
          skips.push('aborted');
          return {
            record: finish({ kind: 'idle', usedModel: false, stimuli: 0 }),
            aborted: true,
          };
        }
        throw error;
      }
      requeue(agent, stimuli.slice(consumed));
      delivered += consumed;
      agent.lastTurnTick = tick;
      agent.turns += 1;
      if (result.usedModel) {
        agent.modelTurns += 1;
        agent.modelTurnsToday += 1;
        modelTurnsTotal += 1;
        budget.used += 1;
      }
      return {
        record: finish({
          kind: 'turn',
          usedModel: result.usedModel,
          stimuli: stimuli.length,
          consumed,
          result,
        }),
        aborted: false,
      };
    }

    if (item.denied !== undefined) {
      skips.push(item.denied);
    }
    for (const { entry, index, occurrence } of due) {
      const action = firstAvailable(engine, agent.id, actionsOf(entry));
      if (action !== null) {
        const { params, verdict } = commit(agent, action);
        if (entry.once === true) {
          agent.fired.add(`${index}:${occurrence}`);
        }
        agent.routineTurns += 1;
        return {
          record: finish({
            kind: 'routine',
            usedModel: false,
            stimuli: 0,
            action: {
              interaction: action.interaction,
              params,
              entry: index,
              ...(entry.id === undefined ? {} : { entryId: entry.id }),
              verdict,
            },
          }),
          aborted: false,
        };
      }
    }
    if (due.length > 0) {
      skips.push('routine_unavailable');
    }
    if (skips.length > 0 && fallback !== undefined) {
      const action = firstAvailable(engine, agent.id, [fallback]);
      if (action !== null) {
        const { params, verdict } = commit(agent, action);
        agent.fallbackTurns += 1;
        return {
          record: finish({
            kind: 'fallback',
            usedModel: false,
            stimuli: 0,
            action: { interaction: action.interaction, params, verdict },
          }),
          aborted: false,
        };
      }
    }
    agent.idleTicks += 1;
    return { record: finish({ kind: 'idle', usedModel: false, stimuli: 0 }), aborted: false };
  };

  const step = async (stepOptions: StepOptions = {}): Promise<TickRecord<R>> => {
    if (busy) {
      throw new SimulationError('busy', 'a tick is already running; await it first');
    }
    busy = true;
    const { signal } = stepOptions;
    const tick = clock.tick();
    const time = clock.now();
    const day = clock.day();
    const turns: TurnRecord<R>[] = [];
    let aborted = false;
    let order: AgentState[] = [];
    try {
      order = shuffled();
      const budget: TickBudget = { reserved: 0, used: 0 };
      for (const item of plan(order, tick, time, day, budget)) {
        const outcome = await act(item, tick, time, day, budget, signal);
        aborted = aborted || outcome.aborted;
        turns.push(outcome.record);
        if (onTurn !== undefined) {
          await onTurn(outcome.record);
        }
      }
    } finally {
      // A tick always ends, even on an error: agents that acted are not
      // asked again at the same time.
      clock.advance();
      ticks += 1;
      busy = false;
    }
    const record: TickRecord<R> = {
      tick,
      time,
      day,
      order: order.map((agent) => agent.id),
      turns,
      aborted,
    };
    if (onTick !== undefined) {
      await onTick(record);
    }
    return record;
  };

  const run = async (runOptions: RunOptions): Promise<RunResult> => {
    const { until, signal } = runOptions;
    const limit = runOptions.ticks;
    if (until === undefined && limit === undefined && signal === undefined) {
      throw new SimulationError('invalid_options', 'run needs until, ticks or a signal');
    }
    if (until !== undefined && (typeof until !== 'number' || Number.isNaN(until))) {
      throw new SimulationError('invalid_options', 'until must be a number');
    }
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 0)) {
      throw new SimulationError('invalid_options', 'ticks must be a non-negative integer');
    }
    let done = 0;
    for (;;) {
      if (isAborted(signal)) {
        return { ticks: done, time: clock.now(), stopped: 'aborted' };
      }
      if (limit !== undefined && done >= limit) {
        return { ticks: done, time: clock.now(), stopped: 'ticks' };
      }
      if (until !== undefined && clock.now() >= until) {
        return { ticks: done, time: clock.now(), stopped: 'until' };
      }
      const record = await step(signal === undefined ? {} : { signal });
      done += 1;
      if (record.aborted) {
        return { ticks: done, time: clock.now(), stopped: 'aborted' };
      }
    }
  };

  const stats = (): SimulationStats => {
    const skips = emptySkips();
    const agents: Record<Id, AgentStats> = {};
    let turnsTotal = 0;
    let routineTurns = 0;
    let fallbackTurns = 0;
    let idleTicks = 0;
    let pending = 0;
    const day = clock.day();
    for (const state of states) {
      for (const reason of SKIP_REASONS) {
        skips[reason] += state.skips[reason];
      }
      turnsTotal += state.turns;
      routineTurns += state.routineTurns;
      fallbackTurns += state.fallbackTurns;
      idleTicks += state.idleTicks;
      pending += state.queue.length;
      agents[state.id] = {
        turns: state.turns,
        modelTurns: state.modelTurns,
        routineTurns: state.routineTurns,
        fallbackTurns: state.fallbackTurns,
        idleTicks: state.idleTicks,
        skips: { ...state.skips },
        pending: state.queue.length,
        modelTurnsToday: state.modelDay === day ? state.modelTurnsToday : 0,
      };
    }
    return {
      ticks,
      time: clock.now(),
      day,
      turns: turnsTotal,
      modelTurns: modelTurnsTotal,
      routineTurns,
      fallbackTurns,
      idleTicks,
      skips,
      stimuli: { enqueued, delivered, dropped, pending },
      agents,
    };
  };

  return {
    engine,
    clock,
    agents: agentIds.slice(),
    step,
    run,
    enqueue,
    pending: (agentId) => stateOf(agentId).queue.length,
    stats,
  };
}
