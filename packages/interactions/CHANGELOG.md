# @johnhenry/aimatey-interactions

## 0.1.0

### Minor Changes

- 3ec5a9a: New package: a deterministic interaction engine. Agents choose from a declared catalog of interactions with bounded parameters; a validator checks each proposal against the world and an append-only event log records the outcome and replays to the same world byte for byte. Includes an availability resolver shaped for `choice` and `score` decision questions, a per-agent belief store kept apart from authoritative facts, and a village fixture. No model calls and no dependencies.
- 67c55f9: Add `takeTurn`, the model-driven turn: resolve the actor's menu, assemble a fresh context with a trusted block built from engine state and a separate quoted untrusted block, ask a caller-supplied decider (`choice` for the interaction, `choice` / `score` for parameters, `noul` to classify what was said into declared claims), commit through the validator with one bounded retry and a declared safe fallback, and optionally generate a line of dialogue that is returned and never stored. A `Bridge` can be passed as the decider directly; the package still has no dependencies. Also adds `assembleContext` with a prose serializer and a context digest, `defineHearInteraction`, `offMenu` interactions, a bounded `token` metadata kind for model ids, `TURN_METADATA`, and an `onError` catalog hook that reports precondition, constraint, narrow and effects functions that throw.

  A turn takes several perceptions at once, can be `listenOnly`, records contradictory claim candidates as one belief or none, and reports `modelAttempted` apart from `modelUsed`. The default claim weight is 0.4 so one heard statement cannot reach a 0.5 gate (#291).

## Unreleased

- `takeTurn(engine, actorId, options)`: the model-driven turn. Resolves the menu, assembles a
  fresh context (a trusted block from engine state and a separate, quoted untrusted block),
  asks a decider passed in by the caller (`choice` for the interaction, `choice` / `score` for
  parameters), commits through `engine.propose()` with one bounded retry and a declared safe
  fallback, and optionally calls a voice function for a line of dialogue that is returned and never
  stored. A `Bridge` from `@johnhenry/aimatey-core` can be passed as the decider as it is; the
  package still has no dependencies.
- `assembleContext`, `buildTrustedState`, `serializeStateProse`, `sha256Hex`: context assembly with
  a prose and a JSON form and a SHA-256 digest of what was sent.
- Claim extraction: `noul` questions over a shortlist of declared claims; asserted claims become
  beliefs through `defineHearInteraction` with source `player_statement` or `told_by:<speaker>` and
  a confidence graded by the answer. No text is persisted.
- `InteractionSpec.offMenu`: keep an interaction off every menu while leaving it proposable.
- Metadata kind `token` (`isToken`, `DEFAULT_TOKEN_LENGTH`, `MAX_TOKEN_LENGTH`) for model ids, and
  `TURN_METADATA` / `DEFAULT_TURN_METADATA_KEYS` for what a turn records (context digest, model,
  answering tier, top probability, attempt, fallback).
- `defineCatalog(vocabulary, interactions, { onError })`: reports a precondition, constraint,
  `narrow` or `effects` function that throws. The engine still fails closed.
- A turn takes one perception or a list (`perception: [{ text, speaker? }, ...]`, at most
  `maxPerceptions`), quoted one block per item, and classifies all of them in one call;
  `claims.speakerInteractionId` records what a declared speaker said as `told_by:<speaker>`.
- `listenOnly`: record what was heard without choosing an action (`outcome: 'listened'`).
- Contradictory claim candidates (same claim, subject and source, opposite stances) no longer
  overwrite each other: the more probable is recorded, within `conflictMargin` neither is, and
  `TurnClaimRecord.skipped` says which.
- `TurnResult.modelAttempted`: the decider was called. `modelUsed` is now true only when a call
  returned answers; budget on `modelAttempted`. A turn stops deciding after the first failure.
- The default claim `weight` is 0.4 (`DEFAULT_CLAIM_WEIGHT`, was 0.5) and the village fixture's
  hear interactions cap at 0.45, so one statement heard with probability 1 no longer makes
  `grant_access` legal (#291). Changing a belief confidence and the claim question wording changes
  the context digest, so cassettes recorded against the earlier context have to be re-recorded.
- A proposal whose parameter has no legal value at all is `param_out_of_domain`, not
  `missing_param`.
- A model answer naming a catalog interaction that was not on the menu (such as an `offMenu` one) is
  rejected instead of being proposed as named. `maxRetries` is capped at 10.
- Strings from the decider that reach `TurnResult` are bounded: `asked[].model` only when it is
  token-shaped, probabilities only when in 0..1, `deciderError` and `dialogueError` one line of at
  most 200 characters. Unicode line separators in a perception are quoted like newlines and
  invisible direction-changing characters are removed.
- Fixtures: `villageTurnCatalog`, `villageHearStatement`, `villageHearFrom`; the village vocabulary
  declares `TURN_METADATA`.

## 0.0.0

- Initial package (first manual publish, without provenance): interaction schema, availability resolver, validator,
  append-only event log with deterministic replay, belief store, and a village fixture.
