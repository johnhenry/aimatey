# @johnhenry/aimatey-simulation

## 0.1.2

### Patch Changes

- Updated dependencies [2841d3a]
- Updated dependencies [c99a22b]
  - @johnhenry/aimatey-interactions@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [804caa1]
  - @johnhenry/aimatey-interactions@0.2.0

## 0.1.0

### Minor Changes

- ada7396: New package: a simulation scheduler over an `@johnhenry/aimatey-interactions` engine. A virtual clock (no wall time), declarative model-free routines, and a seeded scheduler that gives model turns through an injected callback within per-tick, per-agent-per-day and total budgets, with a no-starvation ordering. Same seed and same turn behaviour give a byte-identical event log. No model calls; depends only on the interactions package.

### Patch Changes

- Updated dependencies [3ec5a9a]
- Updated dependencies [67c55f9]
  - @johnhenry/aimatey-interactions@0.1.0

## 0.0.0

- Initial package, not yet published: virtual clock, declarative routines, and a seeded scheduler
  with model-turn budgets over an `@johnhenry/aimatey-interactions` engine.
