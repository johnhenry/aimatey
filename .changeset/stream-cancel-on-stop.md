---
'@johnhenry/aimatey-backend': patch
'@johnhenry/aimatey-backend-browser': patch
---

Stopping a stream early now closes the connection to the provider. The backend adapters gave up their reader without cancelling the response body, so after a `break` in the loop, or after a malformed line or an error event, the connection stayed open and the provider could keep generating. The Chrome AI adapter stops its prompt stream in the same way.
