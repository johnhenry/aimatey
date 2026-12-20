/**
 * @johnhenry/aimatey-interactions
 *
 * A deterministic interaction engine. Agents may only choose from a declared
 * catalog of interactions; the engine validates each proposal against the
 * world and commits the outcome to an append-only event log. No model is
 * called anywhere in this package.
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
  ClaimSpec,
  Effect,
  EntityKind,
  EventMetadata,
  FactInput,
  Id,
  InteractionContext,
  InteractionEvent,
  InteractionSpec,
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

export { createSeededRandom, type SeededRandom } from './random.js';

export { stableStringify } from './serialize.js';
