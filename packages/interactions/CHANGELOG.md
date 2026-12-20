# @johnhenry/aimatey-interactions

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
