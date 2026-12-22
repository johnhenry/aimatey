# @johnhenry/aimatey-interactions

## 0.3.0

### Minor Changes

- 2841d3a: MCP outbox follow-ups from the review of #305 (#308). A `listTools` that fails no longer records `failed` for every queued intent: nothing is recorded, the intent stays pending, `onProblem` hears `phase: 'list_tools'`, and the new `deferred` list of the flush report names it so the next `flush()` retries. New `beforeCall` option, awaited after `started` is committed and before the call, so a host can make the mark durable; if it throws the call is not made and the intent stays `started` (handled by `inDoubt`). New `hideLogLength` option for `observe: 'own'`, which keeps the event tool's `seq`, `nextAfter` and `more` from revealing the log's length (defaults unchanged). An unknown resource now carries `data: { uri }`, which the v2 SDK keeps on the wire when it encodes -32002 as -32602. The readme documents the durability contract, what `observe: 'own'` reveals, and the deliberate limits (one intent per interaction, a result that does not count still commits, the host calls `flush()`).
- c99a22b: The engine now refuses a duplicate, foreign or dangling `mcp_result` (the last open item of #308), so its effects no longer apply. An `InteractionSpec` can declare `history` guards, `{ code, test(ctx, log) }`, which read the events committed before the proposal through a new `LogView` (`length`, `event(seq)`, `accepted(interaction, where?)`) and run after `constraints`. A failing guard rejects the proposal as the new reason `history_failed` with the guard's code as `detail`. `validateProposal` takes the log view as an optional fourth argument (without it an interaction that declares `history` is rejected, never accepted blind); the engine and `verifyLog` always pass it. `defineMcpResultInteraction` adds three guards, exported as `MCP_RESULT_GUARDS`: `result_unknown_event`, `result_foreign_actor` and `result_already_recorded`. `CatalogErrorReport.phase` gains `'history'`, and `RejectionReason` gains `history_failed`. Replay is unchanged and never runs a guard, so a log written by an older version still loads and replays to the same world; `verifyLog` lists a historical duplicate, foreign or dangling result as a mismatch. The log format does not change. `defineMcpIntents` throws `invalid_intents` if the result interaction lacks the three guards, and `defineCatalog` rejects two guards with the same `code`. Compatibility: a log containing `history_failed` rejections cannot be read by an older package version (it throws on the unknown reason code), so hosts sharing logs across versions must upgrade readers first.

## 0.2.0

### Minor Changes

- 804caa1: New subpath `@johnhenry/aimatey-interactions/mcp`: the engine and the Model Context Protocol, in both directions, with no dependency on an MCP SDK (#301).
  - **The engine as MCP tools and resources.** `createInteractionMcpTools(engine, options)` returns transport-agnostic descriptors for five tools (`available`, `param_domains`, `propose`, `state`, `events`) and, with `observe: 'all'`, two resources (the world snapshot and the event log). `registerInteractionMcp(server, surface)` registers them through the low-level `setRequestHandler` of `@modelcontextprotocol/server` (v2) or, given the request schemas, `@modelcontextprotocol/sdk` (v1); `createInteractionMcpHandlers(surface)` gives the four request handlers for any other transport. `actors` is a required allow-list with no wildcard, `readOnly` leaves out `propose`, and `authorize` is asked before every proposal. Arguments are validated against the tool's own schema before the engine sees them, a rejected proposal is a normal result with its reason code, and off-menu interactions cannot be proposed unless listed.
  - **MCP calls as post-commit side effects.** `defineMcpIntents(catalog, { intents })` declares, as data, the tool call that follows an interaction's commit, with arguments built only from the committed event's ids and numbers and from declared constants. `createMcpOutbox({ engine, intents, client })` runs pending intents on `flush()` and records each outcome by proposing a result interaction built with `defineMcpResultInteraction`: an enumerated outcome (`started`, `ok`, `failed`, `timed_out`, `aborted`, `in_doubt`, `blocked`) and numbers in declared ranges, never the tool's output. Pending and completed calls are derived from the event log (`mcpOutboxState`), so `replay` and `verifyLog` never make a call and a restarted host dispatches only what is still owed. Timeouts and `AbortSignal` are honoured, and a tool the server does not mark read-only or non-destructive is called only with `allowDestructive: true`.

  The package still has no runtime dependencies.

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
