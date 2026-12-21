/**
 * The validator: the single gate between a proposal and the world.
 *
 * @module
 */

import { interactionOf, paramsOf, reportCatalogError } from './catalog.js';
import { createContext } from './context.js';
import {
  canonicalParam,
  domainOf,
  firstFailing,
  firstFailingHistory,
  inParamDomain,
  isEmpty,
  roleAllowed,
} from './resolver.js';
import { deepFreeze } from './serialize.js';
import type {
  Catalog,
  Effect,
  Id,
  InteractionSpec,
  LogView,
  ParamValue,
  Proposal,
  RejectionReason,
  Validation,
  World,
} from './types.js';
import { isAgent } from './vocabulary.js';
import { applyEffects } from './world.js';

function rejected(
  reason: RejectionReason,
  detail?: Id,
  params: Readonly<Record<Id, ParamValue>> = {}
): Validation {
  return deepFreeze({
    verdict:
      detail === undefined
        ? { status: 'rejected', reason }
        : { status: 'rejected', reason, detail },
    params: { ...params },
    effects: [],
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The parameters of a proposal that are safe to keep in a log: declared
 * names whose values lie in the *declared* domain. Everything else (unknown
 * names, text, out-of-range numbers) is dropped.
 */
function declaredParams(
  catalog: Catalog,
  actor: Id,
  spec: InteractionSpec,
  raw: Readonly<Record<string, unknown>>
): Record<Id, ParamValue> {
  const kept: Record<Id, ParamValue> = {};
  for (const [name, param] of paramsOf(spec)) {
    const value = Object.hasOwn(raw, name) ? raw[name] : undefined;
    const declared = domainOf(catalog, actor, { ...spec, target: undefined }, name, param, null);
    if (inParamDomain(declared, value)) {
      kept[name] = canonicalParam(declared, value);
    }
  }
  return kept;
}

/**
 * Check a proposal against the world. Pure: neither argument is changed
 * and nothing is logged. Never throws for anything the proposal contains.
 *
 * Order of checks: shape, actor, interaction, `expectSeq`, role,
 * preconditions, parameters (unknown names, then each declared parameter in
 * order against its narrowed domain; a parameter with no legal value at all
 * is `param_out_of_domain` even when it was not given, because supplying it
 * would not have helped), constraints, history guards, and finally the
 * effects themselves, which are applied to a copy of the world to prove they
 * fit.
 *
 * `log` is what the history guards read: the events committed before this
 * proposal. Leave it out and an interaction that declares `history` is
 * rejected (`history_failed`); the engine and `verifyLog` always pass it.
 */
export function validateProposal(
  catalog: Catalog,
  world: World,
  proposal: unknown,
  log?: LogView
): Validation {
  const { vocabulary } = catalog;
  if (!isPlainObject(proposal)) {
    return rejected('malformed_proposal');
  }
  const { actorId, interactionId, expectSeq } = proposal as Partial<Proposal>;
  const rawParams: unknown = proposal['params'] ?? {};
  if (
    typeof actorId !== 'string' ||
    typeof interactionId !== 'string' ||
    !isPlainObject(rawParams) ||
    (expectSeq !== undefined && typeof expectSeq !== 'number')
  ) {
    return rejected('malformed_proposal');
  }
  if (!isAgent(vocabulary, actorId)) {
    return rejected('unknown_actor');
  }
  const spec = interactionOf(catalog, interactionId);
  if (!spec) {
    return rejected('unknown_interaction');
  }
  const loggable = declaredParams(catalog, actorId, spec, rawParams);
  if (expectSeq !== undefined && expectSeq !== world.seq) {
    return rejected('stale_world', undefined, loggable);
  }
  const role = vocabulary.agents[actorId]?.role ?? '';
  if (!roleAllowed(spec, role)) {
    return rejected('role_not_allowed', undefined, loggable);
  }
  const failedPrecondition = firstFailing(
    catalog,
    spec,
    'precondition',
    createContext(vocabulary, world, actorId, {})
  );
  if (failedPrecondition) {
    return rejected('precondition_failed', failedPrecondition.code, loggable);
  }

  const declared = paramsOf(spec);
  for (const name of Object.keys(rawParams)) {
    if (!declared.some(([known]) => known === name)) {
      return rejected('unknown_param', undefined, loggable);
    }
  }
  const params: Record<Id, ParamValue> = {};
  for (const [name, param] of declared) {
    const ctx = createContext(vocabulary, world, actorId, params);
    const domain = domainOf(catalog, actorId, spec, name, param, ctx);
    if (!Object.hasOwn(rawParams, name) || rawParams[name] === undefined) {
      // Nothing legal to give: the interaction is not available to this
      // actor right now (it is off their menu), and supplying the parameter
      // would not have helped. Say that rather than "missing".
      return rejected(isEmpty(domain) ? 'param_out_of_domain' : 'missing_param', name, loggable);
    }
    const value = rawParams[name];
    if (!inParamDomain(domain, value)) {
      return rejected('param_out_of_domain', name, loggable);
    }
    params[name] = canonicalParam(domain, value);
  }

  const ctx = createContext(vocabulary, world, actorId, params);
  const failedConstraint = firstFailing(catalog, spec, 'constraint', ctx);
  if (failedConstraint) {
    return rejected('constraint_failed', failedConstraint.code, params);
  }
  const failedHistory = firstFailingHistory(catalog, spec, ctx, log);
  if (failedHistory) {
    return rejected('history_failed', failedHistory.code, params);
  }

  let produced: unknown;
  try {
    produced = spec.effects(ctx);
  } catch (error) {
    reportCatalogError(catalog, { interaction: spec.id, actor: actorId, phase: 'effects', error });
    return rejected('invalid_effect', undefined, params);
  }
  if (!Array.isArray(produced)) {
    return rejected('invalid_effect', undefined, params);
  }
  // Shallow copies with `undefined` properties dropped: what gets logged is
  // plain data that cannot alias anything the effect function still holds.
  // (Nested values cannot occur; `checkEffect` only admits scalars.)
  const copied = (produced as readonly unknown[]).map(
    (effect) =>
      Object.fromEntries(
        Object.entries((effect ?? {}) as Record<string, unknown>).filter(
          ([, value]) => value !== undefined
        )
      ) as Effect
  );
  if (typeof applyEffects(vocabulary, world, copied, world.time) === 'string') {
    return rejected('invalid_effect', undefined, params);
  }
  return deepFreeze({ verdict: { status: 'accepted' }, params, effects: copied });
}
