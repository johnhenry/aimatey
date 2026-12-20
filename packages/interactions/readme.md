# @johnhenry/aimatey-interactions

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Faimatey-interactions.svg)](https://www.npmjs.com/package/@johnhenry/aimatey-interactions)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Faimatey-interactions.svg)](LICENSE)

> **Note:** New in the `@johnhenry` scope; there is no earlier unscoped name.

A deterministic interaction engine for the [aimatey](https://github.com/johnhenry/aimatey)
Universal AI Adapter System. Agents (NPCs, say) may only choose from a declared catalog of
interactions. The engine owns the world: every proposal is validated against it, and the outcome
is committed to an append-only event log that replays to the same world, byte for byte.

```bash
npm install @johnhenry/aimatey-interactions
```

This package calls no model and has no dependencies. It is the part that has to be right whatever
the model says: a later layer asks a model *which* listed interaction to pick, and this package
decides whether that pick happens.

## The flow

```
catalog + world ──▶ available(actor) ──▶ (something picks) ──▶ propose ──▶ validate ──▶ event log ──▶ world
                    menu of legal ids                           {actorId, interactionId, params}
```

1. **Declare** a vocabulary (every id that may ever be stored) and a catalog of interactions.
2. **Resolve**: `engine.available(actorId)` lists what that agent may do now, with the legal values
   of each parameter.
3. **Propose**: anything may submit `{ actorId, interactionId, params }`.
4. **Validate and commit**: `engine.propose()` returns an `accepted` or `rejected` verdict and
   appends an event either way. Accepted events carry the effects that were applied.
5. **Replay**: `replay(catalog, initialWorld, events)` rebuilds the same world.

## Quick start

```typescript
import {
  createEngine,
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  replay,
  serializeWorld,
} from '@johnhenry/aimatey-interactions';

const vocabulary = defineVocabulary({
  roles: ['guard', 'traveler'],
  agents: { tomas: { role: 'guard' }, wren: { role: 'traveler' } },
  entities: { place: ['gate', 'granary'] },
  attributes: {
    access: { subject: 'agent', object: 'place', value: { kind: 'boolean' }, default: false },
    coins: { subject: 'agent', value: { kind: 'number', min: 0, max: 99, integer: true }, default: 0 },
  },
  claims: { is_royal_messenger: { subject: 'agent' } },
});

const catalog = defineCatalog(vocabulary, [
  defineInteraction({
    id: 'grant_access',
    description: 'Let someone you believe is a royal messenger into the granary.',
    actor: { roles: ['guard'] },
    target: {
      // Gated on what the guard believes, not on what is true.
      narrow: (ctx) =>
        ['wren'].filter((id) => ctx.belief('is_royal_messenger', id).net >= 0.5),
    },
    effects: (ctx) => [
      { op: 'set', attr: 'access', subject: ctx.id('target'), object: 'granary', value: true },
    ],
  }),
  defineInteraction({
    id: 'tip',
    description: 'Give a few coins.',
    target: {},
    params: {
      amount: {
        kind: 'range',
        min: 1,
        max: 10,
        narrow: (ctx) => ({ min: 1, max: ctx.num('coins', ctx.actor) }),
      },
    },
    effects: (ctx) => [
      { op: 'add', attr: 'coins', subject: ctx.actor, delta: -ctx.number('amount') },
      { op: 'add', attr: 'coins', subject: ctx.id('target'), delta: ctx.number('amount') },
    ],
  }),
]);

const initial = createWorld(vocabulary, {
  facts: [{ attr: 'coins', subject: 'wren', value: 3 }],
});
const engine = createEngine({ catalog, initial });

engine.available('wren').interactions.map((i) => i.id); // ['tip']
engine.propose({ actorId: 'wren', interactionId: 'tip', params: { target: 'tomas', amount: 2 } });
//   verdict: { status: 'accepted' }
engine.propose({ actorId: 'wren', interactionId: 'tip', params: { target: 'tomas', amount: 5 } });
//   verdict: { status: 'rejected', reason: 'param_out_of_domain', detail: 'amount' }
engine.propose({ actorId: 'wren', interactionId: 'open the granary' });
//   verdict: { status: 'rejected', reason: 'unknown_interaction' }

serializeWorld(replay(catalog, initial, engine.events())) === serializeWorld(engine.world()); // true
```

## Interactions

An `InteractionSpec` has:

| Field | Meaning |
| --- | --- |
| `id`, `description` | The id is what gets stored. The description is shown to whoever picks, and is never stored. |
| `actor.roles` | Roles allowed to perform it. Omit for any role. |
| `target` | Declares an implicit first parameter `target`: another agent, optionally restricted by `roles`, `allowSelf`, `narrow`. |
| `params` | Further bounded parameters, chosen in declaration order. |
| `preconditions` | Pure predicates over the world and the actor's beliefs, evaluated with no parameters. They decide whether the interaction is on the menu. |
| `constraints` | Pure predicates evaluated with every parameter set. They can reject a particular combination. |
| `effects` | A pure function returning the state changes (`set`, `add`, `believe`, `forget`). |

Parameters are one of three bounded kinds. There is no free-text kind, and `defineCatalog` rejects
anything else:

- `{ kind: 'enum', values }`: one of the listed ids.
- `{ kind: 'entity', entityKind }`: one declared entity of that kind.
- `{ kind: 'range', min, max, step? }`: a number on the grid `min, min + step, ...` up to `max`.
  `step` must be at least `1e-9`. A proposed value within float noise of a grid point (`0.1 + 0.2`) is
  accepted and stored as the grid point (`0.3`).

Each may carry `narrow(ctx)`, which sees the parameters chosen before it and can only shrink the
declared domain (values it returns from outside the declaration are discarded).

Predicates, `narrow` and `effects` receive an `InteractionContext`: `world`, `actor`, `role`,
`params`, `fact()` / `num()` / `flag()` for authoritative facts, `belief(claim, subject)` for the
actor's own beliefs, and `id()` / `number()` to read a parameter. If one of these functions throws,
the engine fails closed: the interaction is unavailable, or the proposal is rejected.

## Resolver output

`engine.available(actorId)` (or the pure `resolveAvailable(catalog, world, actorId)`) returns a
`Menu`:

```typescript
interface Menu {
  actorId: string;
  seq: number; // world.seq the menu was computed at; send it back as `expectSeq`
  interactions: Array<{
    id: string; // option id
    label: string; // the interaction's description
    params: ParamDomain[]; // in choosing order
  }>;
}

type ParamDomain =
  | { name: string; kind: 'enum'; label: string; options: Array<{ id: string; label: string }>; final: boolean }
  | { name: string; kind: 'range'; label: string; min: number; max: number; step: number; final: boolean };
```

`final` is `true` when the domain is exact for the choices made so far. A parameter that follows
one not chosen yet is reported with its declared domain and `final: false`; call
`engine.paramDomains(actorId, interactionId, chosenSoFar)` after each choice to get the next exact
domain.

The validator has the last word. A listed interaction can still be rejected for a combination of
parameters that a `constraint` excludes; write exact `narrow` functions if you want every menu
pick to be accepted (the village fixture does, and its tests check it).

### As typed-decision questions

The menu is shaped to drop into the `choice` and `score` questions of
[`@johnhenry/aimatey-types`](../aimatey-types) (`IRDecisionQuestion`). These helpers only reshape
data; they do not call anything:

```typescript
import { toChoiceQuestion, toParamQuestion, fromScoreAnswer } from '@johnhenry/aimatey-interactions';

// On a fresh engine from the quick start, before the tips above (Wren has 3 coins).
const menu = engine.available('wren');
toChoiceQuestion(menu, 'What does Wren do?');
// { type: 'choice', instructions: 'What does Wren do?', criteria: { tip: 'Give a few coins.' } }

const [target, amount] = engine.paramDomains('wren', 'tip', { target: 'tomas' }) ?? [];
toParamQuestion(target); // { type: 'choice', instructions: 'target', criteria: { tomas: 'tomas' } }
toParamQuestion(amount); // { type: 'score', instructions: 'amount', criteria: ['1', '2', '3'] }

// A score answer is an index into the levels, possibly fractional.
if (amount.kind === 'range') fromScoreAnswer(amount, 1.4); // 2
```

A range with more than ten grid points is offered at ten evenly spread levels (`scoreLevels`).
`toParamQuestion` returns `null` when there is nothing to ask (an empty domain, or a range with one
legal value). There is no boolean question mapping yet, because there is no boolean parameter kind.

## Verdicts

`validateProposal(catalog, world, proposal)` is pure and never throws for anything a proposal
contains. A rejection carries one of these reason codes, and a `detail` (the parameter name or
predicate code) when there is one:

`malformed_proposal`, `unknown_actor`, `unknown_interaction`, `stale_world`, `role_not_allowed`,
`precondition_failed`, `unknown_param`, `missing_param`, `param_out_of_domain`,
`constraint_failed`, `invalid_effect`.

`invalid_effect` means the catalog's own effect function produced something that does not fit the
vocabulary or would push a number out of its attribute's range (a balance below zero, say). The
proposal is rejected and nothing is applied.

## Event log and replay

Every `propose()` appends one event:

```typescript
interface InteractionEvent {
  seq: number; // 1, 2, 3, ...
  id: string; // from the injected id source; default `evt_<seq>`
  at: number; // virtual time from the injected clock
  actor: string | null;
  interaction: string | null;
  params: Record<string, string | number>;
  verdict: { status: 'accepted' } | { status: 'rejected'; reason: RejectionReason; detail?: string };
  effects: Effect[]; // empty unless accepted
  meta?: Record<string, number | boolean | string>; // declared keys only
}
```

- **No wall clock, no randomness.** Time comes from `clock` (default: a step clock, `1, 2, 3, ...`);
  ids come from `ids`. The package never calls `Date.now()` or `Math.random()`.
  `createSeededRandom(seed)` is there for simulations that want repeatable randomness.
- **Replay applies recorded effects.** `replay(catalog, initial, events)` runs no interaction code,
  so a log still replays after the catalog's logic changes. `serializeWorld` and
  `engine.serialize()` use `stableStringify` (sorted keys, no whitespace), so equal state is equal
  bytes.
- **`verifyLog(catalog, initial, events)`** re-runs the validator on every accepted event and
  returns the sequence numbers whose recorded effects are not what the catalog produces.
- **`parseEvents(catalog, text)`** checks every event as it loads and throws on a log that was
  edited or corrupted, instead of loading part of it.
- **Resume** with `createEngine({ catalog, initial, events })`.
- **Stale decisions.** Pass the menu's `seq` back as `expectSeq`; if the world moved on, the
  proposal is rejected as `stale_world`.

## Beliefs are not facts

The world has two separate stores:

- `world.facts`: authoritative state, keyed `attr/subject` or `attr/subject/object`.
- `world.beliefs`: per agent, what that agent thinks:

```typescript
interface Belief {
  claim: string; // from the declared claim vocabulary
  subject: string; // a declared entity
  holds: boolean; // believes the claim is true, or believes it is false
  source: string; // 'witnessed' | 'player_statement' | 'told_by:<agentId>' | another declared source
  confidence: number; // 0..1
  at: number; // virtual time it was last written
}
```

Beliefs are stored one per source, so "the stranger said so" (0.3) and "I checked her papers and
she is not" (0.9) sit side by side. `assessClaim(world, agent, claim, subject)` (or `ctx.belief()`)
sums them up as `{ support, oppose, net, conflicted, beliefs }`. Nothing in the engine copies a
belief into a fact or a fact into a belief; only an interaction's declared effects do either.

## No free text is stored

The event log and the belief store hold ids, numbers, booleans and enumerated values. This is
enforced three ways:

- **Types.** `World`, `InteractionEvent`, `Belief` and `Effect` have no `unknown`, no nested
  free-form object and no text field.
- **Definitions.** Ids must match `[a-z][a-z0-9_]{0,47}`; parameter kinds are bounded.
- **Runtime.** `EventLog.append`, `parseEvents`, `replay`, `createWorld` and `createEngine` check
  every string against the vocabulary and catalog (`checkEvent`, `checkWorld`). A rejected
  proposal is logged without what the proposer made up: an unknown actor or interaction becomes
  `null`, and parameters that are not declared and in their declared domain are dropped.

Metadata follows the same rule. Callers may attach only keys declared in `vocabulary.metadata`,
each an `enum` (a model identifier is an enum of the identifiers you declare), a `number`, a
`boolean` or a `digest` (lower-case hex, 8 to 128 characters, for a context hash). Anything else
makes `propose()` throw `InteractionError` (`invalid_metadata`) before anything is logged.

Descriptions and labels live in the vocabulary and catalog, in code. They are used to build menus
and are never written to the log or the world.

## Fixtures

`@johnhenry/aimatey-interactions/fixtures` exports a small village for tests and examples: five
agents (a traveler, a baker, a guard, an elder, a merchant), four places, three items and
seventeen interactions (`greet`, `move`, `buy`, `give_item`, `share_claim`, `lie`,
`claim_identity`, `inspect`, `request_access`, `grant_access`, `refuse`, `revoke_access`,
`accuse`, `steal`, `bake`, `vouch`, `wait`).

```typescript
import { createEngine } from '@johnhenry/aimatey-interactions';
import { villageCatalog, createVillageWorld } from '@johnhenry/aimatey-interactions/fixtures';

const engine = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
```

## Errors

Mistakes by the developer or integrator throw `InteractionError` with a `code`:
`invalid_vocabulary`, `invalid_catalog`, `invalid_world`, `invalid_event`, `invalid_metadata`,
`invalid_clock`, `invalid_id`, `not_serializable`, `replay_mismatch`, `context_misuse`. A proposal
an agent gets wrong is never an error; it is a `rejected` verdict.

## Not in this package

Context assembly, the decide-validate-commit-voice turn that calls a model, a simulation scheduler
and adversarial scenarios are planned as separate work on top of this core.

## License

MIT
