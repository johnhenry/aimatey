/**
 * @johnhenry/aimatey-simulation
 *
 * Runs many agents over one `@johnhenry/aimatey-interactions` engine: a
 * virtual clock, model-free routines, and a seeded scheduler that treats a
 * model turn as a budgeted exception. No model is called anywhere in this
 * package; the turn is a callback you inject.
 *
 * @module
 */

export { SimulationError, type SimulationErrorCode } from './errors.js';

export {
  createVirtualClock,
  phaseOf,
  type VirtualClock,
  type VirtualClockOptions,
} from './clock.js';

export {
  actionsOf,
  checkRoutines,
  dueEntries,
  firstAvailable,
  occurrenceOf,
  type DueEntry,
  type RoutineAction,
  type RoutineEntry,
  type Routines,
} from './routines.js';

export {
  entriesFromIntervals,
  type EntriesFromIntervalsOptions,
  type IntervalLike,
} from './intervals.js';

export {
  SKIP_REASONS,
  createSimulation,
  type AgentStats,
  type Budgets,
  type IdleInfo,
  type IdlePolicy,
  type RunOptions,
  type RunResult,
  type Simulation,
  type SimulationOptions,
  type SimulationStats,
  type SkipReason,
  type StepOptions,
  type TickRecord,
  type Turn,
  type TurnContext,
  type TurnReason,
  type TurnRecord,
  type TurnResult,
} from './simulation.js';
