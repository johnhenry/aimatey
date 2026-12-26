---
"@johnhenry/aimatey-react-hooks": patch
---

`stop()` of `useStream` stops the stream (#482). Before, only `isStreaming` became `false`: the text went on, the source was not cancelled, and `onComplete` was called at the end. Now `stop()` cancels the source at once, also while it waits for the next chunk. For an async generator that means `return()`: its `finally` runs when the `await` it is in has ended. The text so far stays, the promise of the start function resolves to it, and `onComplete` is not called.

A stream that was stopped no longer writes into the next one, and starting a stream stops the one that still runs. An unmount stops it too. `startStream` calls the callbacks of the latest render; before, it kept those of the first.

`useAssistant`: `stop()` also works for a message sent right after another `stop()`, and an unmount ends the request.
