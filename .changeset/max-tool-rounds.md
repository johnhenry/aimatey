---
"@johnhenry/aimatey-wrapper": minor
"@johnhenry/aimatey-react-core": minor
---

`maxToolRounds` of `createChat()`, and of `useChat` with `direct`, counts rounds of tools whose results are sent to the model (#479). **One more request may be sent than before**: with `maxToolRounds: N`, one message makes up to `N + 1` requests, by default 11 in place of 10.

Before, it counted the requests. The tools of the last answer were executed, with their side effects, and then the chat failed without sending their results, so `maxToolRounds: 1` always failed when the model called a tool. Now `1` executes the tools once and gives the answer of the model.

When the answer after the last round has tool calls again, the chat still fails with `Max tool rounds (N) exceeded`, now as a `MaxToolRoundsError` whose `response` has that answer, but these tools are not executed. That answer is not kept in the history either, so the next `send()` works. With `0`, tools are not executed, as before.
