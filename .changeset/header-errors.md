---
'@johnhenry/aimatey-backend': patch
'@johnhenry/aimatey-backend-browser': patch
---

Errors, stream error chunks and warnings about a failed request no longer repeat its credentials:

- An API key or custom header with a line break in it made the runtime's error quote the whole value. The error now names the header and says what to check.
- Errors of the runtime no longer quote the request URL, only its scheme and host. If `baseURL` is not a valid HTTP URL, or has an `@` after its host (which can be a part of a password that is not percent-encoded), the error keeps its type and code, and its message names the option instead of quoting it.
- If the provider repeats a credential of the request in an HTTP error, a stream error, a `decide()` error or data that cannot be read, it is replaced by `[REDACTED]`. That covers `Authorization`, cookies, headers whose names say that they hold a key, token or secret, and the user name, password and query parameters of the URL, as they are or in the usual escapes of URLs and JSON. It does not cover values shorter than six characters, the path of the URL, or a credential that the provider sends back in another encoding.
- The class, code and retryability of the adapter's error do not change, with one exception: on Bun, an answer with status 200 and an empty body now gives the same error as on Node and Deno.
- `LiteRtLmBackendAdapter` names a model file that it cannot fetch without the user name, password and query of its URL.
