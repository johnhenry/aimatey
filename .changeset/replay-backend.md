---
'@johnhenry/aimatey-testing': minor
---

Add a record/replay backend: `createReplayBackend` wraps a `BackendAdapter`, records chat, streaming, decision and embedding responses under a stable hash of the request, and replays them offline with the wrapped backend never called. A missing recording throws `ReplayMissError` naming the hash and a summary of the request. Includes an in-memory store, a deterministic JSON-file store, per-request sequences for repeated calls, optional error recording, and redaction of auth headers and API keys. The browser-safe core is also exported from `@johnhenry/aimatey-testing/replay`.
