/**
 * World state: authoritative facts plus the per-agent belief store, and the
 * only functions that change either.
 *
 * @module
 */

import { InteractionError } from './errors.js';
import { deepFreeze, stableStringify } from './serialize.js';
import type {
  Belief,
  BeliefAssessment,
  BeliefInput,
  Effect,
  FactInput,
  Id,
  Scalar,
  Vocabulary,
  World,
} from './types.js';
import {
  beliefKey,
  factKey,
  inDomain,
  isAgent,
  isSource,
  kindOf,
  resolveAttribute,
} from './vocabulary.js';

// ============================================================================
// Reading
// ============================================================================

/** An authoritative fact, or the attribute's default when it was never set. */
export function getFact(
  vocabulary: Vocabulary,
  world: World,
  attr: Id,
  subject: Id,
  object?: Id
): Scalar {
  const spec = resolveAttribute(vocabulary, attr, subject, object);
  if (typeof spec === 'string') {
    throw new InteractionError('context_misuse', `fact ${attr}: ${spec}`);
  }
  const key = factKey(attr, subject, object);
  return (Object.hasOwn(world.facts, key) ? world.facts[key] : undefined) ?? spec.default;
}

/** Every belief `agent` holds, optionally filtered, in stable (key) order. */
export function beliefsOf(
  world: World,
  agent: Id,
  filter: { readonly claim?: Id; readonly subject?: Id } = {}
): readonly Belief[] {
  const held = Object.hasOwn(world.beliefs, agent) ? world.beliefs[agent] : undefined;
  if (!held) {
    return [];
  }
  const out: Belief[] = [];
  for (const key of Object.keys(held).sort()) {
    const belief = held[key];
    if (
      belief &&
      (filter.claim === undefined || belief.claim === filter.claim) &&
      (filter.subject === undefined || belief.subject === filter.subject)
    ) {
      out.push(belief);
    }
  }
  return out;
}

/**
 * Sum up what `agent` believes about `claim(subject)`. Beliefs from
 * different sources are kept apart in the store; this is the one place they
 * are compared. It reads beliefs only, never facts.
 */
export function assessClaim(world: World, agent: Id, claim: Id, subject: Id): BeliefAssessment {
  const beliefs = beliefsOf(world, agent, { claim, subject });
  let support = 0;
  let oppose = 0;
  for (const belief of beliefs) {
    if (belief.holds) {
      support = Math.max(support, belief.confidence);
    } else {
      oppose = Math.max(oppose, belief.confidence);
    }
  }
  return { support, oppose, net: support - oppose, conflicted: support > 0 && oppose > 0, beliefs };
}

// ============================================================================
// Checking
// ============================================================================

function checkBeliefParts(
  vocabulary: Vocabulary,
  b: {
    readonly agent: unknown;
    readonly claim: unknown;
    readonly subject: unknown;
    readonly source?: unknown;
  }
): string | null {
  if (!isAgent(vocabulary, b.agent)) {
    return 'belief holder is not a declared agent';
  }
  const claim =
    typeof b.claim === 'string' && Object.hasOwn(vocabulary.claims, b.claim)
      ? vocabulary.claims[b.claim]
      : undefined;
  if (!claim) {
    return 'undeclared claim';
  }
  if (kindOf(vocabulary, b.subject) !== claim.subject) {
    return 'claim subject is not a declared entity of the right kind';
  }
  if (b.source !== undefined && !isSource(vocabulary, b.source)) {
    return 'undeclared belief source';
  }
  return null;
}

