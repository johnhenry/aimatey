---
"@johnhenry/aimatey-types": minor
"@johnhenry/aimatey-backend": minor
"@johnhenry/aimatey-frontend": minor
---

A client no longer gets the name of the adapter, such as `aws-bedrock-backend`, as the `model` of an answer from Bedrock, Cohere or Replicate, whose APIs do not name the model (#586). It gets the model that was asked for: the one of the request, after a router may have changed it, or the default of the backend. For an ARN of Bedrock it is only the part after the first `/`, without the number of the account. Clients of the Mistral and Ollama formats got `mistral-small` or `unknown`.

In the IR it is `provenance.requestedModel`. `provenance.servedModel` stays empty for these, as it says what the provider reported. `resolveModelName()` of `aimatey-types` reads both.
