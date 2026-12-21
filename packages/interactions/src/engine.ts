/**
 * The engine: propose, validate, commit. It owns the world and the log;
 * nothing else writes to either.
 *
 * @module
 */

import { InteractionError } from './errors.js';
import { EventLog, HistoryIndex, checkEvent, checkMetadata } from './log.js';
import { resolveAvailable, resolveParamDomains } from './resolver.js';
import { deepFreeze, stableStringify } from './serialize.js';
import type {
  Catalog,
  EventMetadata,
  Id,
  InteractionEvent,
  Menu,
  ParamDomain,
  Validation,
  Verdict,
  Vocabulary,
  World,
} from './types.js';
import { isAgent, isId } from './vocabulary.js';
import { validateProposal } from './validator.js';
import { applyEffects, checkWorld } from './world.js';

/**
 * A virtual clock: `start + step`, `start + 2 * step`, ... one tick per
 * call. The engine's default; real time never enters the engine unless a
 * caller injects it.
 */
export function createStepClock(start = 0, step = 1): () => number {
  let now = start;
  return () => {
    now += step;
    return now;
  };
}

/**
 * Fold one event into a world. Accepted events apply their recorded
 * effects; every event advances `seq` and `time`. Throws `InteractionError`
 * (`replay_mismatch`) if the event does not follow this world.
 */
export function applyEvent(vocabulary: Vocabulary, world: World, event: InteractionEvent): World {
  if (event.seq !== world.seq + 1) {
    throw new InteractionError(
      'replay_mismatch',
      `event ${event.seq} does not follow ${world.seq}`
    );
  }
  if (event.at < world.time) {
    throw new InteractionError('replay_mismatch', `event ${event.seq} goes back in time`);
  }
  const next =
    event.verdict.status === 'accepted'
      ? applyEffects(vocabulary, world, event.effects, event.at)
      : world;
  if (typeof next === 'string') {
    throw new InteractionError('replay_mismatch', `event ${event.seq}: ${next}`);
  }
  return deepFreeze({ seq: event.seq, time: event.at, facts: next.facts, beliefs: next.beliefs });
}

function checkEventOrThrow(catalog: Catalog, event: InteractionEvent): void {
  const problems = checkEvent(catalog, event);
  if (problems.length > 0) {
    const seq = (event as { seq?: unknown } | null)?.seq;
    throw new InteractionError('invalid_event', `event ${String(seq)}: ${problems.join('; ')}`);
  }
}

/**
 * Rebuild the world from an initial world and a log. Given the same
 * arguments it returns a world whose `serializeWorld` output is the same
 * bytes, every time. Only the recorded effects are applied, so no
 * interaction code runs.
 */
export function replay(
  catalog: Catalog,
  initial: World,
  events: readonly InteractionEvent[]
): World {
  let world = initial;
  for (const event of events) {
    checkEventOrThrow(catalog, event);
    world = applyEvent(catalog.vocabulary, world, event);
  }
  return world;
}

/**
 * Replay a log while re-running the validator on every accepted event, to
 * show that the recorded effects are the ones the catalog produces. Use it
 * to detect a log that was tampered with or written by a different catalog.
 * Returns the sequence numbers that do not match (empty when the log is
 * faithful) and the replayed world.
 */
export function verifyLog(
  catalog: Catalog,
  initial: World,
  events: readonly InteractionEvent[]
): { readonly world: World; readonly mismatches: readonly number[] } {
  let world = initial;
  const mismatches: number[] = [];
  const history = new HistoryIndex();
  for (const event of events) {
    checkEventOrThrow(catalog, event);
    if (event.verdict.status === 'accepted') {
      const again = validateProposal(
        catalog,
        world,
        {
          actorId: event.actor,
          interactionId: event.interaction,
          params: event.params,
        },
        history
      );
      if (
        again.verdict.status !== 'accepted' ||
        stableStringify(again.effects) !== stableStringify(event.effects)
      ) {
        mismatches.push(event.seq);
      }
    }
    world = applyEvent(catalog.vocabulary, world, event);
    history.add(event);
  }
  return { world, mismatches };
}

