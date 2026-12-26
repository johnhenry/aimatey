---
'@johnhenry/aimatey-http': patch
---

WebSocket: a cancelled stream counts for `maxConcurrentStreams` until it has ended. Before, its place was free at once, also when the backend did not stop. A request that comes meanwhile waits for the place, and gets an `error` when it is not free after 10 seconds.
