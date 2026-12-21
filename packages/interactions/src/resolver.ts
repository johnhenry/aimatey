/**
 * The availability resolver: what may this agent do right now, and with
 * which parameter values.
 *
 * @module
 */

import { TARGET_PARAM, interactionOf, paramsOf, reportCatalogError } from './catalog.js';
import { createContext } from './context.js';
import type {
  AvailableInteraction,
  Catalog,
  Id,
  InteractionContext,
  InteractionSpec,
  LogView,
  Menu,
  ParamDomain,
  ParamSpec,
  ParamValue,
  HistoryPredicate,
  Predicate,
  World,
} from './types.js';
import { isAgent, labelOf } from './vocabulary.js';

const EPSILON = 1e-9;

/** Remove floating-point noise from a grid point (`0.1 + 0.2` and the like). */
function tidy(value: number): number {
  return Number(value.toFixed(10));
}

/**
 * Whether a predicate's answer is `true`. A promise is not an answer: it
 * counts as not holding, its rejection is swallowed (it would otherwise be
 * an unhandled rejection) and the mistake is reported.
 */
function holds(
  catalog: Catalog,
  spec: InteractionSpec,
  ctx: InteractionContext,
  phase: 'precondition' | 'constraint' | 'history',
  code: Id,
  answer: unknown
): boolean {
  if (
    answer !== null &&
    typeof answer === 'object' &&
    typeof (answer as PromiseLike<unknown>).then === 'function'
  ) {
    try {
      (answer as PromiseLike<unknown>).then(undefined, () => undefined);
    } catch {
      // Not a real promise; nothing to settle.
    }
    reportCatalogError(catalog, {
      interaction: spec.id,
      actor: ctx.actor,
      phase,
      code,
      error: new TypeError('a predicate must answer synchronously with a boolean'),
    });
    return false;
  }
  return answer === true;
}

/**
 * The first predicate that does not hold, or `null`. A predicate that
 * throws counts as not holding: the engine fails closed, and the throw is
 * reported to the catalog's `onError` hook.
 */
export function firstFailing(
  catalog: Catalog,
  spec: InteractionSpec,
  phase: 'precondition' | 'constraint',
  ctx: InteractionContext
): Predicate | null {
  const predicates = phase === 'precondition' ? spec.preconditions : spec.constraints;
  for (const predicate of predicates ?? []) {
    let ok: boolean;
    try {
      ok = holds(catalog, spec, ctx, phase, predicate.code, predicate.test(ctx));
    } catch (error) {
      ok = false;
      reportCatalogError(catalog, {
        interaction: spec.id,
        actor: ctx.actor,
        phase,
        code: predicate.code,
        error,
      });
    }
    if (!ok) {
      return predicate;
    }
  }
  return null;
}

/**
 * The first history guard that does not hold, or `null`. Like
 * {@link firstFailing}, a guard that throws counts as not holding. With no
 * log to read, the first guard is reported as failing: an interaction that
 * depends on history is never accepted without it.
 */
export function firstFailingHistory(
  catalog: Catalog,
  spec: InteractionSpec,
  ctx: InteractionContext,
  log: LogView | undefined
): HistoryPredicate | null {
  for (const guard of spec.history ?? []) {
    let ok = false;
    if (log !== undefined) {
      try {
        ok = holds(catalog, spec, ctx, 'history', guard.code, guard.test(ctx, log));
      } catch (error) {
        reportCatalogError(catalog, {
          interaction: spec.id,
          actor: ctx.actor,
          phase: 'history',
          code: guard.code,
          error,
        });
      }
    }
    if (!ok) {
      return guard;
    }
  }
  return null;
}

/** Whether the actor's role may perform the interaction. */
export function roleAllowed(spec: InteractionSpec, role: Id): boolean {
  const roles = spec.actor?.roles;
  return roles === undefined || roles.includes(role);
}

/**
 * The legal values of one parameter. `ctx` carries the parameters chosen
 * before it, or is `null` when they are not all chosen yet, in which case
 * the declared domain is returned un-narrowed and marked not final.
 */
