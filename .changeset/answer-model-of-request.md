---
"@johnhenry/aimatey-backend": patch
"@johnhenry/aimatey-backend-browser": patch
"@johnhenry/aimatey-native-apple": patch
---

When a server names no model in its answer, the client gets the model that was asked for, as with Bedrock, Cohere and Replicate. Until now it got the name of the adapter, such as `groq-backend`. This is so for all chat backends of `aimatey-backend`, plain and in a stream; the metadata has it as `provenance.requestedModel`.

An answer also no longer has the model of an earlier one, when a program uses the metadata of that for a new request.
