/**
 * Routines: what an agent does without a model. A routine is an ordered
 * list of entries, each "inside this window of simulation time, do this
 * interaction if the engine allows it, otherwise that one". Entries are
 * plain data and are evaluated the same way every time.
 *
 * @module
 */

import { isAgent } from '@johnhenry/aimatey-interactions';
import type { Catalog, Engine, Id } from '@johnhenry/aimatey-interactions';

import { phaseOf } from './clock.js';
import { SimulationError } from './errors.js';

/** One interaction with fixed parameters. */
export interface RoutineAction {
  readonly interaction: Id;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface RoutineEntry {
  /** A label carried into turn records. Not stored anywhere else. */
  readonly id?: string;
  /**
   * Start of the window, inclusive. Without `repeat` it is a simulation
   * time (default: no lower bound). With `repeat` it is an offset into the
   * period (default 0).
   */
  readonly from?: number;
  /**
   * End of the window, exclusive. Without `repeat` it is a simulation time
   * (default: no upper bound). With `repeat` it is an offset into the
   * period (default: the period); a `to` below `from` wraps into the next
   * period, as in "from 22 to 6".
   */
  readonly to?: number;
  /**
   * `'daily'` repeats the window every simulation day; a number repeats it
   * every that many units of simulation time. Omit for a one-off window.
   */
  readonly repeat?: 'daily' | number;
  /** Act at most once per occurrence of the window. Default `false`: act on every tick inside it. */
  readonly once?: boolean;
  /**
   * `false` keeps the agent on this routine even when a stimulus is waiting
   * for it; the stimulus stays queued. Default `true`: a stimulus gets a
   * model turn first if the budget allows.
   */
  readonly interruptible?: boolean;
  /** What to do. */
  readonly do: RoutineAction;
  /** What to try, in order, when `do` is not available. */
  readonly otherwise?: RoutineAction | readonly RoutineAction[];
}

/** Routine entries per agent id, in priority order. */
export type Routines = Readonly<Record<Id, readonly RoutineEntry[]>>;

/** A routine entry that is due, and which occurrence of its window this is. */
export interface DueEntry {
  readonly index: number;
  readonly entry: RoutineEntry;
  readonly occurrence: number;
}

function periodOf(entry: RoutineEntry, dayLength: number): number | null {
  if (entry.repeat === undefined) {
    return null;
  }
  return entry.repeat === 'daily' ? dayLength : entry.repeat;
}

/**
 * Which occurrence of the entry's window contains `time`, or `null` when
 * the entry is not due. A one-off window is occurrence 0; a repeating one
 * is numbered by the period its window started in.
 */
export function occurrenceOf(entry: RoutineEntry, time: number, dayLength: number): number | null {
  const period = periodOf(entry, dayLength);
  if (period === null) {
    const from = entry.from ?? -Infinity;
    const to = entry.to ?? Infinity;
    return time >= from && time < to ? 0 : null;
  }
  const from = entry.from ?? 0;
  const to = entry.to ?? period;
  const phase = phaseOf(time, period);
  const index = Math.round((time - phase) / period);
  if (from < to) {
    return phase >= from && phase < to ? index : null;
  }
  if (phase >= from) {
    return index;
  }
  return phase < to ? index - 1 : null;
}

/** The entries whose window contains `time`, in declaration order. */
export function dueEntries(
  entries: readonly RoutineEntry[],
  time: number,
  dayLength: number
): DueEntry[] {
  const due: DueEntry[] = [];
  entries.forEach((entry, index) => {
    const occurrence = occurrenceOf(entry, time, dayLength);
    if (occurrence !== null) {
      due.push({ index, entry, occurrence });
    }
  });
  return due;
}

/** `do` followed by the `otherwise` fallbacks. */
export function actionsOf(entry: RoutineEntry): readonly RoutineAction[] {
  if (entry.otherwise === undefined) {
    return [entry.do];
  }
  const rest = entry.otherwise;
  return Array.isArray(rest)
    ? [entry.do, ...(rest as readonly RoutineAction[])]
    : [entry.do, rest as RoutineAction];
}

/**
 * The first of `actions` the engine would accept from `actorId` right now,
 * or `null`. Uses `engine.validate`, so nothing is logged.
 */
export function firstAvailable(
  engine: Engine,
  actorId: Id,
  actions: readonly RoutineAction[]
): RoutineAction | null {
  for (const action of actions) {
    const { verdict } = engine.validate({
      actorId,
      interactionId: action.interaction,
      params: action.params ?? {},
    });
    if (verdict.status === 'accepted') {
      return action;
    }
  }
  return null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Problems with one action, as text; empty when it is well formed. */
export function checkAction(catalog: Catalog, action: unknown, where: string): string[] {
  if (!isRecord(action)) {
    return [`${where}: must be an object`];
  }
  const problems: string[] = [];
  const { interaction, params } = action;
  if (typeof interaction !== 'string' || !Object.hasOwn(catalog.interactions, interaction)) {
    problems.push(`${where}: interaction is not in the catalog`);
  }
  if (params !== undefined) {
    if (!isRecord(params)) {
      problems.push(`${where}: params must be an object`);
    } else if (
      Object.values(params).some((value) => typeof value !== 'string' && !isFiniteNumber(value))
    ) {
      problems.push(`${where}: params must be ids or finite numbers`);
    }
  }
  return problems;
}

function checkEntry(catalog: Catalog, entry: unknown, where: string, dayLength: number): string[] {
  if (!isRecord(entry)) {
    return [`${where}: must be an object`];
  }
  const problems: string[] = [];
  const { from, to, repeat } = entry;
  for (const [name, value] of [
    ['from', from],
    ['to', to],
  ] as const) {
    if (value !== undefined && !isFiniteNumber(value)) {
      problems.push(`${where}: ${name} must be a finite number`);
    }
  }
  if (repeat === undefined) {
    if (isFiniteNumber(from) && isFiniteNumber(to) && from >= to) {
      problems.push(`${where}: from must be below to`);
    }
  } else if (repeat !== 'daily' && !(isFiniteNumber(repeat) && repeat > 0)) {
    problems.push(`${where}: repeat must be 'daily' or a number above 0`);
  } else {
    const period = repeat === 'daily' ? dayLength : repeat;
    const start = from ?? 0;
    const end = to ?? period;
    if (isFiniteNumber(start) && (start < 0 || start >= period)) {
      problems.push(`${where}: from must be in [0, ${period})`);
    }
    if (isFiniteNumber(end) && (end <= 0 || end > period)) {
      problems.push(`${where}: to must be in (0, ${period}]`);
    }
    if (start === end) {
      problems.push(`${where}: from and to must differ`);
    }
  }
  for (const name of ['once', 'interruptible'] as const) {
    if (entry[name] !== undefined && typeof entry[name] !== 'boolean') {
      problems.push(`${where}: ${name} must be a boolean`);
    }
  }
  if (entry['id'] !== undefined && typeof entry['id'] !== 'string') {
    problems.push(`${where}: id must be a string`);
  }
  problems.push(...checkAction(catalog, entry['do'], `${where}.do`));
  const otherwise = entry['otherwise'];
  if (otherwise !== undefined) {
    const list: readonly unknown[] = Array.isArray(otherwise) ? otherwise : [otherwise];
    list.forEach((action, index) => {
      problems.push(...checkAction(catalog, action, `${where}.otherwise[${index}]`));
    });
  }
  return problems;
}

/**
 * Check routines against a catalog. Throws `SimulationError`
 * (`invalid_routine`) listing every problem: an unknown agent or
 * interaction, a window that is empty or outside its period, parameters
 * that are not ids or numbers. Whether an action is *available* is not
 * checked here; that depends on the world at the time.
 */
export function checkRoutines(catalog: Catalog, routines: unknown, dayLength = 24): void {
  if (!isRecord(routines)) {
    throw new SimulationError('invalid_routine', 'routines must be an object keyed by agent id');
  }
  const problems: string[] = [];
  for (const [agentId, entries] of Object.entries(routines)) {
    const declared: boolean = isAgent(catalog.vocabulary, agentId);
    if (!declared) {
      problems.push(`${agentId}: not a declared agent`);
      continue;
    }
    if (!Array.isArray(entries)) {
      problems.push(`${agentId}: routine must be an array of entries`);
      continue;
    }
    (entries as readonly unknown[]).forEach((entry, index) => {
      problems.push(...checkEntry(catalog, entry, `${agentId}[${index}]`, dayLength));
    });
  }
  if (problems.length > 0) {
    throw new SimulationError('invalid_routine', problems.join('; '));
  }
}
