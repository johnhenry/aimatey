---
"@johnhenry/aimatey-backend": minor
---

Streams say which model answered (#533). The `start` chunk has the model that the provider names in `metadata.provenance.servedModel`, as a plain answer does. So `message_start` for Anthropic clients, and `model` for OpenAI clients, no longer have the name of the backend, such as `anthropic-backend`. AWS Bedrock, Cohere and Replicate do not name a model in their streams.

For this, the `start` chunk comes with the first event of the provider, no longer with its headers. With a model that has to think or load first, that is later than before. The Hugging Face backend no longer sends a `start` chunk for a request that fails before the answer, as the others do.
