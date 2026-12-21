/**
 * The append-only event log and the checks every event passes before it is
 * stored or read back.
 *
 * @module
 */

import { interactionOf, paramsOf } from './catalog.js';
import { InteractionError } from './errors.js';
import { canonicalParam, domainOf, inParamDomain } from './resolver.js';
import { deepFreeze, stableStringify } from './serialize.js';
import type {
  Catalog,
  Id,
  InteractionEvent,
  LogView,
  ParamValue,
  RejectionReason,
} from './types.js';
import { inMetadataDomain, isAgent, isId } from './vocabulary.js';
import { checkEffect } from './world.js';

/** Every reason a proposal can be rejected for. */
export const REJECTION_REASONS: readonly RejectionReason[] = [
  'malformed_proposal',
  'unknown_actor',
  'unknown_interaction',
  'stale_world',
  'role_not_allowed',
  'precondition_failed',
  'unknown_param',
  'missing_param',
  'param_out_of_domain',
  'constraint_failed',
  'history_failed',
  'invalid_effect',
];

const EVENT_KEYS = [
  'seq',
  'id',
  'at',
  'actor',
  'interaction',
  'params',
  'verdict',
  'effects',
  'meta',
];

/** Format version written by {@link EventLog.serialize}. */
export const LOG_FORMAT_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Check event metadata against the vocabulary's `metadata` declarations.
 * Returns what is wrong, or `null`.
 */
export function checkMetadata(catalog: Catalog, meta: unknown): string | null {
  if (!isRecord(meta)) {
    return 'metadata is not an object';
  }
  const declared = catalog.vocabulary.metadata;
  for (const [key, value] of Object.entries(meta)) {
    const spec = Object.hasOwn(declared, key) ? declared[key] : undefined;
    if (!spec) {
      return 'metadata key is not declared';
    }
    if (!inMetadataDomain(spec, value)) {
      return `metadata ${key} is outside its declared domain`;
    }
  }
  return null;
}

/**
 * Check one event against the catalog. This is the persistence boundary:
 * every string in the event must be an id the vocabulary or catalog
 * declares (or a digest or token in declared metadata), every number finite, and
 * there may be no field the event shape does not name. Returns the problems
 * found (empty when sound).
 */
export function checkEvent(catalog: Catalog, event: unknown): readonly string[] {
  if (!isRecord(event)) {
    return ['event is not an object'];
  }
  const problems: string[] = [];
  const { vocabulary } = catalog;
  for (const key of Object.keys(event)) {
    if (!EVENT_KEYS.includes(key)) {
      problems.push('event has an undeclared field');
    }
  }
  const { seq, id, at, actor, interaction, params, verdict, effects, meta } = event;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) {
    problems.push('seq is not a positive integer');
  }
  if (!isId(id)) {
    problems.push('id is not a valid id');
  }
  if (typeof at !== 'number' || !Number.isFinite(at)) {
    problems.push('at is not a finite number');
  }
  if (actor !== null && !isAgent(vocabulary, actor)) {
    problems.push('actor is not a declared agent');
  }
  const spec = interactionOf(catalog, interaction);
  if (interaction !== null && !spec) {
    problems.push('interaction is not in the catalog');
  }

  if (!isRecord(params)) {
    problems.push('params is not an object');
  } else if (Object.keys(params).length > 0) {
    if (!spec || typeof actor !== 'string') {
      problems.push('params without a known actor and interaction');
    } else {
      const declared = paramsOf(spec);
      for (const [name, value] of Object.entries(params)) {
        const param = declared.find(([known]) => known === name)?.[1];
        const domain = param
          ? domainOf(catalog, actor, { ...spec, target: undefined }, name, param, null)
          : undefined;
        if (!domain || !inParamDomain(domain, value) || canonicalParam(domain, value) !== value) {
          problems.push('parameter is not declared or outside its declared domain');
        }
      }
    }
  }

  let accepted = false;
  if (!isRecord(verdict)) {
    problems.push('verdict is not an object');
  } else if (verdict['status'] === 'accepted') {
    accepted = true;
    if (Object.keys(verdict).length !== 1) {
      problems.push('accepted verdict has extra fields');
    }
    if (!spec || typeof actor !== 'string') {
      problems.push('accepted event without a known actor and interaction');
    }
  } else if (verdict['status'] === 'rejected') {
    const { reason, detail } = verdict;
    for (const key of Object.keys(verdict)) {
      if (key !== 'status' && key !== 'reason' && key !== 'detail') {
        problems.push('rejected verdict has extra fields');
      }
    }
    if (!REJECTION_REASONS.includes(reason as RejectionReason)) {
      problems.push('rejection reason is not a known code');
    }
    if (detail !== undefined) {
      const known =
        spec !== undefined &&
        (paramsOf(spec).some(([name]) => name === detail) ||
          [
            ...(spec.preconditions ?? []),
            ...(spec.constraints ?? []),
            ...(spec.history ?? []),
          ].some((predicate) => predicate.code === detail));
      if (!known) {
        problems.push('rejection detail is not a declared parameter or predicate code');
      }
    }
  } else {
    problems.push('verdict status is neither accepted nor rejected');
  }

  if (!Array.isArray(effects)) {
    problems.push('effects is not an array');
  } else if (!accepted && effects.length > 0) {
    problems.push('rejected event carries effects');
  } else {
    for (const effect of effects) {
      const problem = checkEffect(vocabulary, effect);
      if (problem) {
        problems.push(`effect: ${problem}`);
      }
    }
  }

  if (meta !== undefined) {
    const problem = checkMetadata(catalog, meta);
    if (problem) {
      problems.push(problem);
    }
  }
  return problems;
}

