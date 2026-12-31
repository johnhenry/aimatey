---
"@johnhenry/aimatey-backend": patch
---

A stream of a Mistral model that thinks, such as Mistral Large 4 or `mistral-large-latest`, had `[object Object]` in its text. Mistral sends a list of chunks there until the answer starts. Now the stream has the text of the answer, from its first word, and not the thinking. This also holds for the other adapters with the format of OpenAI, for example `OpenAIBackendAdapter` with the `baseURL` of a server that passes on Mistral's format. `AI21BackendAdapter` also reads such a list without a stream.
