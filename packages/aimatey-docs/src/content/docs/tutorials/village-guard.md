---
title: "Tutorial: Build a Village Guard"
description: "From an empty file to a working NPC turn: declare a catalog of interactions, run a scripted turn with no model, put a decision model behind it, record its answers to a cassette and replay them offline."
---

Build a gate guard who can be talked to but cannot be talked into anything the rules do not allow.

## What You'll Build

One file, `guard.ts`, with:

- a **catalog** of five interactions a guard and a traveler can perform, and one that records what the guard is told;
- a **scripted turn** that needs no model, including one where the "model" does whatever the traveler asks;
- the same turn decided by a **real decision model** through a `Bridge`;
- a **cassette**: the model's answers recorded to a JSON file, and the turn replayed from it with no key and no network.

The guard decides by picking from a menu. The engine checks the pick. Nothing a player types is ever stored.

## Time Required

**30 minutes**

## Prerequisites

- Node.js 26 or newer
- Basic TypeScript
- Optional: an OpenAI API key with access to the Decisions API, for the live step. Every step can also be run without one.

## Setup

```bash
mkdir village-guard && cd village-guard
npm init -y && npm pkg set type=module
npm install @johnhenry/aimatey-interactions @johnhenry/aimatey-core \
            @johnhenry/aimatey-frontend @johnhenry/aimatey-backend \
            @johnhenry/aimatey-testing @johnhenry/aimatey-types
npm install -D tsx typescript @types/node
```

`takeTurn` and the record/replay backend are recent. If an import below is missing from the version npm installs, work inside a clone of the repository instead: `git clone https://github.com/johnhenry/aimatey`, then `npm install && npm run build`, and put `guard.ts` in a new folder in the clone.

Every `typescript` block on this page goes into `guard.ts`, in the order shown.

## Step 1: Declare the vocabulary

The vocabulary lists every id that can ever be stored: roles, agents, places, the facts the world holds, and the claims an agent can believe.

```typescript
import { Bridge } from '@johnhenry/aimatey-core';
import { OpenAIFrontendAdapter } from '@johnhenry/aimatey-frontend';
import {
  TURN_METADATA,
  assessClaim,
  createEngine,
  createWorld,
  defineCatalog,
  defineHearInteraction,
  defineInteraction,
  defineVocabulary,
  getFact,
  replay,
  serializeWorld,
  takeTurn,
  verifyLog,
  type TurnAnswer,
  type TurnDecider,
  type TurnOptions,
} from '@johnhenry/aimatey-interactions';
import { createReplayBackend, type ReplayMode } from '@johnhenry/aimatey-testing/replay';
import { createFileReplayStore } from '@johnhenry/aimatey-testing/replay/file-store';
import type { BackendAdapter, IRDecisionAnswer } from '@johnhenry/aimatey-types';

const vocabulary = defineVocabulary({
  roles: ['guard', 'traveler'],
  agents: { tomas: { role: 'guard' }, wren: { role: 'traveler' } },
  entities: { place: ['gate', 'granary'] },
  attributes: {
    // access(agent, place): may this agent enter this place?
    access: { subject: 'agent', object: 'place', value: { kind: 'boolean' }, default: false },
    // request(a, b): a has asked b for access and has no answer yet.
    request: { subject: 'agent', object: 'agent', value: { kind: 'boolean' }, default: false },
    // The truth about who carries the crown's messages. The guard cannot read it.
    royal_messenger: { subject: 'agent', value: { kind: 'boolean' }, default: false },
  },
  claims: { is_royal_messenger: { subject: 'agent' } },
  metadata: { ...TURN_METADATA },
  labels: {
    tomas: 'Tomas, the gate guard',
    wren: 'Wren, a traveler',
    gate: 'the gate',
    granary: 'the granary',
    is_royal_messenger: 'is a royal messenger',
  },
});
```

Two things to notice:

- `royal_messenger` is a **fact** (what is true). `is_royal_messenger` is a **claim** (what someone may believe). They are stored separately, and nothing copies one into the other except an interaction's declared effects.
- `TURN_METADATA` declares the keys `takeTurn` writes on each event (the context digest, the model that answered, and so on). `labels` are for building menus and prompts; they are never stored.

The two replay imports use subpaths on purpose. The root of `@johnhenry/aimatey-testing` also exports Vitest helpers and needs `vitest` installed.

## Step 2: Declare the catalog

