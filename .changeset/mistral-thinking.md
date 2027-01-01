---
'@johnhenry/aimatey-backend': minor
'@johnhenry/aimatey-middleware': patch
---

`MistralBackendAdapter` and models that think (#635):

- The thinking of an answer is kept in `metadata.mistral` of the message, also in a stream, and goes back to Mistral in the next request, as Mistral advises. Keep the whole message in a history for that. It adds input tokens. Thinking is left out, with a `content-redacted` warning, when the model, the system prompt, the tools, an earlier message or the answer itself changed since, or when the answer has nothing but thinking because it was cut off.
- `reasoning_effort` of an OpenAI client, for example through `ai-matey proxy`, reaches the Mistral models that have such a setting, as the nearest value that the model takes. Mistral Large 4 refuses `none`, `minimal` and `xhigh`, so it gets `low`, `low` and `high`.
- `content` of the exported type `MistralMessage` can be a list of chunks (`MistralContentChunk`).

The caching middleware takes `parameters.custom.reasoning_effort` into its key: two requests with a different effort no longer share an answer. The validation middleware lets an answer pass that has nothing but the thinking of a Mistral model, as it does for Claude.
