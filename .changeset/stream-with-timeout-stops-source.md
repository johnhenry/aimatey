---
'@johnhenry/aimatey-utils': patch
---

`streamWithTimeout` stops the stream that it reads from at the timeout and when the consumer stops early (#357). Before, the source and its connection to the provider stayed open. A source that waits for a silent provider can only stop when something arrives, so abort its request in `onTimeout` to close the connection at once; the documentation shows how. An error of the source with the message "Stream timeout" is no longer taken for a timeout, and an error of the source no longer leaves a timer behind.
