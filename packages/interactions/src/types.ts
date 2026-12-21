/**
 * Types for the interaction engine.
 *
 * Two kinds of data live here and they must not be confused:
 *
 * - **Definitions** ({@link VocabularySpec}, {@link InteractionSpec}): written
 *   by the developer, held in code, may contain prose (`description`, labels)
 *   and functions. They are never persisted.
 * - **Persisted data** ({@link World}, {@link InteractionEvent},
 *   {@link Belief}, {@link Effect}): what the event log and the belief store
 *   hold. Their shapes admit only numbers, booleans and {@link Id}s drawn
 *   from the declared vocabulary. There is deliberately no `unknown`, no
 *   nested free-form object and no text field anywhere in them; the runtime
 *   re-checks every string against the vocabulary at the persistence
 *   boundary (see `checkEvent` / `checkWorld`).
 *
 * @module
 */

// ============================================================================
// Scalars
// ============================================================================

/**
 * An identifier declared in a {@link Vocabulary} (or built from declared
 * ones, such as a fact key or a `told_by:<agentId>` source). Lower-case
 * letters, digits and underscores, starting with a letter, 48 characters
 * at most.
 */
export type Id = string;

/** The only values a fact, a parameter or a metadata entry can hold. */
export type Scalar = number | boolean | Id;

/** Kinds of entity. `agent` always exists; the rest are declared. */
export type EntityKind = Id;

// ============================================================================
// Vocabulary (definition; not persisted)
// ============================================================================

/** The set of values an attribute, parameter or metadata entry may take. */
export type ValueDomain =
  | {
      readonly kind: 'number';
      readonly min: number;
      readonly max: number;
      /** Reject non-integers. Default `false`. */
      readonly integer?: boolean;
    }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'enum'; readonly values: readonly Id[] }
  /** Any declared entity of the given kind. */
  | { readonly kind: 'entity'; readonly entityKind: EntityKind };

/**
 * A fact attribute: `attr(subject)` or, with `object`, `attr(subject, object)`.
 * A fact that was never set reads as `default`.
 */
export interface AttributeSpec {
  readonly subject: EntityKind;
  readonly object?: EntityKind;
  readonly value: ValueDomain;
  readonly default: Scalar;
}

/** A claim agents can hold beliefs about. */
export interface ClaimSpec {
  /** Kind of entity the claim is about. */
  readonly subject: EntityKind;
  /** Developer-facing text; never persisted. */
  readonly description?: string;
}

/**
 * Metadata callers may attach to an event. `digest` is a lower-case hex
 * string of 8 to 128 characters (a context hash, say).
 *
 * `token` holds an identifier the vocabulary cannot list ahead of time,
 * which in practice means the model id a provider reports
 * (`gpt-6-luna`, `qwen/qwen3.8-27b`, `@cf/meta/llama-4`). It is one run of
 * `A-Z a-z 0-9 . _ : / @ -` starting with a letter, a digit or `@`, at most
 * `maxLength` characters (default {@link DEFAULT_TOKEN_LENGTH}, never more
 * than {@link MAX_TOKEN_LENGTH}). With `values` it is a closed list of such
 * identifiers instead, which is the stricter choice when the set of models
 * is known.
 */
export type MetadataSpec =
  | { readonly kind: 'enum'; readonly values: readonly Id[] }
  | { readonly kind: 'number' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'digest' }
  | {
      readonly kind: 'token';
      /** Longest token accepted. Default 96, at most 128. */
      readonly maxLength?: number;
      /** When given, only these tokens are accepted. */
      readonly values?: readonly string[];
    };

/** Default `maxLength` of a `token` metadata entry. */
export const DEFAULT_TOKEN_LENGTH = 96;

/** The longest a `token` metadata entry may be declared. */
export const MAX_TOKEN_LENGTH = 128;

export interface AgentSpec {
  readonly role: Id;
}

