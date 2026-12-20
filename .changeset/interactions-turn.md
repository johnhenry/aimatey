---
'@johnhenry/aimatey-interactions': minor
---

Add `takeTurn`, the model-driven turn: resolve the actor's menu, assemble a fresh context with a trusted block built from engine state and a separate quoted untrusted block, ask a caller-supplied decider (`choice` for the interaction, `choice` / `score` for parameters, `noul` to classify what was said into declared claims), commit through the validator with one bounded retry and a declared safe fallback, and optionally generate a line of dialogue that is returned and never stored. A `Bridge` can be passed as the decider directly; the package still has no dependencies. Also adds `assembleContext` with a prose serializer and a context digest, `defineHearInteraction`, `offMenu` interactions, a bounded `token` metadata kind for model ids, `TURN_METADATA`, and an `onError` catalog hook that reports precondition, constraint, narrow and effects functions that throw.

A turn takes several perceptions at once, can be `listenOnly`, records contradictory claim candidates as one belief or none, and reports `modelAttempted` apart from `modelUsed`. The default claim weight is 0.4 so one heard statement cannot reach a 0.5 gate (#291).
