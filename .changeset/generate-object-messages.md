---
'@johnhenry/aimatey-utils': minor
'@johnhenry/aimatey-core': patch
---

`generateObject` and `streamObject` accept `messages` as an alternative to `prompt`, so instructions and untrusted content can stay in separate messages (and multi-part content can be sent). Pass exactly one of the two: both or neither is a type error and a `ValidationError` (`INVALID_REQUEST`) at runtime, as are an empty `messages` array and a non-string `prompt`. `prompt` behaves as before.

With `messages`, the caller's messages are sent in order and never rewritten; the schema still travels as a forced tool call, so a caller's own `system` message is untouched. The retry correction is sent as one extra `user` message after the caller's (with `prompt` it is still appended to the prompt text). `RepairPromptContext` gains `messages`; its `prompt` is the last user message's text when the call was made with `messages`.

`GenerateObjectOptions` and `StreamObjectOptions` are now type aliases (base options intersected with `ObjectGenerationInput`) rather than interfaces, so they can no longer be the target of `interface X extends ...`; use the new `GenerateObjectBaseOptions` / `StreamObjectBaseOptions` for that. `bridge.generateObject()` / `bridge.streamObject()` pick the change up through `@johnhenry/aimatey-utils`.
