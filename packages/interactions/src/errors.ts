/**
 * Errors thrown for developer or integration mistakes: a bad vocabulary or
 * catalog, a corrupt log, metadata that is not declared. A proposal an agent
 * gets wrong is never an error; it is a `rejected` verdict.
 *
 * @module
 */

export type InteractionErrorCode =
  | 'invalid_vocabulary'
  | 'invalid_catalog'
  | 'invalid_world'
  | 'invalid_event'
  | 'invalid_metadata'
  | 'invalid_clock'
  | 'invalid_id'
  | 'not_serializable'
  | 'replay_mismatch'
  | 'context_misuse';

export class InteractionError extends Error {
  readonly code: InteractionErrorCode;

  constructor(code: InteractionErrorCode, message: string) {
    super(message);
    this.name = 'InteractionError';
    this.code = code;
  }
}
