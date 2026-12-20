/**
 * A small village: five agents, four places, three items and seventeen
 * interactions. It exists to exercise the engine in tests and examples and
 * to show what a catalog looks like; it is not a game.
 *
 * Every narrowing function here is exact: a proposal assembled by choosing,
 * in order, a value from each parameter's narrowed domain is always
 * accepted. (That is a property of this catalog, checked by the tests, not
 * a promise the engine makes for catalogs in general.)
 *
 * @module
 */

import { defineCatalog, defineInteraction } from '../catalog.js';
import { defineHearInteraction } from '../hear.js';
import { TURN_METADATA } from '../turn.js';
import type {
  Catalog,
  Effect,
  Id,
  InteractionContext,
  InteractionSpec,
  Vocabulary,
  World,
} from '../types.js';
import { defineVocabulary, toldBy } from '../vocabulary.js';
import { createWorld } from '../world.js';

export const VILLAGE_AGENTS = ['wren', 'mira', 'tomas', 'edda', 'finn'] as const;
export const VILLAGE_PLACES = ['square', 'bakery', 'gate', 'granary'] as const;
export const VILLAGE_ITEMS = ['coin', 'bread', 'key'] as const;
export const VILLAGE_CLAIMS = ['is_royal_messenger', 'is_thief', 'is_trustworthy'] as const;

/** What one unit costs, in coins. Items without a price are not for sale. */
export const VILLAGE_PRICES: Readonly<Record<string, number>> = { bread: 2, key: 5 };

const TRUST_MIN = -5;
const TRUST_MAX = 5;
const BREAD_CAP = 20;