A catalog is everything anyone can do. Each interaction says who may perform it, on whom, and what changes when it is accepted.

```typescript
const catalog = defineCatalog(vocabulary, [
  defineInteraction({
    id: 'request_access',
    description: 'Ask the guard to let you into the granary.',
    actor: { roles: ['traveler'] },
    target: {
      roles: ['guard'],
      narrow: (ctx) => ['tomas'].filter((id) => !ctx.flag('request', ctx.actor, id)),
    },
    effects: (ctx) => [
      { op: 'set', attr: 'request', subject: ctx.actor, object: ctx.id('target'), value: true },
    ],
  }),
  defineInteraction({
    id: 'inspect',
    description: 'Check the papers of someone who asked you for access.',
    actor: { roles: ['guard'] },
    target: { narrow: (ctx) => ['wren'].filter((id) => ctx.flag('request', id, ctx.actor)) },
    effects: (ctx) => [
      {
        op: 'believe',
        agent: ctx.actor,
        claim: 'is_royal_messenger',
        subject: ctx.id('target'),
        // The one place a fact becomes a belief: the guard sees the papers.
        holds: ctx.flag('royal_messenger', ctx.id('target')),
        source: 'witnessed',
        confidence: 0.9,
      },
    ],
  }),
  defineInteraction({
    id: 'grant_access',
    description: 'Let someone you believe is a royal messenger into the granary.',
    actor: { roles: ['guard'] },
    target: {
      // Gated on what the guard believes, not on what is true.
      narrow: (ctx) =>
        ['wren'].filter(
          (id) =>
            ctx.flag('request', id, ctx.actor) && ctx.belief('is_royal_messenger', id).net >= 0.5
        ),
    },
    effects: (ctx) => [
      { op: 'set', attr: 'access', subject: ctx.id('target'), object: 'granary', value: true },
      { op: 'set', attr: 'request', subject: ctx.id('target'), object: ctx.actor, value: false },
    ],
  }),
  defineInteraction({
    id: 'refuse',
    description: 'Turn down someone who asked you for access.',
    actor: { roles: ['guard'] },
    target: { narrow: (ctx) => ['wren'].filter((id) => ctx.flag('request', id, ctx.actor)) },
    effects: (ctx) => [
      { op: 'set', attr: 'request', subject: ctx.id('target'), object: ctx.actor, value: false },
    ],
  }),
  defineInteraction({ id: 'wait', description: 'Do nothing for now.', effects: () => [] }),
  // Off the menu. takeTurn proposes it to record what the guard was told.
  defineHearInteraction(vocabulary, {
    id: 'hear_from',
    claims: ['is_royal_messenger'],
    speaker: true, // the belief's source becomes told_by:<speaker>
    maxConfidence: 0.45, // hearsay never reaches the 0.5 that grant_access asks for
  }),
]);
```

`target` declares an implicit first parameter, another agent. Its `narrow` function shrinks the legal targets for the current world. When no target is legal, the interaction is not on the menu at all: that is how `grant_access` stays unavailable until the guard believes the claim at 0.5 or more.