const NONE: readonly InteractionEvent[] = Object.freeze([]);

/**
 * What history guards read: the events so far, indexed so that a lookup by
 * `seq` or by an accepted event's interaction and parameters does not scan
 * the log. Events must be added in sequence.
 */
export class HistoryIndex implements LogView {
  private readonly events: InteractionEvent[] = [];
  /** `seq` of the event before the first one added (a log checked from a checkpoint starts later than 1). */
  private base = 0;
  private readonly byInteraction = new Map<Id, InteractionEvent[]>();
  private readonly byParam = new Map<string, InteractionEvent[]>();

  get length(): number {
    return this.events.length;
  }

  add(event: InteractionEvent): void {
    if (this.events.length === 0) {
      this.base = event.seq - 1;
    }
    this.events.push(event);
    if (event.verdict.status !== 'accepted' || event.interaction === null) {
      return;
    }
    const list = this.byInteraction.get(event.interaction) ?? [];
    list.push(event);
    this.byInteraction.set(event.interaction, list);
    for (const [name, value] of Object.entries(event.params)) {
      const key = HistoryIndex.key(event.interaction, name, value);
      const keyed = this.byParam.get(key) ?? [];
      keyed.push(event);
      this.byParam.set(key, keyed);
    }
  }

  event(seq: number): InteractionEvent | undefined {
    return Number.isInteger(seq) && seq > this.base ? this.events[seq - this.base - 1] : undefined;
  }

  accepted(
    interaction: Id,
    where: Readonly<Record<Id, ParamValue>> = {}
  ): readonly InteractionEvent[] {
    const wanted = Object.entries(where);
    if (wanted.length === 0) {
      return [...(this.byInteraction.get(interaction) ?? NONE)];
    }
    // Start from the shortest list among the parameters asked for, so a
    // guard that names a common value first still does not scan it.
    let candidates: readonly InteractionEvent[] | undefined;
    for (const [name, value] of wanted) {
      const bucket = this.byParam.get(HistoryIndex.key(interaction, name, value));
      if (bucket === undefined) {
        return NONE;
      }
      if (candidates === undefined || bucket.length < candidates.length) {
        candidates = bucket;
      }
    }
    return (candidates ?? NONE).filter((event) =>
      wanted.every(
        ([name, value]) => Object.hasOwn(event.params, name) && event.params[name] === value
      )
    );
  }

  private static key(interaction: Id, name: Id, value: ParamValue): string {
    return `${interaction}\u0000${name}\u0000${typeof value}\u0000${String(value)}`;
  }
}

/**
 * An append-only list of events. There is no way to remove or rewrite an
 * entry; `append` refuses anything that fails {@link checkEvent}, is out of
 * sequence, goes back in time or reuses an id.
 */
export class EventLog {
  private readonly entries: InteractionEvent[] = [];
  private readonly ids = new Set<string>();
  private readonly index = new HistoryIndex();

  constructor(private readonly catalog: Catalog) {}

  get length(): number {
    return this.entries.length;
  }

  /** The last event, or `undefined` for an empty log. */
  last(): InteractionEvent | undefined {
    return this.entries[this.entries.length - 1];
  }

  /** The events so far, for history guards. It grows as events are appended. */
  history(): LogView {
    return this.index;
  }

  /** A snapshot: later appends do not show up in a list already returned. */
  all(): readonly InteractionEvent[] {
    return [...this.entries];
  }

  /** Store a frozen copy of `event` and return it. */
  append(event: InteractionEvent): InteractionEvent {
    const problems = checkEvent(this.catalog, event);
    if (problems.length > 0) {
      throw new InteractionError('invalid_event', problems.join('; '));
    }
    const last = this.last();
    if (event.seq !== (last?.seq ?? 0) + 1) {
      throw new InteractionError('invalid_event', 'event is out of sequence');
    }
    if (last && event.at < last.at) {
      throw new InteractionError('invalid_event', 'event goes back in time');
    }
    if (this.ids.has(event.id)) {
      throw new InteractionError('invalid_event', 'event id is already used');
    }
    const stored = deepFreeze(JSON.parse(stableStringify(event)) as InteractionEvent);
    this.entries.push(stored);
    this.ids.add(stored.id);
    this.index.add(stored);
    return stored;
  }

  /** Stable bytes: the same events always serialize to the same string. */
  serialize(): string {
    return serializeEvents(this.entries);
  }
}

/** Serialize events the way {@link EventLog.serialize} does. */
export function serializeEvents(events: readonly InteractionEvent[]): string {
  return stableStringify({ v: LOG_FORMAT_VERSION, events });
}

/**
 * Read a serialized log back. Every event is checked as if it were being
 * appended; a log that was edited by hand or corrupted throws
 * `InteractionError` (`invalid_event`) instead of being partly loaded.
 */
export function parseEvents(catalog: Catalog, serialized: string): readonly InteractionEvent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new InteractionError('invalid_event', 'log is not valid JSON');
  }
  if (!isRecord(parsed) || parsed['v'] !== LOG_FORMAT_VERSION || !Array.isArray(parsed['events'])) {
    throw new InteractionError('invalid_event', 'log has an unknown format');
  }
  const log = new EventLog(catalog);
  for (const event of parsed['events'] as unknown[]) {
    log.append(event as InteractionEvent);
  }
  return log.all();
}
