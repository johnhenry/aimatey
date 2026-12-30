---
"@johnhenry/aimatey-core": minor
---

An answer with the finish reason `error` is a failure for the `Router`, as it already was in a stream (#383).

- `chat()` and `execute()` go to the next backend, and the circuit breaker counts a failure. Before, the caller got the unfinished answer and the breaker counted a success.
- If no backend answers in full, the caller still gets the last such answer, with its text so far. So with one backend, or with `fallbackStrategy: 'none'`, only the statistics and the breaker change.
- `dispatchParallel()` takes another answer when there is one. When all fail, its error has the answers in `backendErrors[i].irState.response`.
- An answer with `cancelled` is not a failure.

The provider may charge for the unfinished answer and for that of the next backend. To keep the old behavior, set `fallbackStrategy: 'none'`.