function isConfidence(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

const EFFECT_KEYS: Readonly<Record<Effect['op'], readonly string[]>> = {
  set: ['op', 'attr', 'subject', 'object', 'value'],
  add: ['op', 'attr', 'subject', 'object', 'delta'],
  believe: ['op', 'agent', 'claim', 'subject', 'holds', 'source', 'confidence'],
  forget: ['op', 'agent', 'claim', 'subject', 'source'],
};

/**
 * Check one effect's shape against the vocabulary, without looking at the
 * world. Returns `null` when it is well-formed, else what is wrong.
 */
export function checkEffect(vocabulary: Vocabulary, effect: unknown): string | null {
  if (effect === null || typeof effect !== 'object' || Array.isArray(effect)) {
    return 'effect is not an object';
  }
  const e = effect as Record<string, unknown>;
  const op = e['op'];
  if (op !== 'set' && op !== 'add' && op !== 'believe' && op !== 'forget') {
    return 'unknown effect op';
  }
  const allowed = EFFECT_KEYS[op];
  for (const key of Object.keys(e)) {
    if (!allowed.includes(key)) {
      return 'effect has an undeclared field';
    }
  }
  if (op === 'set' || op === 'add') {
    const spec = resolveAttribute(vocabulary, e['attr'], e['subject'], e['object']);
    if (typeof spec === 'string') {
      return spec;
    }
    if (op === 'set') {
      return inDomain(vocabulary, spec.value, e['value']) ? null : 'value is outside its domain';
    }
    if (spec.value.kind !== 'number') {
      return 'add needs a numeric attribute';
    }
    return typeof e['delta'] === 'number' && Number.isFinite(e['delta'])
      ? null
      : 'delta is not a finite number';
  }
  const parts = checkBeliefParts(vocabulary, {
    agent: e['agent'],
    claim: e['claim'],
    subject: e['subject'],
    source: e['source'],
  });
  if (parts) {
    return parts;
  }
  if (op === 'believe') {
    if (e['source'] === undefined) {
      return 'belief needs a source';
    }
    if (typeof e['holds'] !== 'boolean') {
      return 'holds is not a boolean';
    }
    if (!isConfidence(e['confidence'])) {
      return 'confidence is not in 0..1';
    }
  }
  return null;
}

/**
 * Check a whole world against the vocabulary: every fact key resolves to a
 * declared attribute and holds an in-domain value, every belief is built
 * from declared ids. Returns the problems found (empty when sound).
 */
export function checkWorld(vocabulary: Vocabulary, world: unknown): readonly string[] {
  const problems: string[] = [];
  if (world === null || typeof world !== 'object') {
    return ['world is not an object'];
  }
  const w = world as Record<string, unknown>;
  for (const key of Object.keys(w)) {
    if (key !== 'seq' && key !== 'time' && key !== 'facts' && key !== 'beliefs') {
      problems.push('world has an undeclared field');
    }
  }
  if (typeof w['seq'] !== 'number' || !Number.isInteger(w['seq']) || w['seq'] < 0) {
    problems.push('seq is not a non-negative integer');
  }
  if (typeof w['time'] !== 'number' || !Number.isFinite(w['time'])) {
    problems.push('time is not a finite number');
  }

  const facts = w['facts'];
  if (facts === null || typeof facts !== 'object' || Array.isArray(facts)) {
    problems.push('facts is not an object');
  } else {
    for (const [key, value] of Object.entries(facts as Record<string, unknown>)) {
      const [attr, subject, object, extra] = key.split('/');
      const spec = extra === undefined ? resolveAttribute(vocabulary, attr, subject, object) : '';
      if (typeof spec === 'string') {
        problems.push(`fact key ${JSON.stringify(key)} is not declared`);
      } else if (!inDomain(vocabulary, spec.value, value)) {
        problems.push(`fact ${key} is outside its domain`);
      }
    }
  }

  const beliefs = w['beliefs'];
  if (beliefs === null || typeof beliefs !== 'object' || Array.isArray(beliefs)) {
    problems.push('beliefs is not an object');
    return problems;
  }
  for (const [agent, held] of Object.entries(beliefs as Record<string, unknown>)) {
    if (!isAgent(vocabulary, agent) || held === null || typeof held !== 'object') {
      problems.push(`beliefs of ${JSON.stringify(agent)}: not a declared agent`);
      continue;
    }
    for (const [key, raw] of Object.entries(held as Record<string, unknown>)) {
      const b = (raw ?? {}) as Record<string, unknown>;
      const fields = Object.keys(b).sort().join(',');
      const bad =
        fields !== 'at,claim,confidence,holds,source,subject'
          ? 'belief has the wrong fields'
          : (checkBeliefParts(vocabulary, {
              agent,
              claim: b['claim'],
              subject: b['subject'],
              source: b['source'],
            }) ??
            (typeof b['holds'] !== 'boolean' ? 'holds is not a boolean' : null) ??
            (!isConfidence(b['confidence']) ? 'confidence is not in 0..1' : null) ??
            (typeof b['at'] !== 'number' || !Number.isFinite(b['at'])
              ? 'at is not a finite number'
              : null) ??
            (key !== `${String(b['claim'])}/${String(b['subject'])}/${String(b['source'])}`
              ? 'belief is stored under the wrong key'
              : null));
      if (bad) {
        problems.push(`belief ${JSON.stringify(key)} of ${agent}: ${bad}`);
      }
    }
  }
  return problems;
}

// ============================================================================
// Writing
// ============================================================================

/**
 * Apply effects in order, at virtual time `at`. Returns the new world, or a
 * string saying why the effects cannot be applied (an `add` leaving its
 * attribute's range, a malformed effect). The input world is never changed.
 */
export function applyEffects(
  vocabulary: Vocabulary,
  world: World,
  effects: readonly Effect[],
  at: number
): World | string {
  if (effects.length === 0) {
    return world;
  }
  const facts: Record<string, Scalar> = { ...world.facts };
  const beliefs: Record<Id, Readonly<Record<string, Belief>>> = { ...world.beliefs };
  const touched = new Map<Id, Record<string, Belief>>();
  const holderOf = (agent: Id): Record<string, Belief> => {
    let held = touched.get(agent);
    if (!held) {
      held = { ...(Object.hasOwn(beliefs, agent) ? beliefs[agent] : undefined) };
      touched.set(agent, held);
      beliefs[agent] = held;
    }
    return held;
  };

  for (const effect of effects) {
    const problem = checkEffect(vocabulary, effect);
    if (problem) {
      return problem;
    }
    switch (effect.op) {
      case 'set':
        facts[factKey(effect.attr, effect.subject, effect.object)] = effect.value;
        break;
      case 'add': {
        const spec = resolveAttribute(vocabulary, effect.attr, effect.subject, effect.object);
        if (typeof spec === 'string') {
          return spec;
        }
        const key = factKey(effect.attr, effect.subject, effect.object);
        const current = Object.hasOwn(facts, key) ? facts[key] : spec.default;
        const next = (typeof current === 'number' ? current : 0) + effect.delta;
        if (!inDomain(vocabulary, spec.value, next)) {
          return 'add leaves the attribute range';
        }
        facts[key] = next;
        break;
      }
      case 'believe':
        holderOf(effect.agent)[beliefKey(effect.claim, effect.subject, effect.source)] = {
          claim: effect.claim,
          subject: effect.subject,
          holds: effect.holds,
          source: effect.source,
          confidence: effect.confidence,
          at,
        };
        break;
      case 'forget': {
        const held = holderOf(effect.agent);
        if (effect.source !== undefined) {
          delete held[beliefKey(effect.claim, effect.subject, effect.source)];
        } else {
          for (const [key, belief] of Object.entries(held)) {
            if (belief.claim === effect.claim && belief.subject === effect.subject) {
              delete held[key];
            }
          }
        }
        break;
      }
    }
  }
  // An agent with nothing left to believe is stored as absent, so that
  // "learned then forgot" and "never knew" serialize to the same bytes.
  for (const [agent, held] of touched) {
    if (Object.keys(held).length === 0) {
      delete beliefs[agent];
    }
  }
  return deepFreeze({ seq: world.seq, time: world.time, facts, beliefs });
}

/**
 * Build the initial world. Throws `InteractionError` (`invalid_world`) if a
 * fact or belief is not expressible in the vocabulary.
 */
export function createWorld(
  vocabulary: Vocabulary,
  init: {
    readonly facts?: readonly FactInput[];
    readonly beliefs?: readonly BeliefInput[];
    /** Virtual start time. Default 0. */
    readonly time?: number;
  } = {}
): World {
  const time = init.time ?? 0;
  const effects: Effect[] = [
    ...(init.facts ?? []).map(
      (f): Effect => ({
        op: 'set',
        attr: f.attr,
        subject: f.subject,
        ...(f.object === undefined ? {} : { object: f.object }),
        value: f.value,
      })
    ),
    ...(init.beliefs ?? []).map(
      (b): Effect => ({
        op: 'believe',
        agent: b.agent,
        claim: b.claim,
        subject: b.subject,
        holds: b.holds ?? true,
        source: b.source,
        confidence: b.confidence,
      })
    ),
  ];
  const empty: World = deepFreeze({ seq: 0, time, facts: {}, beliefs: {} });
  const world = applyEffects(vocabulary, empty, effects, time);
  if (typeof world === 'string') {
    throw new InteractionError('invalid_world', world);
  }
  const problems = checkWorld(vocabulary, world);
  if (problems.length > 0) {
    throw new InteractionError('invalid_world', problems.join('; '));
  }
  return world;
}

/** The world as stable bytes: equal worlds give equal strings. */
export function serializeWorld(world: World): string {
  return stableStringify(world);
}
