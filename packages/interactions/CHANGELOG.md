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
- Fixtures: `villageTurnCatalog`, `villageHearStatement`, `villageHearFrom`; the village vocabulary
  declares `TURN_METADATA`.

## 0.0.0

- Initial package (first manual publish, without provenance): interaction schema, availability resolver, validator,
  append-only event log with deterministic replay, belief store, and a village fixture.
