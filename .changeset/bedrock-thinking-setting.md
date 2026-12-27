---
"@johnhenry/aimatey-backend": minor
---

The Bedrock backend sends `parameters.custom.thinking` to Claude, as the Anthropic backend does, so the `thinking` of an Anthropic client arrives too. It was left out, with a warning. Other models still do not get it. A setting that the model does not take, which had no effect before, now fails the request.