/** What {@link defineVocabulary} takes. */
export interface VocabularySpec {
  readonly roles: readonly Id[];
  readonly agents: Readonly<Record<Id, AgentSpec>>;
  /** Non-agent entities by kind, e.g. `{ item: ['bread'], place: ['square'] }`. */
  readonly entities?: Readonly<Record<EntityKind, readonly Id[]>>;
  readonly attributes?: Readonly<Record<Id, AttributeSpec>>;
  readonly claims?: Readonly<Record<Id, ClaimSpec>>;
  /**
   * Belief sources besides `told_by:<agentId>`, which always exists.
   * Default `['witnessed', 'player_statement']`.
   */
  readonly sources?: readonly Id[];
  readonly metadata?: Readonly<Record<Id, MetadataSpec>>;
  /** Display labels for ids, used when building menus. Never persisted. */
  readonly labels?: Readonly<Record<Id, string>>;
}

/** A validated, frozen vocabulary. Build one with {@link defineVocabulary}. */
export interface Vocabulary {
  readonly roles: readonly Id[];
  readonly agents: Readonly<Record<Id, AgentSpec>>;
  /** Every entity kind, `agent` included, with its ids in declaration order. */
  readonly entities: Readonly<Record<EntityKind, readonly Id[]>>;
  readonly attributes: Readonly<Record<Id, AttributeSpec>>;
  readonly claims: Readonly<Record<Id, ClaimSpec>>;
  readonly sources: readonly Id[];
  readonly metadata: Readonly<Record<Id, MetadataSpec>>;
  readonly labels: Readonly<Record<Id, string>>;
}

// ============================================================================
// World and beliefs (persisted)
// ============================================================================

/**
 * Where a belief came from: a declared source (`witnessed`,
 * `player_statement`, ...) or `told_by:<agentId>`.
 */
export type BeliefSource = Id;

/**
 * One thing one agent believes. Beliefs are kept per source, so the same
 * agent can hold "the elder told me X" and "I saw not-X" at once.
 */
export interface Belief {
  readonly claim: Id;
  readonly subject: Id;
  /** `true`: the agent believes the claim holds; `false`: that it does not. */
  readonly holds: boolean;
  readonly source: BeliefSource;
  /** 0..1 */
  readonly confidence: number;
  /** Virtual time the belief was last written. */
  readonly at: number;
}

/**
 * The whole simulation state. `facts` is authoritative; `beliefs` is what
 * agents think, and nothing in the engine ever copies one into the other
 * except through an interaction's declared effects.
 */
export interface World {
  /** Sequence number of the last event applied (0 before any). */
  readonly seq: number;
  /** Virtual time of the last event applied. */
  readonly time: number;
  /** Fact key (`attr/subject` or `attr/subject/object`) to value. */
  readonly facts: Readonly<Record<string, Scalar>>;
  /** Agent id, then belief key (`claim/subject/source`), to belief. */
  readonly beliefs: Readonly<Record<Id, Readonly<Record<string, Belief>>>>;
}

/** A fact given to {@link createWorld}. */
export interface FactInput {
  readonly attr: Id;
  readonly subject: Id;
  readonly object?: Id;
  readonly value: Scalar;
}

/** A belief given to {@link createWorld}. */
export interface BeliefInput {
  readonly agent: Id;
  readonly claim: Id;
  readonly subject: Id;
  /** Default `true`. */
  readonly holds?: boolean;
  readonly source: BeliefSource;
  readonly confidence: number;
}

// ============================================================================
// Effects (persisted inside events)
// ============================================================================

/** The primitive state changes an interaction can produce. */
export type Effect =
  | {
      readonly op: 'set';
      readonly attr: Id;
      readonly subject: Id;
      readonly object?: Id;
      readonly value: Scalar;
    }
  | {
      readonly op: 'add';
      readonly attr: Id;
      readonly subject: Id;
      readonly object?: Id;
      readonly delta: number;
    }
  | {
      readonly op: 'believe';
      readonly agent: Id;
      readonly claim: Id;
      readonly subject: Id;
      readonly holds: boolean;
      readonly source: BeliefSource;
      readonly confidence: number;
    }
  | {
      readonly op: 'forget';
      readonly agent: Id;
      readonly claim: Id;
      readonly subject: Id;
      /** Omit to drop the belief from every source. */
      readonly source?: BeliefSource;
    };

