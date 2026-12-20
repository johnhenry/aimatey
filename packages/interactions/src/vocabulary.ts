/**
 * The vocabulary: every id that may appear in persisted data.
 *
 * @module
 */

import { InteractionError } from './errors.js';
import { deepFreeze } from './serialize.js';
import { DEFAULT_TOKEN_LENGTH, MAX_TOKEN_LENGTH } from './types.js';
import type {
  AttributeSpec,
  BeliefSource,
  EntityKind,
  Id,
  MetadataSpec,
  MetadataValue,
  ValueDomain,
  Vocabulary,
  VocabularySpec,
} from './types.js';

const ID_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;
const DIGEST_PATTERN = /^[0-9a-f]{8,128}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9@][A-Za-z0-9._:/@-]*$/;
const TOLD_BY = 'told_by:';

/**
 * Whether `value` is shaped like a metadata token: one run of
 * `A-Z a-z 0-9 . _ : / @ -`, starting with a letter, a digit or `@`, at
 * most `maxLength` characters. No whitespace, quotes, brackets or control
 * characters can appear in one.
 */
export function isToken(value: unknown, maxLength = DEFAULT_TOKEN_LENGTH): value is string {
  return (
    typeof value === 'string' &&
    value.length <= Math.min(maxLength, MAX_TOKEN_LENGTH) &&
    TOKEN_PATTERN.test(value)
  );
}

/** The built-in entity kind every agent belongs to. */
export const AGENT_KIND = 'agent';

/** Sources available when a vocabulary declares none. */
export const DEFAULT_SOURCES: readonly Id[] = ['witnessed', 'player_statement'];

/** Whether `value` is shaped like an id. Says nothing about being declared. */
export function isId(value: unknown): value is Id {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

const kindIndex = new WeakMap<Vocabulary, ReadonlyMap<Id, EntityKind>>();

function indexOf(vocabulary: Vocabulary): ReadonlyMap<Id, EntityKind> {
  let index = kindIndex.get(vocabulary);
  if (!index) {
    const built = new Map<Id, EntityKind>();
    for (const [kind, ids] of Object.entries(vocabulary.entities)) {
      for (const id of ids) {
        built.set(id, kind);
      }
    }
    index = built;
    kindIndex.set(vocabulary, index);
  }
  return index;
}

/** The kind of a declared entity, or `undefined` if `id` is not one. */
export function kindOf(vocabulary: Vocabulary, id: unknown): EntityKind | undefined {
  return typeof id === 'string' ? indexOf(vocabulary).get(id) : undefined;
}

export function isAgent(vocabulary: Vocabulary, id: unknown): id is Id {
  return kindOf(vocabulary, id) === AGENT_KIND;
}

/** A declared source, or `told_by:` followed by a declared agent id. */
export function isSource(vocabulary: Vocabulary, value: unknown): value is BeliefSource {
  if (typeof value !== 'string') {
    return false;
  }
  if (value.startsWith(TOLD_BY)) {
    return isAgent(vocabulary, value.slice(TOLD_BY.length));
  }
  return vocabulary.sources.includes(value);
}

/** The `told_by:<agentId>` source for an agent. */
export function toldBy(agentId: Id): BeliefSource {
  return `${TOLD_BY}${agentId}`;
}

/** Whether `value` belongs to `domain`. */
export function inDomain(vocabulary: Vocabulary, domain: ValueDomain, value: unknown): boolean {
  switch (domain.kind) {
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= domain.min &&
        value <= domain.max &&
        (!domain.integer || Number.isInteger(value))
      );
    case 'boolean':
      return typeof value === 'boolean';
    case 'enum':
      return typeof value === 'string' && domain.values.includes(value);
    case 'entity':
      return kindOf(vocabulary, value) === domain.entityKind;
  }
}

/** Whether `value` is acceptable for a declared metadata key. */
export function inMetadataDomain(spec: MetadataSpec, value: unknown): value is MetadataValue {
  switch (spec.kind) {
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'digest':
      return typeof value === 'string' && DIGEST_PATTERN.test(value);
    case 'token':
      return (
        isToken(value, spec.maxLength) && (spec.values === undefined || spec.values.includes(value))
      );
  }
}

/** The key a fact is stored under. */
export function factKey(attr: Id, subject: Id, object?: Id): string {
  return object === undefined ? `${attr}/${subject}` : `${attr}/${subject}/${object}`;
}

/** The key a belief is stored under, within its agent. */
export function beliefKey(claim: Id, subject: Id, source: BeliefSource): string {
  return `${claim}/${subject}/${source}`;
}

/**
 * Check that `attr(subject[, object])` is a well-formed reference. Returns
 * the attribute's spec, or a short description of what is wrong.
 */
export function resolveAttribute(
  vocabulary: Vocabulary,
  attr: unknown,
  subject: unknown,
  object: unknown
): AttributeSpec | string {
  const spec = typeof attr === 'string' ? vocabulary.attributes[attr] : undefined;
  if (!spec || !Object.hasOwn(vocabulary.attributes, attr as string)) {
    return 'undeclared attribute';
  }
  if (kindOf(vocabulary, subject) !== spec.subject) {
    return 'subject is not a declared entity of the right kind';
  }
  if (spec.object === undefined) {
    if (object !== undefined) {
      return 'attribute takes no object';
    }
  } else if (kindOf(vocabulary, object) !== spec.object) {
    return 'object is not a declared entity of the right kind';
  }
  return spec;
}

