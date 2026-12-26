---
'@johnhenry/aimatey-react-stream': patch
---

A stream given to `toAsyncIterable` cannot be read further after the loop ends early, because it is now cancelled instead of released (#363). To read a part and keep the rest, use `stream.getReader()`, or `stream.values({ preventCancel: true })` where the runtime has it.
