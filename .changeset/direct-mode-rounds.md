---
"@johnhenry/aimatey-react-core": patch
"@johnhenry/aimatey-wrapper": patch
---

`useChat({ direct: { backend } })` works without `maxToolRounds` (#473). Before, every message failed with `Max tool rounds (0) exceeded`, and the backend was not called. Without a setting there are now up to 10 rounds, as the docs say.

`maxToolRounds: 0`, in `useChat` and in `createChat()`, had the same failure. It now means that no tools are executed: the question is sent, and the answer comes back with its tool calls.
