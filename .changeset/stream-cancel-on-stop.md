---
'@johnhenry/aimatey-backend': patch
'@johnhenry/aimatey-backend-browser': patch
---

Stopping a stream early now closes the connection to the provider. Before, after a `break` in the loop, or after a malformed line or an error event, the connection stayed open: the provider could keep generating, and a Node process could stay alive. Every backend adapter that sends an HTTP request now aborts it when its stream ends for any reason, also when the consumer stops at the `start` chunk, before any text. The Chrome AI adapter cancels its prompt stream when the consumer stops.