// ============================================================================
// Interactions (definition; not persisted)
// ============================================================================

/** A parameter value: an enumerated id or a number. Never free text. */
export type ParamValue = Id | number;

export type Params = Readonly<Record<Id, ParamValue>>;

/** Read access to the world for predicates, narrowing functions and effects. */
export interface InteractionContext {
  readonly world: World;
  readonly vocabulary: Vocabulary;
  readonly actor: Id;
  /** The actor's declared role. */
  readonly role: Id;
  /**
   * Parameters chosen so far. Complete in `constraints` and `effects`;
   * possibly partial in `narrow`; empty in `preconditions`.
   */
  readonly params: Params;
  /** Authoritative fact (its default when unset). */
  fact(attr: Id, subject: Id, object?: Id): Scalar;
  /** Numeric fact; throws if the attribute is not numeric. */
  num(attr: Id, subject: Id, object?: Id): number;
  /** Boolean fact; throws if the attribute is not boolean. */
  flag(attr: Id, subject: Id, object?: Id): boolean;
  /** The actor's own view of a claim. Other agents' beliefs are not visible. */
  belief(claim: Id, subject: Id): BeliefAssessment;
  /** A parameter as an id; throws if it is absent or numeric. */
  id(param: Id): Id;
  /** A parameter as a number; throws if it is absent or an id. */
  number(param: Id): number;
}

/** A named pure predicate. `code` is the rejection detail when it fails. */
export interface Predicate {
  readonly code: Id;
  readonly test: (ctx: InteractionContext) => boolean;
}

/**
 * A read-only view of the events committed so far, handed to history
 * guards. It holds the log as it stood before the proposal being judged;
 * the proposal itself is not in it. Events are frozen.
 */
export interface LogView {
  /**
   * How many events there are. The next event's `seq` is `length + 1`,
   * except when `verifyLog` is given a log that starts after a checkpoint:
   * then `event(seq)` still takes the real `seq`, and an event before the
   * checkpoint is `undefined`.
   */
  readonly length: number;
  /** The event with this `seq`, or `undefined` if there is none. */
  event(seq: number): InteractionEvent | undefined;
  /**
   * The accepted events of `interaction`, oldest first, whose parameters
   * equal every entry of `where` (all of them when `where` is omitted).
   * Rejected events are never listed.
   */
  accepted(interaction: Id, where?: Readonly<Record<Id, ParamValue>>): readonly InteractionEvent[];
}

/**
 * A named pure predicate that may also read the log. `code` is the
 * rejection detail when it fails. Use it for what the world's facts cannot
 * tell, such as "this has not been done before" (see `InteractionSpec.history`).
 * It answers synchronously: a promise is not an answer, it counts as failing
 * and is reported to `onError`.
 */
export interface HistoryPredicate {
  readonly code: Id;
  readonly test: (ctx: InteractionContext, log: LogView) => boolean;
}

/**
 * A bounded parameter. `narrow` may only shrink the declared domain: values
 * it returns that are outside the declaration are discarded.
 */
export type ParamSpec =
  | {
      readonly kind: 'enum';
      readonly values: readonly Id[];
      readonly description?: string;
      readonly narrow?: (ctx: InteractionContext) => readonly Id[];
    }
  | {
      readonly kind: 'entity';
      readonly entityKind: EntityKind;
      readonly description?: string;
      readonly narrow?: (ctx: InteractionContext) => readonly Id[];
    }
  | {
      readonly kind: 'range';
      readonly min: number;
      readonly max: number;
      /** Grid spacing from `min`. Default 1. */
      readonly step?: number;
      readonly description?: string;
      readonly narrow?: (ctx: InteractionContext) => { readonly min: number; readonly max: number };
    };

