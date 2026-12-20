/**
 * An optional bridge from interval sequences to routine windows. It is
 * shaped for the `{ start, end }` intervals that
 * [`@johnhenry/temporals`](https://www.npmjs.com/package/@johnhenry/temporals)
 * yields (`chunks`, `windows`, `sessionize`, ...), but takes any iterable of
 * that shape, so this package does not depend on it.
 *
 * @module
 */

import { SimulationError } from './errors.js';
import type { RoutineEntry } from './routines.js';

/** A half-open span `[start, end)` of points of any type. */
export interface IntervalLike<T> {
  readonly start: T;
  readonly end: T;
}

export interface EntriesFromIntervalsOptions {
  /** Stop at the first interval that starts at or after this simulation time. */
  readonly until?: number;
  /** Read at most this many intervals. Default 1000. The source may be infinite. */
  readonly limit?: number;
}

/**
 * Turn a sequence of intervals into one-off routine entries, one per
 * interval. `toTime` maps a point (a `Temporal.PlainDateTime`, say) to
 * simulation time; you choose the mapping, so no wall clock is read here.
 * Intervals are read in order and reading stops at `until` or `limit`,
 * whichever comes first.
 */
export function entriesFromIntervals<T>(
  intervals: Iterable<IntervalLike<T>>,
  toTime: (point: T) => number,
  entry: Omit<RoutineEntry, 'from' | 'to' | 'repeat'>,
  options: EntriesFromIntervalsOptions = {}
): RoutineEntry[] {
  const limit = options.limit ?? 1000;
  const until = options.until ?? Infinity;
  if (!Number.isInteger(limit) || limit < 0) {
    throw new SimulationError('invalid_options', 'limit must be a non-negative integer');
  }
  const entries: RoutineEntry[] = [];
  if (limit === 0) {
    return entries;
  }
  let read = 0;
  for (const interval of intervals) {
    read += 1;
    const from = toTime(interval.start);
    const to = toTime(interval.end);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      throw new SimulationError('invalid_routine', 'toTime must return finite numbers');
    }
    if (from >= until) {
      break;
    }
    if (from < to) {
      entries.push({ ...entry, from, to });
    }
    if (read >= limit) {
      break;
    }
  }
  return entries;
}
