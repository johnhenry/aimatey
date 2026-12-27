---
"@johnhenry/aimatey-backend": minor
---

The Bedrock backend sends `output_config.effort` of an Anthropic client to Claude (#584). Other models still do not get it, with a warning. Other fields of `output_config` are not sent either, and have a warning of their own.

**Requests can fail that worked before:** an effort that the model refuses, such as `max` for a model without it, or any effort for a model that has none, now fails the request. Before, the backend ignored the effort, with a warning. The same goes for an application inference profile of a model other than Claude, as its ARN does not say which model it is. Leave the effort out there.