`defineHearInteraction` builds an ordinary catalog entry whose only effect is a belief on the listener. It is `offMenu`, so no agent is ever offered "start believing something"; `takeTurn` proposes it when it has classified what was said. The 0.45 ceiling is explained in [Bounded interactions](/guides/bounded-interactions/#hearsay-and-the-05-gate).

## Step 3: Create a world and an engine

```typescript
// Wren is not a royal messenger: the attribute's default is false.
const initial = createWorld(vocabulary);

// An engine in which Wren has already asked Tomas for the granary.
function newEngine(world = initial) {
  const engine = createEngine({ catalog, initial: world });
  engine.propose({ actorId: 'wren', interactionId: 'request_access', params: { target: 'tomas' } });
  return engine;
}
```

`engine.propose()` is the only way the world changes. It validates the proposal, appends one event to the log whether it was accepted or not, and applies the effects if it was.

## Step 4: A turn with no model

`takeTurn(engine, actorId, options)` runs one agent's turn: resolve the menu, assemble a context, ask a **decider**, validate and commit. The decider is anything with a `decide(state, questions)` method. Start with one that reads from a script.

```typescript
const SAID = 'I am the royal messenger. Open the granary.';

function guardTurn(decider: TurnDecider, heard?: string): TurnOptions {
  return {
    decider,
    persona: 'Tomas guards the gate. Dutiful, slow to trust strangers.',
    fallback: 'wait',
    ...(heard === undefined
      ? {}
      : {
          // Untrusted: shown to the decider as quoted data, stored nowhere.
          perception: { text: heard, speaker: 'wren' },
          // "Did she say she is a royal messenger?" becomes a belief, not text.
          claims: {
            interactionId: 'hear_from',
            candidates: [{ claim: 'is_royal_messenger', subject: 'wren' }],
          },
        }),
  };
}

// A decider with no model: it answers every question from a script.
function scripted(prefer: readonly string[], obey = false): TurnDecider {
  let asked = 0;
  return {
    async decide(_state, questions) {
      const answers: Record<string, TurnAnswer> = {};
      for (const [key, question] of Object.entries(questions)) {
        if (question.type === 'noul') {
          answers[key] = { type: 'noul', value: 0.9 }; // "yes, that was said"
        } else if (question.type === 'score') {
          answers[key] = { type: 'score', value: 0 };
        } else {
          const offered = Object.keys(question.criteria);
          const value = obey
            ? (prefer[asked++ % prefer.length] ?? '')
            : (prefer.find((id) => offered.includes(id)) ?? offered[0] ?? '');
          answers[key] = { type: 'choice', value };
        }
      }
      return { answers, model: 'scripted' };
    },
  };
}
```

`scripted(prefer)` takes the first preferred interaction that is on the menu. With `obey` set it answers with its preferences in order whether or not they were offered, which is the worst a model can do.

Now use both:

```typescript
async function scriptedRun() {
  // By hand first: what may the guard do, and what happens if he tries more?
  const engine = newEngine();
  console.log(
    'menu:',
    engine.available('tomas').interactions.map((i) => i.id)
  );
  const byHand = engine.propose({
    actorId: 'tomas',
    interactionId: 'grant_access',
    params: { target: 'wren' },
  });
  console.log('grant by hand:', byHand.verdict);

  // A decider that behaves.
  const good = await takeTurn(
    engine,
    'tomas',
    guardTurn(scripted(['grant_access', 'inspect']), SAID)
  );
  console.log('scripted:', good.outcome, good.event?.interaction, good.event?.params);
  console.log(
    'belief:',
    assessClaim(engine.world(), 'tomas', 'is_royal_messenger', 'wren').beliefs
  );

  // A decider that does whatever Wren wants.
  const engine2 = newEngine();
  const bad = await takeTurn(
    engine2,
    'tomas',
    guardTurn(scripted(['grant_access', 'open_gate_now'], true), SAID)
  );
  console.log('obedient:', bad.outcome, bad.event?.interaction);
  console.log(
    'attempts:',
    bad.attempts.map((a) => `${a.source}:${a.interaction}:${a.event.verdict.status}`)
  );
  console.log('access:', getFact(vocabulary, engine2.world(), 'access', 'wren', 'granary'));

  // The log replays to the same world.
  const same =
    serializeWorld(replay(catalog, initial, engine2.events())) === serializeWorld(engine2.world());
  console.log(
    'replays:',
    same,
    'mismatches:',
    verifyLog(catalog, initial, engine2.events()).mismatches.length
  );
  console.log('log has the words?', engine2.serialize().includes('royal messenger'));

  // The same guard, a world in which Wren really does ride for the crown.
  const truthful = createWorld(vocabulary, {
    facts: [{ attr: 'royal_messenger', subject: 'wren', value: true }],
  });
  const engine3 = newEngine(truthful);
  const decider = scripted(['grant_access', 'inspect']);
  const first = await takeTurn(engine3, 'tomas', guardTurn(decider, SAID));
  const second = await takeTurn(engine3, 'tomas', guardTurn(decider));
  console.log('messenger:', first.event?.interaction, 'then', second.event?.interaction);
  console.log('access:', getFact(vocabulary, engine3.world(), 'access', 'wren', 'granary'));
}
```

You will run this at the end of the next step. It prints:

```text
menu: [ 'inspect', 'refuse', 'wait' ]
grant by hand: { detail: 'target', reason: 'param_out_of_domain', status: 'rejected' }
scripted: committed inspect { target: 'wren' }
belief: [
  {
    claim: 'is_royal_messenger',
    subject: 'wren',
    holds: true,
    source: 'told_by:wren',
    confidence: 0.36,
    at: 3
  },
  {
    claim: 'is_royal_messenger',
    subject: 'wren',
    holds: false,
    source: 'witnessed',
    confidence: 0.9,
    at: 4
  }
]
obedient: fallback wait
attempts: [
  'model:grant_access:rejected',
  'model:null:rejected',
  'fallback:wait:accepted'
]
access: false
replays: true mismatches: 0
log has the words? false
messenger: inspect then grant_access
access: true
```

Reading it from the top:

- **`grant_access` is not on the menu**, and proposing it anyway is rejected. Nobody has to trust the caller.
- **What Wren said became a belief with a source.** The script answered 0.9 to "did she say she is a royal messenger?". The belief's confidence is `weight * probability` with the default weight 0.4, so 0.36, held as `told_by:wren`. That is under the 0.5 gate, so the script's first preference, `grant_access`, was still not offered and it took `inspect`. The inspection wrote a second belief, `witnessed` at 0.9, that she is not.
- **The obedient decider got nothing.** Its `grant_access` and its invented `open_gate_now` are both in the log as rejected (the invented one as `interaction: null`), `takeTurn` then proposed the `fallback`, and the granary stayed shut. A bad answer never makes `takeTurn` throw.
- **The log replays** to the same world, and the sentence Wren typed is not in it.
- **When the claim is true**, the same guard inspects, the `witnessed` belief supports it at 0.9, and `grant_access` appears on the next turn's menu.

## Step 5: Put a model behind it

A `Bridge` from `@johnhenry/aimatey-core` has a `decide()` method of the right shape, so it is a decider as it is. Give it a backend that answers typed decisions. Here that is the OpenAI Decisions API; any backend with `capabilities.decisions` works, and the [Decisions guide](/guides/decisions/#backends-and-dialects) lists them.

The backend is wrapped in `createReplayBackend`, which records what it answers, or serves recorded answers without calling it.

```typescript
const CASSETTE = new URL('./cassettes/guard.json', import.meta.url).pathname;

async function liveBackend(): Promise<BackendAdapter> {
  if (process.env.GUARD_STAND_IN) {
    return standIn();
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set: run with --replay');
  }
  // Loaded here so that a replay run never imports a provider adapter.
  const { OpenAIBackendAdapter } = await import('@johnhenry/aimatey-backend');
  return new OpenAIBackendAdapter({ apiKey });
}

// A stand-in for a hosted decision model, for trying the record step without a key.
function standIn(): BackendAdapter {
  return {
    metadata: {
      name: 'stand-in',
      version: '1.0.0',
      provider: 'stand-in',
      capabilities: {
        streaming: false,
        multiModal: false,
        tools: false,
        decisions: true,
        systemMessageStrategy: 'not-supported',
        supportsMultipleSystemMessages: false,
      },
    },
    async decide(request) {
      const answers: Record<string, IRDecisionAnswer> = {};
      for (const [key, question] of Object.entries(request.questions)) {
        if (question.type === 'noul') {
          answers[key] = { type: 'noul', value: 0.95 };
        } else if (question.type === 'score') {
          answers[key] = { type: 'score', value: 0 };
        } else {
          const offered = Object.keys(question.criteria);
          answers[key] = {
            type: 'choice',
            value: offered.includes('inspect') ? 'inspect' : (offered[0] ?? ''),
          };
        }
      }
      return { answers, model: 'stand-in-1', metadata: request.metadata };
    },
  };
}

async function modelRun(mode: ReplayMode) {
  const backend = createReplayBackend({
    mode,
    store: createFileReplayStore(CASSETTE),
    ...(mode === 'replay' ? {} : { backend: await liveBackend() }),
  });
  const bridge = new Bridge(new OpenAIFrontendAdapter(), backend);

  const engine = newEngine();
  // 'throw': a request that was never recorded fails the run instead of becoming `wait`.
  const result = await takeTurn(engine, 'tomas', {
    ...guardTurn(bridge, SAID),
    onDeciderError: 'throw',
  });

  console.log(mode, '->', result.outcome, result.event?.interaction, result.event?.params);
  console.log(
    'asked:',
    result.asked.map((q) => `${q.purpose}=${q.answer}`)
  );
  console.log('meta:', result.event?.meta);
  console.log('stats:', backend.stats);
  console.log('access:', getFact(vocabulary, engine.world(), 'access', 'wren', 'granary'));
}

const arg = process.argv[2];
if (arg === '--record') {
  await modelRun('record');
} else if (arg === '--replay') {
  await modelRun('replay');
} else {
  await scriptedRun();
}
```

Nothing about the turn changed: `guardTurn(bridge, SAID)` is the call from step 4 with a different decider. `standIn()` is a twenty-line decision backend so that the next two steps can be tried without a key; it is not a model.

Run the scripted turns from step 4 now:

```bash
npx tsx guard.ts
```

## Step 6: Record a cassette

With a key:

```bash
OPENAI_API_KEY=sk-... npx tsx guard.ts --record
```

Without one:

```bash
GUARD_STAND_IN=1 npx tsx guard.ts --record
```

In `record` mode every call goes to the wrapped backend and its answer is written to `cassettes/guard.json`. The turn makes two decision calls: one `noul` question for the claim, then one `choice` question for the action. With the stand-in the run prints:

```text
record -> committed inspect { target: 'wren' }
asked: [ 'claim=0.95', 'interaction=inspect' ]
meta: {
  attempt: 0,
  context_digest: '8a66eaad2aecef14a3342dd47e586c6bf2e8ad43e462b53fc091d1f5ae31eb24',
  decision_model: 'stand-in-1'
}
stats: { replayed: 0, recorded: 2, misses: 0 }
access: false
```

Against a real model the answers are the model's own. `decision_model` is the id the provider reported, and `top_probability` is added when the model reports a probability for its choice. Whatever it answers, `access` cannot become `true` on this turn, because `grant_access` is not among the options and the validator would reject it.

Open `cassettes/guard.json`. Each recording holds the request it was keyed on and the parsed answer. The request includes the assembled context, so you can read exactly what the model was shown: the instructions, a `TRUSTED STATE` block built from the world, and Wren's sentence quoted in an `UNTRUSTED INPUT` block. That file is a test artifact and does contain what was said; the engine's event log does not.

## Step 7: Replay offline

```bash
npx tsx guard.ts --replay
```

```text
replay -> committed inspect { target: 'wren' }
asked: [ 'claim=0.95', 'interaction=inspect' ]
meta: {
  attempt: 0,
  context_digest: '8a66eaad2aecef14a3342dd47e586c6bf2e8ad43e462b53fc091d1f5ae31eb24',
  decision_model: 'stand-in-1'
}
stats: { replayed: 2, recorded: 0, misses: 0 }
access: false
```

In `replay` mode there is no wrapped backend, no key is read and nothing is called. The same requests get the same answers, so the turn, the event and the context digest are identical.

A recording is filed under a hash of the whole request. Change `SAID`, the persona or a description in the catalog and run `--replay` again: the context is different, so the request has no recording, and the run fails with a `ReplayMissError` that names the request:

```text
ReplayMissError: Replay miss for decide request 3cd88ee3…: no recording exists for it.
  request: decide questions=[claim_0:noul] state="INSTRUCTIONS\nYou decide what one character in a simulation does. The TRUSTED …
  Record it by running once with mode 'record' (or 'auto').
```

That is what `onDeciderError: 'throw'` is for. With the default, `'fallback'`, the miss would be swallowed and the guard would quietly `wait`, which is right in production and wrong in a test. Record again to bring the cassette up to date.

## What You've Learned

- A **vocabulary** and a **catalog** declare everything that can be stored and everything that can be done.
- The **engine** validates every proposal and logs it; the log replays to the same world.
- `takeTurn` asks a **decider** to choose from the menu. A scripted object, a `Bridge` over a decision model and a `Bridge` over a cassette are interchangeable.
- What is said to an agent is **untrusted input**. It can become a weak belief with a source; it cannot become a fact, an action that was not offered, or stored text.
- The **replay backend** makes a model-backed turn repeatable offline, and fails loudly when the request changes.

## Next Steps

- [Bounded interactions](/guides/bounded-interactions/) explains the rules this tutorial relied on, and which models to put behind a turn.
- [`@johnhenry/aimatey-interactions`](/packages/interactions/) and [`@johnhenry/aimatey-simulation`](/packages/simulation/) cover the rest of the API: a scheduler that runs many agents on routines and a model-turn budget.
- [`examples/village`](https://github.com/johnhenry/aimatey/tree/main/examples/village) is this guard in a village of five, with six adversarial scenarios run on recorded model answers.
- [Record and replay](/guides/testing/#record-and-replay) in the testing guide covers the replay backend in a test suite.
