---
"@johnhenry/aimatey-frontend": minor
---

`MistralFrontendAdapter` now has tools. It said that it supports them, but dropped them everywhere: `tools` and `tool_choice` of a request, the `tool_calls` and `tool_call_id` of its messages, and the calls of an answer and of a stream.

- In a stream, the calls come whole in one event before `[DONE]`, with `finish_reason`. A call whose arguments were cut short is left out.
- An answer whose content is a list of blocks now has its text. Before, `content` was empty.
- `role` of `MistralMessage` can now be `tool`, and `finish_reason` of `MistralResponse` can be `tool_calls`.
