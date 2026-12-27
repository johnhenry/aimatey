---
"@johnhenry/aimatey-backend": patch
---

AWS Bedrock:

- Tool names and ids that AWS refuses, such as `files.read` or one of more than 64 characters, are replaced in the request, and answers have the original name (#506). Before, AWS refused the whole request.
- A request that has tool calls in its messages and offers no tools gets a `tool-unsupported` warning, as the calls are sent as text (#507).
- A `baseURL` that is not a URL gives `NETWORK_ERROR`, as with the other backends, and no longer `PROVIDER_ERROR` (#566).
