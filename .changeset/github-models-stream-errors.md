---
'@johnhenry/aimatey-backend': patch
---

`GitHubModelsBackendAdapter`: a stream with an error event, with a frame that cannot be read, or that ends early now ends with an `error` chunk. Before, it ended without `done` and without an error, so a cut answer looked complete. The `done` chunk now has the token usage when the server sends it.
