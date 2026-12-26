---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-types": minor
---

A bridge now emits `backend:selected` and `backend:failover`, which were declared but never came. They need a `Router` as the backend of the bridge, and come for `chat()` and `chatStream()` with every routing and fallback strategy.

- `backend:selected` comes once for each attempt, just before it: `{ backend, requestId, timestamp }`.
- `backend:failover` comes before that when the backend takes over from one that failed, and also has `previousBackend` and `reason`, an `ErrorCode`.
- They have names and codes only: no request, no error object and no text of an error.
- A listener for `'*'` now receives these two as well.
- Without a bridge, pass `{ onBackendEvent }` as the third argument of `router.execute()` or `router.executeStream()` (new type `BackendCallOptions`). Your own backend can ignore this argument. It gets one only when somebody listens.

`BackendEvent.reason` is now of the type `ErrorCode` instead of `string`.
