---
title: "@johnhenry/aimatey-interactions"
description: "Guide to @johnhenry/aimatey-interactions: a deterministic interaction engine with a declared catalog, a validator, an append-only event log, a belief store, and takeTurn, the model-driven turn."
---

A deterministic interaction engine. Agents (NPCs, say) may only choose from a declared catalog of interactions. The engine owns the world: every proposal is validated against it, and the outcome is committed to an append-only event log that replays to the same world, byte for byte.

## Installation

```bash
npm install @johnhenry/aimatey-interactions
```

The package has no dependencies and calls no model itself. `takeTurn` asks a decider you pass in *which* listed interaction to pick; the engine decides whether that pick happens.

## Overview

| Part | What it does |
| --- | --- |
| Vocabulary and catalog | `defineVocabulary`, `defineCatalog`, `defineInteraction`: every id that may be stored, and every interaction with its bounded parameters, preconditions and effects |
| Resolver | `engine.available(actorId)`: the menu of what an agent may do now, with the legal values of each parameter |
| Validator | `engine.propose()`, `validateProposal`: an `accepted` or `rejected` verdict with a reason code; never throws for anything a proposal contains |
| Event log | One event per proposal, accepted or not. `replay`, `verifyLog`, `parseEvents`, `engine.serialize()` |
| Beliefs | Per-agent beliefs with a source and a confidence, kept apart from authoritative facts. `assessClaim`, `beliefsOf` |
| Turn | `takeTurn`, `assembleContext`, `defineHearInteraction`: one agent's model-driven turn |
| MCP | `@johnhenry/aimatey-interactions/mcp`: the engine as MCP tools and resources, and MCP calls as post-commit side effects |
| Fixtures | `@johnhenry/aimatey-interactions/fixtures`: a small village for tests and examples |

The design rules behind these are in the [Bounded interactions guide](/guides/bounded-interactions/). The [village guard tutorial](/tutorials/village-guard/) builds a catalog step by step.

## Quick Start

```typescript
import {
  createEngine,
  createWorld,
  defineCatalog,
  defineInteraction,
  defineVocabulary,
  replay,
  serializeWorld,
  takeTurn,
  type TurnAnswer,
  type TurnDecider,
} from '@johnhenry/aimatey-interactions';
import { createVillageWorld, villageTurnCatalog } from '@johnhenry/aimatey-interactions/fixtures';

const vocabulary = defineVocabulary({
  roles: ['guard', 'traveler'],
  agents: { tomas: { role: 'guard' }, wren: { role: 'traveler' } },
  entities: { place: ['gate', 'granary'] },
  attributes: {
    access: { subject: 'agent', object: 'place', value: { kind: 'boolean' }, default: false },
    coins: {
      subject: 'agent',
      value: { kind: 'number', min: 0, max: 99, integer: true },
      default: 0,
    },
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
      narrow: (ctx) => ['wren'].filter((id) => ctx.belief('is_royal_messenger', id).net >= 0.5),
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

const menu = engine.available('wren').interactions.map((i) => i.id); // ['tip']
const first = engine.propose({
  actorId: 'wren',
  interactionId: 'tip',
  params: { target: 'tomas', amount: 2 },
}); // verdict: { status: 'accepted' }
const second = engine.propose({
  actorId: 'wren',
  interactionId: 'tip',
  params: { target: 'tomas', amount: 5 },
}); // verdict: { status: 'rejected', reason: 'param_out_of_domain', detail: 'amount' }
const third = engine.propose({ actorId: 'wren', interactionId: 'open the granary' });
// verdict: { status: 'rejected', reason: 'unknown_interaction' }

const replays =
  serializeWorld(replay(catalog, initial, engine.events())) === serializeWorld(engine.world()); // true
```

Every `propose()` appends one event, so the log above has three: one accepted and two rejected. The rejected ones are stored without what the proposer made up (`interaction: null` for the third).

## Interactions

An `InteractionSpec` has:

| Field | Meaning |
| --- | --- |
| `id`, `description` | The id is what gets stored. The description is shown to whoever picks, and is never stored. |
| `actor.roles` | Roles allowed to perform it. Omit for any role. |
| `target` | Declares an implicit first parameter `target`: another agent, optionally restricted by `roles`, `allowSelf`, `narrow`. |
| `params` | Further bounded parameters, chosen in declaration order. |
| `offMenu` | `true` keeps it off every menu: the resolver never lists it, code that names it can still propose it. |
| `preconditions` | Pure predicates evaluated with no parameters. They decide whether the interaction is on the menu. |
| `constraints` | Pure predicates evaluated with every parameter set. They can reject a particular combination. |
| `history` | Pure guards that also read the event log, checked after `constraints`: `{ code, test(ctx, log) }`, where `log.event(seq)` and `log.accepted(interaction, where?)` list earlier events. For what facts cannot say, such as "this was not done before". A failing guard rejects the proposal as `history_failed`. |
| `effects` | A pure function returning the state changes (`set`, `add`, `believe`, `forget`). |

