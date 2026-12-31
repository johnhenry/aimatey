---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-utils": minor
"@johnhenry/aimatey-types": minor
---

**`bridge.embed()` uses the `retries` of the bridge for long inputs** (#655). If a part after the first gets a 429, or a 503 with `retry-after`, it is tried again at the same backend. Before, a router gave the whole input to the next backend at once, and the finished parts were paid twice.

- The wait is the same as for `chat()`, or longer if `retry-after` says so. All waits together are 60 seconds at most for each backend: if the provider asks for more, the error counts at once. An abort ends the wait.
- `retries` is 0 by default, so nothing changes if you did not set it. If you did, `embed()` can now take longer before it fails.
- The first part is not tried again: nothing is lost if the next backend gets the input.
- `Router.embed()` and `DashScopeBackendAdapter.embed()` take it as `parameters.retries`.
