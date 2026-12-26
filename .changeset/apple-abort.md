---
'@johnhenry/aimatey-native-apple': patch
---

The abort signal ends a request or a stream at once for the caller; before, it was ignored. The session is closed after an error and when the reader of a stream stops early. A failure to close it no longer replaces the answer.

The library has no way to stop the model, which may finish its answer in the background.