export interface EngineOptions {
  readonly catalog: Catalog;
  /** The world before any event. */
  readonly initial: World;
  /** Events already committed, to resume from. */
  readonly events?: readonly InteractionEvent[];
  /** Virtual time source. Default: a step clock starting at the world's time. */
  readonly clock?: () => number;
  /** Event id source, given the event's sequence number. Default `evt_<seq>`. */
  readonly ids?: (seq: number) => Id;
}

export interface ProposeResult {
  readonly verdict: Verdict;
  /** The event that was appended (rejections are logged too). */
  readonly event: InteractionEvent;
  /** The world after the event. */
  readonly world: World;
}

export interface Engine {
  readonly catalog: Catalog;
  /** The world before any event, as given. */
  readonly initial: World;
  /** The current world. Frozen; a new object after every event. */
  world(): World;
  /** A snapshot of the log. */
  events(): readonly InteractionEvent[];
  /** What `actorId` may do now. */
  available(actorId: Id): Menu;
  /** Parameter domains for one interaction, given the values chosen so far. */
  paramDomains(
    actorId: Id,
    interactionId: Id,
    chosen?: Readonly<Record<string, unknown>>
  ): readonly ParamDomain[] | null;
  /** Check a proposal without logging or applying it. */
  validate(proposal: unknown): Validation;
  /**
   * Validate a proposal and append the outcome to the log; apply its
   * effects if it was accepted. `meta` must match the vocabulary's
   * `metadata` declarations, or this throws without logging anything.
   */
  propose(proposal: unknown, meta?: EventMetadata): ProposeResult;
  /** The log as stable bytes. */
  serialize(): string;
}

/**
 * Create an engine. Throws `InteractionError` if the initial world or the
 * events to resume from do not fit the catalog.
 */
export function createEngine(options: EngineOptions): Engine {
  const { catalog, initial } = options;
  const { vocabulary } = catalog;
  const problems = checkWorld(vocabulary, initial);
  if (problems.length > 0) {
    throw new InteractionError('invalid_world', problems.join('; '));
  }
  const start: World = deepFreeze(JSON.parse(stableStringify(initial)) as World);

  const log = new EventLog(catalog);
  let world = start;
  for (const event of options.events ?? []) {
    world = applyEvent(vocabulary, world, log.append(event));
  }

  const clock = options.clock ?? createStepClock(world.time);
  const ids = options.ids ?? ((seq: number) => `evt_${seq}`);
  const usedIds = new Set(log.all().map((event) => event.id));

  return {
    catalog,
    initial: start,
    world: () => world,
    events: () => log.all(),
    available: (actorId) => resolveAvailable(catalog, world, actorId),
    paramDomains: (actorId, interactionId, chosen) =>
      resolveParamDomains(catalog, world, actorId, interactionId, chosen),
    validate: (proposal) => validateProposal(catalog, world, proposal, log.history()),
    propose(proposal, meta) {
      if (meta !== undefined) {
        const problem = checkMetadata(catalog, meta);
        if (problem) {
          throw new InteractionError('invalid_metadata', problem);
        }
      }
      const seq = world.seq + 1;
      const at = clock();
      if (typeof at !== 'number' || !Number.isFinite(at) || at < world.time) {
        throw new InteractionError(
          'invalid_clock',
          'clock must return a finite, non-decreasing time'
        );
      }
      const id = ids(seq);
      if (!isId(id) || usedIds.has(id)) {
        throw new InteractionError('invalid_id', 'id source must return a fresh, valid id');
      }

      const validation = validateProposal(catalog, world, proposal, log.history());
      const raw = (proposal ?? {}) as { actorId?: unknown; interactionId?: unknown };
      // Only declared ids are written down; anything else the proposer
      // sent is recorded as "unknown" (null), not copied.
      const actor = isAgent(vocabulary, raw.actorId) ? raw.actorId : null;
      const interaction =
        actor !== null &&
        typeof raw.interactionId === 'string' &&
        Object.hasOwn(catalog.interactions, raw.interactionId)
          ? raw.interactionId
          : null;

      const event = log.append({
        seq,
        id,
        at,
        actor,
        interaction,
        params: interaction === null ? {} : validation.params,
        verdict: validation.verdict,
        effects: validation.effects,
        ...(meta === undefined || Object.keys(meta).length === 0 ? {} : { meta }),
      });
      usedIds.add(id);
      world = applyEvent(vocabulary, world, event);
      return { verdict: event.verdict, event, world };
    },
    serialize: () => log.serialize(),
  };
}
