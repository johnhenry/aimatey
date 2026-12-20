/**
 * Errors thrown for developer or integration mistakes: bad options, a
 * routine that names something the catalog does not have, an engine whose
 * clock is not the simulation's. An agent being over budget is never an
 * error; it is a recorded skip.
 *
 * @module
 */

export type SimulationErrorCode =
  | 'invalid_options'
  | 'invalid_routine'
  | 'unknown_agent'
  | 'clock_required'
  | 'clock_mismatch'
  | 'busy';

export class SimulationError extends Error {
  readonly code: SimulationErrorCode;

  constructor(code: SimulationErrorCode, message: string) {
    super(message);
    this.name = 'SimulationError';
    this.code = code;
  }
}
