---
"@johnhenry/aimatey-utils": patch
---

`stringifyWithoutFiles()` recognizes a `data:` URL with up to 2000 characters before the data. With more than 200, its base64 went into the prompt. In `urlToSource()`, a fragment after a `data:` URL is no part of the data.
