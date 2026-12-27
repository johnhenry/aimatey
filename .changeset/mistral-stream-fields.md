---
"@johnhenry/aimatey-frontend": minor
---

The stream events of `MistralFrontendAdapter` have all fields of a chunk of Mistral's API: `id`, `object`, `created`, `model`, and `index` and `finish_reason` in `choices` (#465). The first one also has `role: 'assistant'`.

A stream now ends with an event that has an empty text, the `finish_reason`, and the `usage` if the backend gave it, before `data: [DONE]`. Before, only an answer with tool calls had such an event.
