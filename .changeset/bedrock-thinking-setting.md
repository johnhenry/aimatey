---
"@johnhenry/aimatey-backend": minor
---

The Bedrock backend sends `parameters.custom.thinking` to Claude, as the Anthropic backend does, so the `thinking` of an Anthropic client arrives too. Other models still do not get it, with a warning.

**Requests can fail that worked before:** a thinking setting that the model refuses, such as `type: 'enabled'` for a model that only has `adaptive`, now fails the request. Before, the backend ignored the setting, with a warning. The same goes for an application inference profile of a model other than Claude, as its ARN does not say which model it is. Leave the setting out there.
