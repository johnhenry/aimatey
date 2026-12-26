---
'@johnhenry/aimatey-react-stream': patch
---

`parseSSEStream` and `toAsyncIterable` cancel their source when the consumer stops early. Before, they only released it, so the connection behind it stayed open.
