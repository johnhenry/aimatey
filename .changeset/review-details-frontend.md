---
"@johnhenry/aimatey-frontend": minor
---

`MistralFrontendAdapter` gives the `finish_reason` `error`, as Mistral's API does, when a filter cut the answer, or it failed or was cancelled. Before, it was `null`, which says that the answer goes on.

`OpenAIFrontendAdapter` leaves `thinking` and `reasoning` blocks of a custom backend out of an answer. They were JSON in the text.

In the streams of both, `created` is the current time when the backend gives none.
