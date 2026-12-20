---
'@johnhenry/aimatey-simulation': minor
---

New package: a simulation scheduler over an `@johnhenry/aimatey-interactions` engine. A virtual clock (no wall time), declarative model-free routines, and a seeded scheduler that gives model turns through an injected callback within per-tick, per-agent-per-day and total budgets, with a no-starvation ordering. Same seed and same turn behaviour give a byte-identical event log. No model calls; depends only on the interactions package.
