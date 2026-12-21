/**
 * @johnhenry/aimatey-interactions
 *
 * A deterministic interaction engine. Agents may only choose from a declared
 * catalog of interactions; the engine validates each proposal against the
 * world and commits the outcome to an append-only event log. The package
 * calls no model itself: `takeTurn` asks a decider the caller passes in,
 * and whatever it answers goes through the same validator.
 *
 * @module
 */

export type {
  AgentSpec,
  AttributeSpec,
  AvailableInteraction,
  Belief,
  BeliefAssessment,
  BeliefInput,
  BeliefSource,
  Catalog,
  CatalogErrorReport,
  CatalogOptions,
  ClaimSpec,
  Effect,
  EntityKind,
  EventMetadata,
  FactInput,
  HistoryPredicate,
  Id,
  InteractionContext,
  InteractionEvent,
  InteractionSpec,
  LogView,
  Menu,
  MetadataSpec,
  MetadataValue,
  Option,
  ParamDomain,
  ParamSpec,
  ParamValue,
  Params,
  Predicate,
  Proposal,
  RejectionReason,
  Scalar,
  Validation,
  ValueDomain,
  Verdict,
  Vocabulary,
  VocabularySpec,
  World,
} from './types.js';

export { DEFAULT_TOKEN_LENGTH, MAX_TOKEN_LENGTH } from './types.js';

export { InteractionError, type InteractionErrorCode } from './errors.js';

export {
  AGENT_KIND,
  DEFAULT_SOURCES,
  beliefKey,
  defineVocabulary,
  factKey,
  isAgent,
  isId,
  isSource,
  isToken,
  kindOf,
  labelOf,
  toldBy,
} from './vocabulary.js';

export { TARGET_PARAM, defineCatalog, defineInteraction, paramsOf } from './catalog.js';

export {
  applyEffects,
  assessClaim,
  beliefsOf,
  checkEffect,
  checkWorld,
  createWorld,
  getFact,
  serializeWorld,
} from './world.js';

export { inParamDomain, resolveAvailable, resolveParamDomains } from './resolver.js';

export { validateProposal } from './validator.js';

export {
  EventLog,
  LOG_FORMAT_VERSION,
  REJECTION_REASONS,
  checkEvent,
  checkMetadata,
  parseEvents,
  serializeEvents,
} from './log.js';

export {
  applyEvent,
  createEngine,
  createStepClock,
  replay,
  verifyLog,
  type Engine,
  type EngineOptions,
  type ProposeResult,
} from './engine.js';

export {
  MAX_SCORE_LEVELS,
  fromScoreAnswer,
  scoreLevels,
  toChoiceQuestion,
  toParamQuestion,
  type ChoiceQuestion,
  type ScoreQuestion,
} from './decisions.js';

export {
  HEAR_PARAMS,
  HEAR_STANCES,
  defineHearInteraction,
  type HearInteractionOptions,
} from './hear.js';

export {
  DEFAULT_TURN_INSTRUCTIONS,
  UNTRUSTED_REMINDER,
  assembleContext,
  buildTrustedState,
  serializeStateProse,
  sha256Hex,
  type ContextOptions,
  type FactRef,
  type Perception,
  type TrustedBelief,
  type TrustedFact,
  type TrustedState,
  type TurnContext,
  type UntrustedInput,
} from './turn-context.js';

export {
  DEFAULT_CLAIM_WEIGHT,
  DEFAULT_CONFLICT_MARGIN,
  DEFAULT_TURN_METADATA_KEYS,
  MAX_ERROR_TEXT,
  MAX_TURN_RETRIES,
  TURN_METADATA,
  takeTurn,
  type ClaimCandidate,
  type NoulQuestion,
  type TurnAnswer,
  type TurnAttempt,
  type TurnClaimOptions,
  type TurnClaimRecord,
  type TurnDecideOptions,
  type TurnDecider,
  type TurnDecisionResponse,
  type TurnMetadataKeys,
  type TurnOptions,
  type TurnPick,
  type TurnQuestion,
  type TurnQuestionRecord,
  type TurnResult,
  type TurnVoice,
  type VoiceRequest,
} from './turn.js';

export { createSeededRandom, type SeededRandom } from './random.js';

export { stableStringify } from './serialize.js';