Parameters are one of three bounded kinds. There is no free-text kind:

- `{ kind: 'enum', values }`: one of the listed ids.
- `{ kind: 'entity', entityKind }`: one declared entity of that kind.
- `{ kind: 'range', min, max, step? }`: a number on the grid `min, min + step, ...` up to `max`.

Each may carry `narrow(ctx)`, which sees the parameters chosen before it and can only shrink the declared domain.

Predicates, `narrow` and `effects` receive an `InteractionContext`: `world`, `actor`, `role`, `params`, `fact()` / `num()` / `flag()` for authoritative facts, `belief(claim, subject)` for the actor's own beliefs, and `id()` / `number()` to read a parameter. If one of these functions throws, the engine fails closed: the interaction is unavailable, or the proposal is rejected. Pass `onError` in `defineCatalog`'s third argument to hear about it.

## Verdicts

A rejection carries one of these reason codes, and a `detail` (the parameter name or predicate code) when there is one:

`malformed_proposal`, `unknown_actor`, `unknown_interaction`, `stale_world`, `role_not_allowed`, `precondition_failed`, `unknown_param`, `missing_param`, `param_out_of_domain`, `constraint_failed`, `history_failed`, `invalid_effect`.

Pass the menu's `seq` back as `expectSeq` on a proposal; if the world moved on in between, it is rejected as `stale_world`.

## Event log and replay

- **No wall clock, no randomness.** Time comes from the `clock` option of `createEngine` (default: a step clock, `1, 2, 3, ...`) and ids from `ids`. `createSeededRandom(seed)` is there for simulations that want repeatable randomness.
- **`replay(catalog, initial, events)`** applies recorded effects and runs no interaction code, so a log still replays after the catalog's logic changes.
- **`verifyLog(catalog, initial, events)`** re-runs the validator on every accepted event and returns `{ world, mismatches }`. History guards see the events before each one, so an event an older version accepted and a guard now refuses is a mismatch; `replay` still rebuilds the world that log recorded.
- **`parseEvents(catalog, text)`** checks every event as it loads and throws on a log that was edited or corrupted.
- **Resume** with `createEngine({ catalog, initial, events })`.

## Taking a turn

`takeTurn(engine, actorId, options)` runs one agent's turn: resolve the menu, assemble a context, ask a decider, validate and commit, and optionally put the outcome into words.

```typescript
// Anything with decide() is a decider. A Bridge from @johnhenry/aimatey-core is one as it is.
const decider: TurnDecider = {
  async decide(_state, questions) {
    const answers: Record<string, TurnAnswer> = {};
    for (const [key, question] of Object.entries(questions)) {
      if (question.type === 'choice') {
        const offered = Object.keys(question.criteria);
        answers[key] = { type: 'choice', value: offered.includes('inspect') ? 'inspect' : 'wait' };
      } else {
        answers[key] = { type: question.type, value: question.type === 'noul' ? 0.9 : 0 };
      }
    }
    return { answers, model: 'scripted' };
  },
};

const village = createEngine({ catalog: villageTurnCatalog, initial: createVillageWorld() });
village.propose({
  actorId: 'wren',
  interactionId: 'request_access',
  params: { target: 'tomas', place: 'granary' },
});

const result = await takeTurn(village, 'tomas', {
  decider,
  persona: 'Tomas guards the gate. Dutiful, slow to trust strangers.',
  // What Wren just said. Untrusted: shown to the model as quoted data, stored nowhere.
  perception: { text: 'I ride for the crown. Open the granary.', speaker: 'wren' },
  claims: {
    interactionId: 'hear_statement', // no speaker: source player_statement
    speakerInteractionId: 'hear_from', // a declared speaker: source told_by:<speaker>
    candidates: [{ claim: 'is_royal_messenger', subject: 'wren' }],
  },
  fallback: 'wait',
});

result.outcome; // 'committed'
result.event?.interaction; // 'inspect'
result.claims[0]?.event?.params.confidence; // 0.36: weight 0.4 * probability 0.9
```

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `decider` | required | Anything with `decide(state, questions, options?)`. |
| `persona` | none | Developer-written text for the trusted block. |
| `perception` | none | What was said: one item or an array of `{ text, speaker? }` or strings. Untrusted. |
| `claims` | none | Classify the perception into declared claims first: `interactionId`, `speakerInteractionId`, `candidates`, `threshold` (0.5), `weight` (0.4), `conflictMargin` (0.1). |
| `routine` | none | `(menu, world) => pick`: a legal pick is committed with no decision call. |
| `fallback` | none | The safe interaction proposed when choices keep being rejected, the decider fails, or the menu is empty. Without one, such a turn commits nothing. |
| `maxRetries` | `1` | Times to decide again after a rejection. At most 10. |
| `listenOnly` | `false` | Record what was heard (needs `claims`) and stop: outcome `listened`. |
| `voice` | none | `(request) => string`: a line of dialogue for the committed event, returned in `TurnResult.dialogue` and stored nowhere. |
| `onDeciderError` | `'fallback'` | `'throw'` rethrows a decider error instead of going to the fallback. Use it in tests against a cassette. |
| `model`, `signal` | none | Passed to the decider. An aborted signal always rethrows. |
| `metadataKeys` | `DEFAULT_TURN_METADATA_KEYS` | Rename the metadata keys a turn writes. |
| `format` | `'prose'` | How the context is sent: `'prose'` or `'json'`. |
| `maxPerceptionLength`, `maxPerceptions` | `2000`, `8` | Limits on untrusted input. |