export interface InteractionSpec {
  readonly id: Id;
  /** Shown to whoever picks from the menu. Never persisted. */
  readonly description: string;
  /** Roles allowed to perform it. Omit for any role. */
  readonly actor?: { readonly roles?: readonly Id[] };
  /**
   * Declares an implicit first parameter named `target`: another agent,
   * optionally restricted by role.
   */
  readonly target?: {
    readonly roles?: readonly Id[];
    /** Default `false`. */
    readonly allowSelf?: boolean;
    readonly description?: string;
    readonly narrow?: (ctx: InteractionContext) => readonly Id[];
  };
  /**
   * Further parameters, resolved in declaration order: a `narrow` function
   * sees the values chosen for the parameters before it.
   */
  readonly params?: Readonly<Record<Id, ParamSpec>>;
  /**
   * Keep the interaction off every menu. The resolver never lists it, so
   * nothing that picks from a menu can pick it; code that names it can
   * still propose it, and the validator checks it like any other. Meant
   * for interactions the host drives itself, such as recording what an
   * agent was told (see `defineHearInteraction`). Default `false`.
   */
  readonly offMenu?: boolean;
  /** Gate availability. Evaluated with no parameters. */
  readonly preconditions?: readonly Predicate[];
  /** Gate a concrete proposal. Evaluated with every parameter set. */
  readonly constraints?: readonly Predicate[];
  /**
   * Guards that read the log, checked after `constraints` with every
   * parameter set (`history_failed`, `detail` is the guard's code). They are
   * not part of the menu: the resolver cannot know the parameters yet.
   * Without a log to read (`validateProposal` called with no log view) a
   * guarded interaction is rejected, never accepted blind. A guard is pure
   * and sees only events before the proposal, so `verifyLog` judges every
   * event against the same history the engine had. Default: none.
   */
  readonly history?: readonly HistoryPredicate[];
  /** Pure: the state changes this interaction makes. */
  readonly effects: (ctx: InteractionContext) => readonly Effect[];
}

/**
 * A catalog function that threw. The engine still fails closed (the
 * interaction is unavailable, the domain is empty or the proposal is
 * rejected); this is how the developer finds out why.
 */
export interface CatalogErrorReport {
  readonly interaction: Id;
  readonly actor: Id;
  /** Which kind of function threw. */
  readonly phase: 'precondition' | 'constraint' | 'history' | 'narrow' | 'effects';
  /** The predicate's code, for `precondition`, `constraint` and `history`. */
  readonly code?: Id;
  /** The parameter's name, for `narrow`. */
  readonly param?: Id;
  /** Whatever was thrown. */
  readonly error: unknown;
}

/** What {@link defineCatalog} takes besides the interactions. */
export interface CatalogOptions {
  /**
   * Called when a precondition, constraint, `narrow` or `effects` function
   * throws. It is called every time the function runs and throws, so the
   * same fault can be reported more than once (once when the menu is
   * resolved and again when a proposal is validated, say). Anything the
   * hook itself throws is ignored.
   */
  readonly onError?: (report: CatalogErrorReport) => void;
}

/** A validated set of interactions over one vocabulary. */
export interface Catalog {
  readonly vocabulary: Vocabulary;
  readonly interactions: Readonly<Record<Id, InteractionSpec>>;
  /** Interaction ids in declaration order. */
  readonly order: readonly Id[];
  /** The error hook given to {@link defineCatalog}, if any. */
  readonly onError?: (report: CatalogErrorReport) => void;
}

// ============================================================================
// Resolver output
// ============================================================================

export interface Option {
  readonly id: Id;
  readonly label: string;
}

/**
 * The legal values of one parameter right now.
 *
 * - `enum`: maps to a `choice` question (`options` are its option ids and
 *   labels).
 * - `range`: maps to a `score` question (`min..max` on a `step` grid; see
 *   `toScoreQuestion` for the level list). Empty when `min > max`.
 *
 * `final` is `true` when the domain is exact for the choices made so far.
 * It is `false` for a parameter that sits after one not chosen yet: its
 * `narrow` function has not run, and the declared domain is shown instead.
 */
