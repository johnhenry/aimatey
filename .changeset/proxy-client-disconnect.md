---
'@johnhenry/aimatey-cli': patch
---

`ai-matey proxy` stops the request to the backend when the client disconnects, for chat, streams and decisions. Before, the backend went on until its answer was complete. A disconnect is not logged as an error.
