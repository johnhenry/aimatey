---
'@johnhenry/aimatey-utils': patch
---

Request validation accepts a `metadata.timestamp` of `0`. It was treated as missing, so `runTools` with `clock: () => 0` failed with "Request metadata missing timestamp". A missing or non-finite timestamp is still rejected.