export function domainOf(
  catalog: Catalog,
  actor: Id,
  spec: InteractionSpec,
  name: Id,
  param: ParamSpec,
  ctx: InteractionContext | null
): ParamDomain {
  const { vocabulary } = catalog;
  const label = param.description ?? labelOf(vocabulary, name);
  const final = ctx !== null;

  if (param.kind === 'range') {
    const step = param.step ?? 1;
    let lo = param.min;
    let hi = param.max;
    if (ctx && param.narrow) {
      try {
        const narrowed = param.narrow(ctx);
        lo = Math.max(lo, narrowed.min);
        hi = Math.min(hi, narrowed.max);
      } catch (error) {
        hi = lo - step;
        reportCatalogError(catalog, {
          interaction: spec.id,
          actor,
          phase: 'narrow',
          param: name,
          error,
        });
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      hi = param.min - step;
      lo = param.min;
    }
    // Snap both ends inward onto the grid anchored at the declared minimum.
    const min = tidy(param.min + Math.ceil((lo - param.min) / step - EPSILON) * step);
    const max = tidy(param.min + Math.floor((hi - param.min) / step + EPSILON) * step);
    return { name, kind: 'range', label, min, max, step, final };
  }

  let values: readonly Id[] =
    param.kind === 'enum' ? param.values : (vocabulary.entities[param.entityKind] ?? []);
  if (name === TARGET_PARAM && spec.target) {
    const { roles, allowSelf } = spec.target;
    values = values.filter(
      (id) =>
        (allowSelf === true || id !== actor) &&
        (roles === undefined || roles.includes(vocabulary.agents[id]?.role ?? ''))
    );
  }
  if (ctx && param.narrow) {
    let keep: readonly Id[];
    try {
      keep = param.narrow(ctx);
    } catch (error) {
      keep = [];
      reportCatalogError(catalog, {
        interaction: spec.id,
        actor,
        phase: 'narrow',
        param: name,
        error,
      });
    }
    // Filtering the declared list (rather than using `keep` directly) means
    // a narrowing function can only ever shrink the domain.
    values = Array.isArray(keep) ? values.filter((id) => keep.includes(id)) : [];
  }
  return {
    name,
    kind: 'enum',
    label,
    options: values.map((id) => ({ id, label: labelOf(vocabulary, id) })),
    final,
  };
}

/** Whether `value` is one of the legal values `domain` lists. */
export function inParamDomain(domain: ParamDomain, value: unknown): value is ParamValue {
  if (domain.kind === 'enum') {
    return typeof value === 'string' && domain.options.some((option) => option.id === value);
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return false;
  }
  if (value < domain.min - EPSILON || value > domain.max + EPSILON) {
    return false;
  }
  const steps = (value - domain.min) / domain.step;
  return Math.abs(steps - Math.round(steps)) < EPSILON;
}

/**
 * The canonical spelling of a legal range value: the exact grid point
 * `inParamDomain` matched it to. Non-range domains and non-numbers pass
 * through. A value that is only within tolerance of the grid (`0.1 + 0.2`,
 * or `0.3000000001`) is stored as the grid point, so what is logged and
 * applied is always a value the menu offered.
 */
export function canonicalParam(domain: ParamDomain, value: ParamValue): ParamValue {
  if (domain.kind !== 'range' || typeof value !== 'number') {
    return value;
  }
  return tidy(domain.min + Math.round((value - domain.min) / domain.step) * domain.step);
}

/** Whether no value is legal for `domain`. */
export function isEmpty(domain: ParamDomain): boolean {
  return domain.kind === 'enum' ? domain.options.length === 0 : domain.min > domain.max;
}

/**
 * Parameter domains for one interaction, in choosing order, given the
 * values chosen so far. A chosen value that is not legal is ignored, along
 * with everything chosen after it. Returns `null` if the actor or the
 * interaction is unknown, the role is not allowed or a precondition fails.
 */
export function resolveParamDomains(
  catalog: Catalog,
  world: World,
  actorId: Id,
  interactionId: Id,
  chosen: Readonly<Record<string, unknown>> = {}
): readonly ParamDomain[] | null {
  const { vocabulary } = catalog;
  const spec = interactionOf(catalog, interactionId);
  if (!spec || !isAgent(vocabulary, actorId)) {
    return null;
  }
  const role = vocabulary.agents[actorId]?.role ?? '';
  if (!roleAllowed(spec, role)) {
    return null;
  }
  if (firstFailing(catalog, spec, 'precondition', createContext(vocabulary, world, actorId, {}))) {
    return null;
  }
  const domains: ParamDomain[] = [];
  const prefix: Record<Id, ParamValue> = {};
  let settled = true;
  for (const [name, param] of paramsOf(spec)) {
    const ctx = settled ? createContext(vocabulary, world, actorId, prefix) : null;
    const domain = domainOf(catalog, actorId, spec, name, param, ctx);
    domains.push(domain);
    const value = Object.hasOwn(chosen, name) ? chosen[name] : undefined;
    if (settled && inParamDomain(domain, value)) {
      prefix[name] = value;
    } else {
      settled = false;
    }
  }
  return domains;
}

/**
 * Everything `actorId` may do in `world`. An interaction is listed when the
 * actor's role is allowed, every precondition holds, no parameter whose
 * domain is already final is empty, and it is not declared `offMenu`. An
 * unknown actor gets an empty menu.
 *
 * The validator has the last word: a listed interaction can still be
 * rejected for a particular combination of parameters (`constraints`).
 */
export function resolveAvailable(catalog: Catalog, world: World, actorId: Id): Menu {
  const interactions: AvailableInteraction[] = [];
  for (const id of catalog.order) {
    if (interactionOf(catalog, id)?.offMenu === true) {
      continue;
    }
    const domains = resolveParamDomains(catalog, world, actorId, id);
    if (!domains || domains.some((domain) => domain.final && isEmpty(domain))) {
      continue;
    }
    const spec = interactionOf(catalog, id);
    if (spec) {
      interactions.push({ id, label: spec.description, params: domains });
    }
  }
  return { actorId, seq: world.seq, interactions };
}
