---
'@johnhenry/aimatey-backend': patch
---

`ReplicateBackendAdapter`: `executeStream()` now waits for the prediction, like `execute()`, and gives its output as one chunk. Before, it gave the JSON of the prediction as the text of the answer, and a failed prediction looked like a complete answer. A failed or canceled prediction now ends the stream with an error.

An abort now takes effect at once while the adapter waits for a prediction, and the prediction is canceled at Replicate, also when the adapter gives up after 60 polls. This applies to `execute()` too. A prediction that has ended at the last poll is no longer reported as timed out.