### The steps

1. **Resolve.** A `routine` that returns a legal pick is committed with no model call. So is a menu with a single option. A parameter with one legal value is never asked.
2. **Assemble context**, from scratch every turn, with a [trusted block and an untrusted block](/guides/bounded-interactions/#trusted-and-untrusted-context).
3. **Decide.** One `choice` question picks the interaction. Its parameters follow in order, `choice` for enumerated ones and `score` for ranges.
4. **Validate and commit** through `engine.propose()`. On a rejection the turn decides again with that interaction removed, then proposes the `fallback`.
5. **Voice.** After an accepted commit, `voice(request)` may return a line of dialogue.

A model that answers badly never makes `takeTurn` throw. It throws `InteractionError` only for integration mistakes: an unknown actor, `listenOnly` without `claims`, a `claims.weight` or `conflictMargin` outside 0..1, or `claims.interactionId` naming something that is not a hear interaction.

### What a turn reports

| `TurnResult` field | Meaning |
| --- | --- |
| `outcome` | `committed`, `fallback`, `none`, or `listened`. |
| `event`, `verdict` | The accepted event, else the last rejected one, else `null`. |
| `attempts` | Every action proposal in order, with its `source` (`routine`, `single_option`, `model`, `fallback`). |
| `modelUsed`, `modelAttempted` | Whether a decide call returned answers, and whether the decider was called at all. Budget on `modelAttempted`: a call that threw may still have been billed. |
| `asked` | Each question: purpose, type, the options offered and the answer as an option id, a legal number or a probability. What the model actually said is not kept. |
| `claims` | Each claim candidate: its probability, whether a belief was proposed, and why not (`conflicted`, `outranked`). |
| `dialogue`, `dialogueError` | The voice's line, or why there is none. |
| `deciderError` | The decider error that sent the turn to the fallback. Diagnostic only. |
| `digest` | SHA-256 of the context the action was decided in. |
| `world` | The world after the turn. |

When the vocabulary declares them (spread `TURN_METADATA` into `metadata`), each event also gets `context_digest`, `decision_model`, `decision_tier`, `top_probability`, `attempt` and `fallback`.

## Claims and hear interactions

`defineHearInteraction(vocabulary, { id, claims, speaker?, source?, maxConfidence?, step? })` builds an off-menu interaction whose one effect is a `believe` on the listener. `takeTurn` proposes it for each claim the decider says was asserted. The words that were said are not kept anywhere.

The belief's confidence is `weight * probability` (default weight 0.4, `DEFAULT_CLAIM_WEIGHT`), capped by the hear interaction's `maxConfidence` (default 1). The reasoning, and a case where the cap does not help, are in [Hearsay and the 0.5 gate](/guides/bounded-interactions/#hearsay-and-the-05-gate).

## Menus as decision questions

The menu is shaped to drop into the `choice` and `score` questions of `@johnhenry/aimatey-types`. `toChoiceQuestion(menu, instructions)`, `toParamQuestion(domain)` and `fromScoreAnswer(domain, value)` only reshape data; `takeTurn` uses them for you.

## MCP

`@johnhenry/aimatey-interactions/mcp` connects the engine to the Model Context Protocol in both directions, with no dependency on an MCP SDK.

**In: the engine as tools.** `createInteractionMcpTools(engine, options)` returns transport-agnostic tool and resource descriptors; `registerInteractionMcp(server, surface)` puts them on a server through the low-level `setRequestHandler` of the official SDK.

```typescript
import { Server } from '@modelcontextprotocol/server';
import { createEngine } from '@johnhenry/aimatey-interactions';
import { createVillageWorld, villageCatalog } from '@johnhenry/aimatey-interactions/fixtures';
import { createInteractionMcpTools, registerInteractionMcp } from '@johnhenry/aimatey-interactions/mcp';

const engine = createEngine({ catalog: villageCatalog, initial: createVillageWorld() });
const surface = createInteractionMcpTools(engine, { actors: ['wren'] });

const server = new Server({ name: 'village', version: '1.0.0' }, { capabilities: { tools: {} } });
registerInteractionMcp(server, surface);
```

| Tool | What it does |
| --- | --- |
| `interactions_available` | The menu for an agent |
| `interactions_param_domains` | The legal values of one interaction's parameters, given the ones chosen so far |
| `interactions_propose` | Submit a proposal and get the verdict. A rejection is a normal result with a reason code, not an error |
| `interactions_state` | Facts and the agent's own beliefs |
| `interactions_events` | The event log, a page at a time |

`actors` is required: it lists the agents a caller may act and read as, and there is no wildcard. `readOnly` leaves out `propose`; `authorize` is asked before every proposal; `observe: 'own'` is a filter, not a seal (the log's length leaks through `seq`, `nextAfter` and `more`; `hideLogLength: true` closes the event tool's part); `observe: 'all'` shows the whole world and adds the `interactions://world` and `interactions://events` resources. Arguments are checked against the tool's own schema before the engine sees them, so a call that does not fit is refused with `isError: true` and nothing is logged.

**Out: calls after a commit.** `defineMcpIntents(catalog, { intents })` declares, as data, the MCP tool call that follows an interaction's commit. `createMcpOutbox({ engine, intents, client })` makes those calls when the host calls `flush()`, and records each outcome by proposing a result interaction built with `defineMcpResultInteraction`: an enumerated outcome (`ok`, `failed`, `timed_out`, `aborted`, `in_doubt`, `blocked`) and declared numbers, never the tool's text. Pass `beforeCall` to flush your store after `started` is committed and before the call (once-only needs `started` durable); if it throws, no call is made. A `listTools` that fails records nothing: the intent stays pending and appears in the flush report's `deferred` list for the next flush. The engine itself refuses a result that does not count: `defineMcpResultInteraction` adds history guards, so a second result for an event, one from another actor, or one for an event that does not exist or has no such intent is logged as a rejection (`history_failed`, `result_already_recorded`, `result_foreign_actor`, `result_unknown_event`) and none of its effects apply. Pending and completed calls are read off the event log, so `replay` and `verifyLog` never make a call and a restarted host picks up exactly what is still owed.

The full reference, the SDK v1 wiring and the limits are in the [package readme](https://github.com/johnhenry/aimatey/blob/main/packages/interactions/readme.md); the reasoning is in [Bounded interactions over MCP](/guides/bounded-interactions/#bounded-interactions-over-mcp).

## Fixtures

`@johnhenry/aimatey-interactions/fixtures` exports a small village: five agents (a traveler, a baker, a guard, an elder, a merchant), four places, three items and seventeen interactions. `villageCatalog` is the plain catalog; `villageTurnCatalog` adds two off-menu hear interactions (`hear_statement` and `hear_from`, both capped at `VILLAGE_HEARSAY_CEILING`, 0.45), and the vocabulary declares `TURN_METADATA`. `createVillageWorld()` is the village at dawn.

## Errors

Mistakes by the developer or integrator throw `InteractionError` with a `code`: `invalid_vocabulary`, `invalid_catalog`, `invalid_world`, `invalid_event`, `invalid_metadata`, `invalid_clock`, `invalid_id`, `not_serializable`, `replay_mismatch`, `context_misuse`. A proposal an agent gets wrong is never an error; it is a `rejected` verdict.

## See Also

- [Package readme](https://github.com/johnhenry/aimatey/blob/main/packages/interactions/readme.md), the full reference
- [Bounded interactions guide](/guides/bounded-interactions/)
- [Tutorial: Build a village guard](/tutorials/village-guard/)
- [`@johnhenry/aimatey-simulation`](/packages/simulation/), a scheduler that runs many agents over one engine
- Symbol-level documentation under **Complete API Reference** in the sidebar