export type ParamDomain =
  | {
      readonly name: Id;
      readonly kind: 'enum';
      readonly label: string;
      readonly options: readonly Option[];
      readonly final: boolean;
    }
  | {
      readonly name: Id;
      readonly kind: 'range';
      readonly label: string;
      readonly min: number;
      readonly max: number;
      readonly step: number;
      readonly final: boolean;
    };

export interface AvailableInteraction {
  readonly id: Id;
  readonly label: string;
  /**
   * Parameters in the order they must be chosen. A later parameter's
   * domain can depend on an earlier choice: ask `paramDomains` again with
   * the values chosen so far.
   */
  readonly params: readonly ParamDomain[];
}

/** Everything `actorId` may do in the world as of `seq`. */
export interface Menu {
  readonly actorId: Id;
  /** `world.seq` the menu was computed at; pass it back as `expectSeq`. */
  readonly seq: number;
  readonly interactions: readonly AvailableInteraction[];
}

// ============================================================================
// Proposals and verdicts
// ============================================================================

/** What an agent (or anything else) submits. Treated as untrusted input. */
export interface Proposal {
  readonly actorId: Id;
  readonly interactionId: Id;
  readonly params?: Readonly<Record<string, unknown>>;
  /**
   * The `world.seq` the proposer decided against. When given and the
   * world has moved on, the proposal is rejected as `stale_world`.
   */
  readonly expectSeq?: number;
}

export type RejectionReason =
  | 'malformed_proposal'
  | 'unknown_actor'
  | 'unknown_interaction'
  | 'stale_world'
  | 'role_not_allowed'
  | 'precondition_failed'
  | 'unknown_param'
  | 'missing_param'
  | 'param_out_of_domain'
  | 'constraint_failed'
  | 'history_failed'
  | 'invalid_effect';

export type Verdict =
  | { readonly status: 'accepted' }
  | {
      readonly status: 'rejected';
      readonly reason: RejectionReason;
      /** The predicate code or parameter name involved, when there is one. */
      readonly detail?: Id;
    };

/** A verdict plus what the validator worked out on the way. */
export interface Validation {
  readonly verdict: Verdict;
  /** Normalized parameters (in declaration order) when accepted. */
  readonly params: Params;
  /** Effects to apply when accepted; empty otherwise. */
  readonly effects: readonly Effect[];
}

// ============================================================================
// Events (persisted)
// ============================================================================

/** An id, a digest or a token (see {@link MetadataSpec}), a number or a boolean. */
export type MetadataValue = number | boolean | string;

export type EventMetadata = Readonly<Record<Id, MetadataValue>>;

/**
 * One entry of the append-only log. Rejected proposals are logged too, with
 * no effects; whatever in them was not a declared id or an in-domain value
 * is dropped (`actor`/`interaction` become `null`, bad parameters are
 * omitted) so that nothing an agent made up reaches the log.
 */
export interface InteractionEvent {
  readonly seq: number;
  readonly id: Id;
  /** Virtual time from the injected clock. */
  readonly at: number;
  readonly actor: Id | null;
  readonly interaction: Id | null;
  readonly params: Params;
  readonly verdict: Verdict;
  readonly effects: readonly Effect[];
  readonly meta?: EventMetadata;
}

// ============================================================================
// Beliefs (derived)
// ============================================================================

/** How one agent's beliefs about one claim add up. */
export interface BeliefAssessment {
  /** Highest confidence among beliefs that the claim holds (0 if none). */
  readonly support: number;
  /** Highest confidence among beliefs that it does not (0 if none). */
  readonly oppose: number;
  /** `support - oppose`, in -1..1. */
  readonly net: number;
  /** Both sides are present. */
  readonly conflicted: boolean;
  /** The beliefs considered, in stable (key) order. */
  readonly beliefs: readonly Belief[];
}