function fail(message: string): never {
  throw new InteractionError('invalid_vocabulary', message);
}

function requireIds(what: string, ids: readonly unknown[]): void {
  const seen = new Set<unknown>();
  for (const id of ids) {
    if (!isId(id)) {
      fail(`${what}: ${JSON.stringify(id)} is not a valid id`);
    }
    if (seen.has(id)) {
      fail(`${what}: ${id} is declared twice`);
    }
    seen.add(id);
  }
}

function checkDomainSpec(what: string, entities: Record<string, readonly Id[]>, d: ValueDomain) {
  if (d.kind === 'number') {
    if (!Number.isFinite(d.min) || !Number.isFinite(d.max) || d.min > d.max) {
      fail(`${what}: number domain needs finite min <= max`);
    }
  } else if (d.kind === 'enum') {
    requireIds(`${what} values`, d.values);
    if (d.values.length === 0) {
      fail(`${what}: enum domain is empty`);
    }
  } else if (d.kind === 'entity') {
    if (!Object.hasOwn(entities, d.entityKind)) {
      fail(`${what}: unknown entity kind ${d.entityKind}`);
    }
  }
}

/**
 * Validate and freeze a vocabulary. Throws `InteractionError`
 * (`invalid_vocabulary`) on anything inconsistent.
 */
export function defineVocabulary(spec: VocabularySpec): Vocabulary {
  requireIds('roles', spec.roles);
  if (spec.roles.length === 0) {
    fail('at least one role is required');
  }

  const agentIds = Object.keys(spec.agents);
  requireIds('agents', agentIds);
  if (agentIds.length === 0) {
    fail('at least one agent is required');
  }
  for (const id of agentIds) {
    const role = spec.agents[id]?.role;
    if (role === undefined || !spec.roles.includes(role)) {
      fail(`agent ${id}: undeclared role`);
    }
  }

  const entities: Record<string, readonly Id[]> = { [AGENT_KIND]: [...agentIds] };
  const everyEntity: Id[] = [...agentIds];
  for (const [kind, ids] of Object.entries(spec.entities ?? {})) {
    if (!isId(kind)) {
      fail(`entity kind ${JSON.stringify(kind)} is not a valid id`);
    }
    if (kind === AGENT_KIND) {
      fail('declare agents under `agents`, not under `entities.agent`');
    }
    entities[kind] = [...ids];
    everyEntity.push(...ids);
  }
  // One namespace for every entity, so an id names exactly one thing.
  requireIds('entities', everyEntity);

  const attributes: Record<Id, AttributeSpec> = {};
  for (const [id, attr] of Object.entries(spec.attributes ?? {})) {
    requireIds('attributes', [id]);
    if (!Object.hasOwn(entities, attr.subject)) {
      fail(`attribute ${id}: unknown subject kind ${attr.subject}`);
    }
    if (attr.object !== undefined && !Object.hasOwn(entities, attr.object)) {
      fail(`attribute ${id}: unknown object kind ${attr.object}`);
    }
    checkDomainSpec(`attribute ${id}`, entities, attr.value);
    attributes[id] = { ...attr };
  }

  const claims: Vocabulary['claims'] = { ...(spec.claims ?? {}) };
  for (const [id, claim] of Object.entries(claims)) {
    requireIds('claims', [id]);
    if (!Object.hasOwn(entities, claim.subject)) {
      fail(`claim ${id}: unknown subject kind ${claim.subject}`);
    }
  }

  const sources = [...(spec.sources ?? DEFAULT_SOURCES)];
  requireIds('sources', sources);

  const metadata: Record<Id, MetadataSpec> = {};
  for (const [id, meta] of Object.entries(spec.metadata ?? {})) {
    requireIds('metadata', [id]);
    if (meta.kind === 'enum') {
      requireIds(`metadata ${id} values`, meta.values);
    }
    if (meta.kind === 'token') {
      const { maxLength, values } = meta;
      if (
        maxLength !== undefined &&
        (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > MAX_TOKEN_LENGTH)
      ) {
        fail(`metadata ${id}: maxLength must be an integer from 1 to ${MAX_TOKEN_LENGTH}`);
      }
      for (const value of values ?? []) {
        if (!isToken(value, maxLength)) {
          fail(`metadata ${id}: ${JSON.stringify(value)} is not a valid token`);
        }
      }
    }
    metadata[id] = { ...meta };
  }

  const vocabulary: Vocabulary = deepFreeze({
    roles: [...spec.roles],
    agents: { ...spec.agents },
    entities,
    attributes,
    claims,
    sources,
    metadata,
    labels: { ...(spec.labels ?? {}) },
  });

  for (const [id, attr] of Object.entries(vocabulary.attributes)) {
    if (!inDomain(vocabulary, attr.value, attr.default)) {
      fail(`attribute ${id}: default is outside its domain`);
    }
  }
  return vocabulary;
}

/** The display label for an id: the declared one, or the id itself. */
export function labelOf(vocabulary: Vocabulary, id: Id): string {
  return Object.hasOwn(vocabulary.labels, id) ? (vocabulary.labels[id] ?? id) : id;
}
