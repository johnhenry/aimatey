---
"@johnhenry/aimatey-react-core": patch
---

`useChat`, `useCompletion` and `useObject` keep the state of each request apart (#471).

- After `stop()` and at once a new request, the end of the first one no longer clears the state of the second: `isLoading` stays `true`, and `stop()` works. `isLoading` is `false` right after `stop()`.
- When the component unmounts, its requests end, and their `onFinish` and `onError` are not called. Before, the answer was read to its end and `onFinish` came. An app that relies on that, for example to save the answer of a page that the user left, has to do it on the server or keep the hook mounted.
- `data: [DONE]` ends the answer, also when the server leaves the connection open. The hook closes it a second later.
- `useChat` with `direct`: a `stop()` no longer calls `onFinish` with a part of the answer, the same as without `direct`.
