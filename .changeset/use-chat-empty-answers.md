---
"@johnhenry/aimatey-react-core": patch
---

`useChat` leaves assistant messages that are empty, or have only spaces, out of its requests (#480). Such a message stays after `stop()` before the first text, after an error, or when the model only called tools. It was sent as `{ "role": "assistant", "content": "" }` each time, and a server or provider that refuses an empty message then refused the whole conversation. The message is still in `messages`. With `sendExtraMessageFields` a message that has `toolCalls` or `toolInvocations` is sent as before.
