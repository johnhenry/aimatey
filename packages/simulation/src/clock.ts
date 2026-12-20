/**
 * The virtual clock. Simulation time is a tick counter times a tick size;
 * nothing here reads the wall clock.
 *
 * @module
 */

import { SimulationError } from './errors.js';

export interface VirtualClockOptions {
  /** Simulation time of tick 0. Default 0. */
  readonly start?: number;
  /** Simulation time added per tick. Default 1. */
  readonly tickSize?: number;
  /** Length of one simulation day, in the same unit. Default 24. */
  readonly dayLength?: number;
}

export interface VirtualClock {
  readonly start: number;
  readonly tickSize: number;
  readonly dayLength: number;
  /**
   * Current simulation time. A bound function: pass it as the `clock` of
   * `createEngine` so every event is stamped with simulation time.
   */
  readonly now: () => number;
  /** Index of the current tick: 0, 1, 2, ... */
  tick(): number;
  /** Index of the current simulation day: `floor(now / dayLength)`. */
  day(): number;
  /** Time since the current day began, in `[0, dayLength)`. */
  timeOfDay(): number;
  /** Move to the next tick and return the new time. */
  advance(): number;
}

function positive(name: string, value: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new SimulationError('invalid_options', `${name} must be a finite number above 0`);
  }
}

/** `value mod period`, always in `[0, period)`. */
export function phaseOf(value: number, period: number): number {
  const raw = value % period;
  const phase = raw < 0 ? raw + period : raw;
  // A value a rounding error short of a period boundary is on it.
  return period - phase <= 1e-9 * Math.max(1, period) ? 0 : phase;
}

/** Drop floating-point noise (28.999999999999996 -> 29) so edges fall where they are written. */
function snap(value: number): number {
  return Number(value.toPrecision(12));
}

/**
 * Create a virtual clock. Time is computed as `start + tick * tickSize`
 * rather than accumulated, and rounded to 12 significant digits, so a
 * fractional tick size neither drifts nor lands a hair short of a day or
 * window edge.
 */
export function createVirtualClock(options: VirtualClockOptions = {}): VirtualClock {
  const start = options.start ?? 0;
  const tickSize = options.tickSize ?? 1;
  const dayLength = options.dayLength ?? 24;
  if (typeof start !== 'number' || !Number.isFinite(start)) {
    throw new SimulationError('invalid_options', 'start must be a finite number');
  }
  positive('tickSize', tickSize);
  positive('dayLength', dayLength);

  let index = 0;
  const now = (): number => snap(start + index * tickSize);
  return {
    start,
    tickSize,
    dayLength,
    now,
    tick: () => index,
    day: () => Math.floor(now() / dayLength),
    timeOfDay: () => phaseOf(now(), dayLength),
    advance() {
      index += 1;
      return now();
    },
  };
}
