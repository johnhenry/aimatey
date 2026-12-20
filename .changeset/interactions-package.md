---
'@johnhenry/aimatey-interactions': minor
---

New package: a deterministic interaction engine. Agents choose from a declared catalog of interactions with bounded parameters; a validator checks each proposal against the world and an append-only event log records the outcome and replays to the same world byte for byte. Includes an availability resolver shaped for `choice` and `score` decision questions, a per-agent belief store kept apart from authoritative facts, and a village fixture. No model calls and no dependencies.
