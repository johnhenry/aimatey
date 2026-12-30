---
"@johnhenry/aimatey-core": minor
"@johnhenry/aimatey-errors": minor
"@johnhenry/aimatey-http-core": minor
"@johnhenry/aimatey-cli": minor
"@johnhenry/aimatey-middleware": minor
"@johnhenry/aimatey-patterns": minor
"@johnhenry/aimatey-react-nextjs": minor
---

**Breaking:** when every backend of a `Router` fails, the error has all failures, also with `fallbackStrategy: 'sequential'`, the default (#440).

`chat()` and `execute()` throw a `RouterError` with the code `ALL_BACKENDS_FAILED`, as `'parallel'` does. `backendErrors` has the error of each backend, the first one first. Before, they threw the error of the last backend, so a retry was skipped when only an earlier backend could have answered it. Now `isRetryable` is `true` if it is for one of them. The same goes for `'custom'`, and for `embed()` and `decide()` when more than one backend was tried. With `fallbackStrategy: 'none'` nothing changes.

**How to adapt:** code that checks the class, the `code` or a field such as `retryAfter` of the error finds them in `backendErrors`:

```ts
import { decisiveFailure, RateLimitError } from '@johnhenry/aimatey-errors';

try {
  await bridge.chat(request);
} catch (error) {
  // The last failure that a retry can help with, or else the last one. Other errors as they are.
  if (decisiveFailure(error) instanceof RateLimitError) {
    // ...
  }
}
```

- `decisiveFailure()` is new in `aimatey-errors`. `toUserMessage()` uses it.
- The HTTP handlers and `ai-matey proxy` answer with the status and the text of that failure, so clients still get a 429 or a 400 and not a 500. This is new for `'parallel'` and for a router with one backend, where it was a 500 or 502.
- The last `error` chunk of a stream is still that of the last backend. Its `details.retryable` is `true` if a retry can help with one of the backends.
- `isRateLimitError()`, `isNetworkError()`, `isServerError()` and `createRetryPredicate()` of the retry middleware look at that failure too. `createEmulatedDecisionBackend()` over a router still asks again without a parameter that the model refuses.
- `createChatHandler()` gives the client the text of that failure. `createChatAction()` now throws a plain `Error` with that text, masked like that of `createChatHandler()`, and logs the error itself with `console.error`. **If you catch its errors** to read a `code` or another field, call `bridge.chat()` yourself.
