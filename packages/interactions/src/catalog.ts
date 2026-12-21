/**
 * The catalog: the complete, closed list of things an agent can do.
 *
 * @module
 */

import { InteractionError } from './errors.js';
import type {
  Catalog,
  CatalogErrorReport,
  CatalogOptions,
  Id,
  InteractionSpec,
  ParamSpec,
  Vocabulary,
} from './types.js';
import { AGENT_KIND, isId } from './vocabulary.js';

/** The name of the implicit parameter an interaction's `target` declares. */
export const TARGET_PARAM = 'target';

/** Identity function that gives an interaction literal its type. */
export function defineInteraction(spec: InteractionSpec): InteractionSpec {
  return spec;
}

/**
 * An interaction's parameters in the order they are chosen and validated:
 * the implicit `target` first, then `params` in declaration order.
 */
export function paramsOf(spec: InteractionSpec): ReadonlyArray<readonly [Id, ParamSpec]> {
  const out: Array<readonly [Id, ParamSpec]> = [];
  if (spec.target) {
    out.push([
      TARGET_PARAM,
      {
        kind: 'entity',
        entityKind: AGENT_KIND,
        ...(spec.target.description === undefined ? {} : { description: spec.target.description }),
        ...(spec.target.narrow === undefined ? {} : { narrow: spec.target.narrow }),
      },
    ]);
  }
  for (const [name, param] of Object.entries(spec.params ?? {})) {
    out.push([name, param]);
  }
  return out;
}

function fail(message: string): never {
  throw new InteractionError('invalid_catalog', message);
}

function checkRoles(what: string, vocabulary: Vocabulary, roles: readonly Id[] | undefined) {
  for (const role of roles ?? []) {
    if (!vocabulary.roles.includes(role)) {
      fail(`${what}: undeclared role ${JSON.stringify(role)}`);
    }
  }
}

function checkPredicates(
  what: string,
  predicates: ReadonlyArray<{ readonly code: Id; readonly test: unknown }> | undefined
) {
  for (const predicate of predicates ?? []) {
    if (!isId(predicate.code)) {
      fail(`${what}: predicate code ${JSON.stringify(predicate.code)} is not a valid id`);
    }
    if (typeof predicate.test !== 'function') {
      fail(`${what}: predicate ${predicate.code} has no test function`);
    }
  }
}

function checkParam(what: string, vocabulary: Vocabulary, param: ParamSpec) {
  switch (param.kind) {
    case 'enum':
      if (param.values.length === 0 || !param.values.every(isId)) {
        fail(`${what}: enum values must be a non-empty list of valid ids`);
      }
      if (new Set(param.values).size !== param.values.length) {
        fail(`${what}: enum values repeat`);
      }
      break;
    case 'entity':
      if (!Object.hasOwn(vocabulary.entities, param.entityKind)) {
        fail(`${what}: unknown entity kind ${JSON.stringify(param.entityKind)}`);
      }
      break;
    case 'range': {
      const step = param.step ?? 1;
      if (!Number.isFinite(param.min) || !Number.isFinite(param.max) || param.min > param.max) {
        fail(`${what}: range needs finite min <= max`);
      }
      // Grid points are matched to within 1e-9 of a step and spelled to 10
      // decimals, so a finer grid cannot be told apart.
      if (!Number.isFinite(step) || step < 1e-9) {
        fail(`${what}: step must be a number of at least 1e-9`);
      }
      break;
    }
    default:
      // A parameter kind outside the three bounded ones (free text, say)
      // has no place in a catalog.
      fail(`${what}: parameters are enum, entity or range only`);
  }
}

/**
 * Validate a set of interactions against a vocabulary and freeze the
 * result. Throws `InteractionError` (`invalid_catalog`).
 */
export function defineCatalog(
  vocabulary: Vocabulary,
  interactions: readonly InteractionSpec[],
  options: CatalogOptions = {}
): Catalog {
  if (options.onError !== undefined && typeof options.onError !== 'function') {
    fail('onError must be a function');
  }
  const byId: Record<Id, InteractionSpec> = {};
  const order: Id[] = [];
  for (const spec of interactions) {
    if (!isId(spec.id)) {
      fail(`interaction id ${JSON.stringify(spec.id)} is not a valid id`);
    }
    if (Object.hasOwn(byId, spec.id)) {
      fail(`interaction ${spec.id} is declared twice`);
    }
    const what = `interaction ${spec.id}`;
    if (typeof spec.effects !== 'function') {
      fail(`${what}: effects must be a function`);
    }
    checkRoles(what, vocabulary, spec.actor?.roles);
    checkRoles(what, vocabulary, spec.target?.roles);
    checkPredicates(what, spec.preconditions);
    checkPredicates(what, spec.constraints);
    checkPredicates(what, spec.history);
    const codes = (spec.history ?? []).map((guard) => guard.code);
    if (new Set(codes).size !== codes.length) {
      fail(`${what}: history guard codes repeat`);
    }
    for (const [name, param] of Object.entries(spec.params ?? {})) {
      if (!isId(name)) {
        fail(`${what}: parameter name ${JSON.stringify(name)} is not a valid id`);
      }
      if (spec.target && name === TARGET_PARAM) {
        fail(`${what}: "target" is taken by the declared target`);
      }
      checkParam(`${what}, parameter ${name}`, vocabulary, param);
    }
    byId[spec.id] = Object.freeze({ ...spec });
    order.push(spec.id);
  }
  return Object.freeze({
    vocabulary,
    interactions: Object.freeze(byId),
    order: Object.freeze(order),
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  });
}

/**
 * Tell the catalog's `onError` hook that one of its functions threw. Never
 * throws itself: a broken hook must not change what the engine decides.
 */
export function reportCatalogError(catalog: Catalog, report: CatalogErrorReport): void {
  if (catalog.onError === undefined) {
    return;
  }
  try {
    catalog.onError(report);
  } catch {
    // The hook is diagnostics only.
  }
}

/** A declared interaction, or `undefined` for anything off the catalog. */
export function interactionOf(catalog: Catalog, id: unknown): InteractionSpec | undefined {
  return typeof id === 'string' && Object.hasOwn(catalog.interactions, id)
    ? catalog.interactions[id]
    : undefined;
}
