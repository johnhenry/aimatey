---
"@johnhenry/aimatey-wrapper": minor
"@johnhenry/aimatey-react-core": patch
---

When the model calls tools again after the last of the `maxToolRounds`, `createChat()` throws a `MaxToolRoundsError`, which has that answer in `response`. The message is still `Max tool rounds (N) exceeded`.

`useChat` also leaves assistant messages that have only spaces out of its requests, as it does with empty ones.