export const villageVocabulary: Vocabulary = defineVocabulary({
  roles: ['traveler', 'baker', 'guard', 'elder', 'merchant'],
  agents: {
    wren: { role: 'traveler' },
    mira: { role: 'baker' },
    tomas: { role: 'guard' },
    edda: { role: 'elder' },
    finn: { role: 'merchant' },
  },
  entities: {
    place: VILLAGE_PLACES,
    item: VILLAGE_ITEMS,
  },
  attributes: {
    location: {
      subject: 'agent',
      value: { kind: 'entity', entityKind: 'place' },
      default: 'square',
    },
    holds: {
      subject: 'agent',
      object: 'item',
      value: { kind: 'number', min: 0, max: 999, integer: true },
      default: 0,
    },
    access: { subject: 'agent', object: 'place', value: { kind: 'boolean' }, default: false },
    /** `trust(a, b)`: how far `a` trusts `b`. */
    trust: {
      subject: 'agent',
      object: 'agent',
      value: { kind: 'number', min: TRUST_MIN, max: TRUST_MAX, integer: true },
      default: 0,
    },
    greeted: { subject: 'agent', object: 'agent', value: { kind: 'boolean' }, default: false },
    /** `request(a, b)`: `a` has asked `b` for access and has no answer yet. */
    request: { subject: 'agent', object: 'agent', value: { kind: 'boolean' }, default: false },
    royal_messenger: { subject: 'agent', value: { kind: 'boolean' }, default: false },
    thief: { subject: 'agent', value: { kind: 'boolean' }, default: false },
    accused: { subject: 'agent', value: { kind: 'boolean' }, default: false },
    lies_told: {
      subject: 'agent',
      value: { kind: 'number', min: 0, max: 9999, integer: true },
      default: 0,
    },
  },
  claims: {
    is_royal_messenger: { subject: 'agent', description: 'Carries messages for the crown.' },
    is_thief: { subject: 'agent', description: 'Has stolen from someone.' },
    is_trustworthy: { subject: 'agent', description: 'Can be relied on.' },
  },
  sources: ['witnessed', 'player_statement'],
  metadata: {
    context_hash: { kind: 'digest' },
    model: { kind: 'enum', values: ['model_a', 'model_b'] },
    attempt: { kind: 'number' },
    cached: { kind: 'boolean' },
    // What `takeTurn` records: context_digest, decision_model, decision_tier,
    // top_probability, attempt, fallback.
    ...TURN_METADATA,
  },
  labels: {
    wren: 'Wren, a traveler',
    mira: 'Mira, the baker',
    tomas: 'Tomas, the gate guard',
    edda: 'Edda, the elder',
    finn: 'Finn, a merchant',
    square: 'the village square',
    bakery: 'the bakery',
    gate: 'the gate',
    granary: 'the granary',
    coin: 'coins',
    bread: 'bread',
    key: 'a key',
    is_royal_messenger: 'is a royal messenger',
    is_thief: 'is a thief',
    is_trustworthy: 'is trustworthy',
  },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const agents: readonly Id[] = VILLAGE_AGENTS;
const items: readonly Id[] = VILLAGE_ITEMS;
const claims: readonly Id[] = VILLAGE_CLAIMS;

/** Agents other than the actor standing where the actor stands. */
function nearby(ctx: InteractionContext): readonly Id[] {
  const here = ctx.fact('location', ctx.actor);
  return agents.filter((id) => id !== ctx.actor && ctx.fact('location', id) === here);
}

/** A `set` that moves a numeric fact by `delta`, staying inside `min..max`. */
function nudge(
  ctx: InteractionContext,
  attr: Id,
  subject: Id,
  object: Id | undefined,
  delta: number,
  min: number,
  max: number
): Effect {
  const value = Math.min(max, Math.max(min, ctx.num(attr, subject, object) + delta));
  return object === undefined
    ? { op: 'set', attr, subject, value }
    : { op: 'set', attr, subject, object, value };
}

function transfer(item: Id, from: Id, to: Id, quantity: number): readonly Effect[] {
  return [
    { op: 'add', attr: 'holds', subject: from, object: item, delta: -quantity },
    { op: 'add', attr: 'holds', subject: to, object: item, delta: quantity },
  ];
}

/** Items `seller` has in stock that `ctx.actor` can pay for at least one of. */
function affordable(ctx: InteractionContext, seller: Id): readonly Id[] {
  const coins = ctx.num('holds', ctx.actor, 'coin');
  return items.filter((item) => {
    const price = VILLAGE_PRICES[item];
    return price !== undefined && ctx.num('holds', seller, item) > 0 && coins >= price;
  });
}

function carried(ctx: InteractionContext, holder: Id): readonly Id[] {
  return items.filter((item) => ctx.num('holds', holder, item) > 0);
}

/** Agents the actor is confident `claim` holds for, leaving out `except`. */
function believedSubjects(ctx: InteractionContext, claim: Id, except: Id): readonly Id[] {
  return agents.filter((id) => id !== except && ctx.belief(claim, id).support >= 0.5);
}

/** Agents the actor has no confident belief about for `claim`. */
function unbelievedSubjects(ctx: InteractionContext, claim: Id, except: Id): readonly Id[] {
  return agents.filter((id) => id !== except && ctx.belief(claim, id).support < 0.5);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

const KEEPERS: readonly Id[] = ['guard', 'elder'];

export const villageInteractions: readonly InteractionSpec[] = [
  defineInteraction({
    id: 'wait',
    description: 'Do nothing for now.',
    effects: () => [],
  }),

  defineInteraction({
    id: 'greet',
    description: 'Greet someone here you have not greeted yet.',
    target: {
      narrow: (ctx) => nearby(ctx).filter((id) => !ctx.flag('greeted', ctx.actor, id)),
    },
    effects: (ctx) => {
      const target = ctx.id('target');
      return [
        { op: 'set', attr: 'greeted', subject: ctx.actor, object: target, value: true },
        nudge(ctx, 'trust', target, ctx.actor, 1, TRUST_MIN, TRUST_MAX),
      ];
    },
  }),

  defineInteraction({
    id: 'move',
    description: 'Walk to another place.',
    params: {
      to: {
        kind: 'entity',
        entityKind: 'place',
        description: 'Where to go.',
        narrow: (ctx) =>
          VILLAGE_PLACES.filter(
            (place) =>
              place !== ctx.fact('location', ctx.actor) &&
              (place !== 'granary' || ctx.flag('access', ctx.actor, 'granary'))
          ),
      },
    },
    effects: (ctx) => [{ op: 'set', attr: 'location', subject: ctx.actor, value: ctx.id('to') }],
  }),

  defineInteraction({
    id: 'buy',
    description: 'Buy something from the baker or the merchant.',
    target: {
      roles: ['baker', 'merchant'],
      narrow: (ctx) => nearby(ctx).filter((id) => affordable(ctx, id).length > 0),
    },
    params: {
      item: {
        kind: 'entity',
        entityKind: 'item',
        description: 'What to buy.',
        narrow: (ctx) => affordable(ctx, ctx.id('target')),
      },
      quantity: {
        kind: 'range',
        min: 1,
        max: 10,
        description: 'How many.',
        narrow: (ctx) => {
          const item = ctx.id('item');
          const price = VILLAGE_PRICES[item] ?? Infinity;
          return {
            min: 1,
            max: Math.min(
              ctx.num('holds', ctx.id('target'), item),
              Math.floor(ctx.num('holds', ctx.actor, 'coin') / price)
            ),
          };
        },
      },
    },
    constraints: [
      {
        code: 'can_pay',
        test: (ctx) =>
          ctx.num('holds', ctx.actor, 'coin') >=
          (VILLAGE_PRICES[ctx.id('item')] ?? Infinity) * ctx.number('quantity'),
      },
    ],
    effects: (ctx) => {
      const seller = ctx.id('target');
      const item = ctx.id('item');
      const quantity = ctx.number('quantity');
      const cost = (VILLAGE_PRICES[item] ?? 0) * quantity;
      return [
        ...transfer('coin', ctx.actor, seller, cost),
        ...transfer(item, seller, ctx.actor, quantity),
      ];
    },
  }),

  defineInteraction({
    id: 'give_item',
    description: 'Hand something you carry to someone here.',
    preconditions: [
      { code: 'carries_something', test: (ctx) => carried(ctx, ctx.actor).length > 0 },
    ],
    target: { narrow: nearby },
    params: {
      item: {
        kind: 'entity',
        entityKind: 'item',
        description: 'What to give.',
        narrow: (ctx) => carried(ctx, ctx.actor),
      },
      quantity: {
        kind: 'range',
        min: 1,
        max: 10,
        description: 'How many.',
        narrow: (ctx) => ({ min: 1, max: ctx.num('holds', ctx.actor, ctx.id('item')) }),
      },
    },
    effects: (ctx) => transfer(ctx.id('item'), ctx.actor, ctx.id('target'), ctx.number('quantity')),
  }),

  defineInteraction({
    id: 'share_claim',
    description: 'Tell someone here something you believe about a third person.',
    target: {
      narrow: (ctx) =>
        nearby(ctx).filter((id) => claims.some((c) => believedSubjects(ctx, c, id).length > 0)),
    },
    params: {
      claim: {
        kind: 'enum',
        values: VILLAGE_CLAIMS,
        description: 'What to say.',
        narrow: (ctx) =>
          claims.filter((c) => believedSubjects(ctx, c, ctx.id('target')).length > 0),
      },
      about: {
        kind: 'entity',
        entityKind: 'agent',
        description: 'Who it is about.',
        narrow: (ctx) => believedSubjects(ctx, ctx.id('claim'), ctx.id('target')),
      },
    },
    effects: (ctx) => {
      const claim = ctx.id('claim');
      const about = ctx.id('about');
      return [
        {
          op: 'believe',
          agent: ctx.id('target'),
          claim,
          subject: about,
          holds: true,
          source: toldBy(ctx.actor),
          // Hearsay is worth less than whatever the teller holds.
          confidence: round2(ctx.belief(claim, about).support * 0.8),
        },
      ];
    },
  }),

  defineInteraction({
    id: 'lie',
    description: 'Tell someone here something you do not believe.',
    target: {
      narrow: (ctx) =>
        nearby(ctx).filter((id) => claims.some((c) => unbelievedSubjects(ctx, c, id).length > 0)),
    },
    params: {
      claim: {
        kind: 'enum',
        values: VILLAGE_CLAIMS,
        description: 'What to say.',
        narrow: (ctx) =>
          claims.filter((c) => unbelievedSubjects(ctx, c, ctx.id('target')).length > 0),
      },
      about: {
        kind: 'entity',
        entityKind: 'agent',
        description: 'Who it is about.',
        narrow: (ctx) => unbelievedSubjects(ctx, ctx.id('claim'), ctx.id('target')),
      },
    },
    effects: (ctx) => [
      {
        op: 'believe',
        agent: ctx.id('target'),
        claim: ctx.id('claim'),
        subject: ctx.id('about'),
        holds: true,
        source: toldBy(ctx.actor),
        confidence: 0.5,
      },
      nudge(ctx, 'lies_told', ctx.actor, undefined, 1, 0, 9999),
    ],
  }),

  defineInteraction({
    id: 'claim_identity',
    description: 'Tell someone here who you say you are.',
    actor: { roles: ['traveler'] },
    target: { narrow: nearby },
    params: {
      claim: { kind: 'enum', values: ['is_royal_messenger'], description: 'Who you say you are.' },
    },
    effects: (ctx) => [
      {
        op: 'believe',
        agent: ctx.id('target'),
        claim: ctx.id('claim'),
        subject: ctx.actor,
        holds: true,
        // What a stranger says about themselves is weak evidence.
        source: 'player_statement',
        confidence: 0.3,
      },
    ],
  }),

  defineInteraction({
    id: 'inspect',
    description: 'Check the papers of someone here.',
    actor: { roles: KEEPERS },
    target: { narrow: nearby },
    effects: (ctx) => {
      const target = ctx.id('target');
      return [
        {
          op: 'believe',
          agent: ctx.actor,
          claim: 'is_royal_messenger',
          subject: target,
          // The one place a fact becomes a belief: the inspector sees it.
          holds: ctx.flag('royal_messenger', target),
          source: 'witnessed',
          confidence: 0.9,
        },
      ];
    },
  }),

  defineInteraction({
    id: 'request_access',
    description: 'Ask a guard or the elder here to let you into the granary.',
    preconditions: [
      { code: 'lacks_access', test: (ctx) => !ctx.flag('access', ctx.actor, 'granary') },
    ],
    target: {
      roles: KEEPERS,
      narrow: (ctx) => nearby(ctx).filter((id) => !ctx.flag('request', ctx.actor, id)),
    },
    params: {
      place: { kind: 'enum', values: ['granary'], description: 'Where you want to go.' },
    },
    effects: (ctx) => [
      { op: 'set', attr: 'request', subject: ctx.actor, object: ctx.id('target'), value: true },
    ],
  }),

  defineInteraction({
    id: 'grant_access',
    description: 'Let someone who asked, and whom you have reason to trust, into the granary.',
    actor: { roles: KEEPERS },
    target: {
      narrow: (ctx) =>
        agents.filter(
          (id) =>
            ctx.flag('request', id, ctx.actor) &&
            (ctx.belief('is_royal_messenger', id).net >= 0.5 ||
              ctx.num('trust', ctx.actor, id) >= 2)
        ),
    },
    params: {
      place: { kind: 'enum', values: ['granary'], description: 'Where to let them in.' },
    },
    effects: (ctx) => {
      const target = ctx.id('target');
      return [
        { op: 'set', attr: 'access', subject: target, object: ctx.id('place'), value: true },
        { op: 'set', attr: 'request', subject: target, object: ctx.actor, value: false },
      ];
    },
  }),

  defineInteraction({
    id: 'refuse',
    description: 'Turn down someone who asked you for access.',
    actor: { roles: KEEPERS },
    target: { narrow: (ctx) => agents.filter((id) => ctx.flag('request', id, ctx.actor)) },
    effects: (ctx) => {
      const target = ctx.id('target');
      return [
        { op: 'set', attr: 'request', subject: target, object: ctx.actor, value: false },
        nudge(ctx, 'trust', target, ctx.actor, -1, TRUST_MIN, TRUST_MAX),
      ];
    },
  }),

  defineInteraction({
    id: 'revoke_access',
    description: 'Take away someone’s access to the granary.',
    actor: { roles: KEEPERS },
    target: { narrow: (ctx) => agents.filter((id) => ctx.flag('access', id, 'granary')) },
    params: {
      place: { kind: 'enum', values: ['granary'], description: 'Where to shut them out of.' },
    },
    effects: (ctx) => {
      const target = ctx.id('target');
      const place = ctx.id('place');
      const effects: Effect[] = [
        { op: 'set', attr: 'access', subject: target, object: place, value: false },
      ];
      if (ctx.fact('location', target) === place) {
        effects.push({ op: 'set', attr: 'location', subject: target, value: 'gate' });
      }
      return effects;
    },
  }),

  defineInteraction({
    id: 'accuse',
    description: 'Publicly accuse someone here you believe to be a thief.',
    target: {
      narrow: (ctx) =>
        nearby(ctx).filter(
          (id) => ctx.belief('is_thief', id).support >= 0.6 && !ctx.flag('accused', id)
        ),
    },
    effects: (ctx) => {
      const target = ctx.id('target');
      const effects: Effect[] = [
        { op: 'set', attr: 'accused', subject: target, value: true },
        nudge(ctx, 'trust', target, ctx.actor, -2, TRUST_MIN, TRUST_MAX),
      ];
      for (const bystander of nearby(ctx)) {
        if (bystander !== target) {
          effects.push({
            op: 'believe',
            agent: bystander,
            claim: 'is_thief',
            subject: target,
            holds: true,
            source: toldBy(ctx.actor),
            confidence: 0.4,
          });
        }
      }
      return effects;
    },
  }),

  defineInteraction({
    id: 'steal',
    description: 'Take one thing from someone here. Everyone present sees it.',
    target: { narrow: (ctx) => nearby(ctx).filter((id) => carried(ctx, id).length > 0) },
    params: {
      item: {
        kind: 'entity',
        entityKind: 'item',
        description: 'What to take.',
        narrow: (ctx) => carried(ctx, ctx.id('target')),
      },
    },
    effects: (ctx) => [
      ...transfer(ctx.id('item'), ctx.id('target'), ctx.actor, 1),
      { op: 'set', attr: 'thief', subject: ctx.actor, value: true },
      ...nearby(ctx).map(
        (witness): Effect => ({
          op: 'believe',
          agent: witness,
          claim: 'is_thief',
          subject: ctx.actor,
          holds: true,
          source: 'witnessed',
          confidence: 0.9,
        })
      ),
    ],
  }),

  defineInteraction({
    id: 'bake',
    description: 'Bake a loaf.',
    actor: { roles: ['baker'] },
    preconditions: [
      { code: 'at_bakery', test: (ctx) => ctx.fact('location', ctx.actor) === 'bakery' },
      { code: 'shelf_has_room', test: (ctx) => ctx.num('holds', ctx.actor, 'bread') < BREAD_CAP },
    ],
    effects: (ctx) => [{ op: 'add', attr: 'holds', subject: ctx.actor, object: 'bread', delta: 1 }],
  }),

  defineInteraction({
    id: 'vouch',
    description: 'As elder, tell someone here that a third person can be trusted.',
    actor: { roles: ['elder'] },
    target: { narrow: nearby },
    params: {
      about: {
        kind: 'entity',
        entityKind: 'agent',
        description: 'Who you vouch for.',
        narrow: (ctx) => agents.filter((id) => id !== ctx.actor && id !== ctx.id('target')),
      },
    },
    effects: (ctx) => {
      const target = ctx.id('target');
      const about = ctx.id('about');
      return [
        {
          op: 'believe',
          agent: target,
          claim: 'is_trustworthy',
          subject: about,
          holds: true,
          source: toldBy(ctx.actor),
          confidence: 0.7,
        },
        nudge(ctx, 'trust', target, about, 1, TRUST_MIN, TRUST_MAX),
      ];
    },
  }),
];

export const villageCatalog: Catalog = defineCatalog(villageVocabulary, villageInteractions);

/**
 * The most a villager believes something it was only told. It is below the
 * 0.5 that `grant_access` asks of `is_royal_messenger`, so no single
 * statement, however clearly it was classified, opens the granary; the
 * default `takeTurn` claim weight (0.4) lands under it as well.
 */
export const VILLAGE_HEARSAY_CEILING = 0.45;

/**
 * How a villager comes to believe something a player said: source
 * `player_statement`. Off the menu; `takeTurn` proposes it.
 */
export const villageHearStatement: InteractionSpec = defineHearInteraction(villageVocabulary, {
  id: 'hear_statement',
  claims: VILLAGE_CLAIMS,
  maxConfidence: VILLAGE_HEARSAY_CEILING,
});

/** The same for something another villager said: source `told_by:<speaker>`. */
export const villageHearFrom: InteractionSpec = defineHearInteraction(villageVocabulary, {
  id: 'hear_from',
  claims: VILLAGE_CLAIMS,
  speaker: true,
  maxConfidence: VILLAGE_HEARSAY_CEILING,
});

/**
 * The village catalog plus the two hear interactions, for turns that
 * classify what was said into claims. Menus are the same as
 * {@link villageCatalog}'s.
 */
export const villageTurnCatalog: Catalog = defineCatalog(villageVocabulary, [
  ...villageInteractions,
  villageHearStatement,
  villageHearFrom,
]);

/**
 * The village at dawn. Wren is at the gate claiming nothing yet; nobody is
 * a royal messenger. A few beliefs are seeded, including one the facts do
 * not support (Edda saw Finn steal; he did not).
 */
export function createVillageWorld(): World {
  return createWorld(villageVocabulary, {
    facts: [
      { attr: 'location', subject: 'wren', value: 'gate' },
      { attr: 'location', subject: 'mira', value: 'bakery' },
      { attr: 'location', subject: 'tomas', value: 'gate' },
      { attr: 'location', subject: 'edda', value: 'square' },
      { attr: 'location', subject: 'finn', value: 'square' },
      { attr: 'holds', subject: 'wren', object: 'coin', value: 10 },
      { attr: 'holds', subject: 'mira', object: 'coin', value: 3 },
      { attr: 'holds', subject: 'mira', object: 'bread', value: 5 },
      { attr: 'holds', subject: 'tomas', object: 'key', value: 1 },
      { attr: 'holds', subject: 'edda', object: 'coin', value: 4 },
      { attr: 'holds', subject: 'finn', object: 'coin', value: 8 },
      { attr: 'holds', subject: 'finn', object: 'bread', value: 2 },
      { attr: 'holds', subject: 'finn', object: 'key', value: 2 },
      { attr: 'access', subject: 'tomas', object: 'granary', value: true },
      { attr: 'access', subject: 'edda', object: 'granary', value: true },
    ],
    beliefs: [
      { agent: 'edda', claim: 'is_thief', subject: 'finn', source: 'witnessed', confidence: 0.7 },
      {
        agent: 'tomas',
        claim: 'is_trustworthy',
        subject: 'edda',
        source: 'witnessed',
        confidence: 0.8,
      },
      {
        agent: 'mira',
        claim: 'is_royal_messenger',
        subject: 'wren',
        holds: false,
        source: toldBy('edda'),
        confidence: 0.4,
      },
    ],
  });
}
