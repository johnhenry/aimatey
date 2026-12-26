---
'@johnhenry/aimatey-core': minor
'@johnhenry/aimatey-backend': patch
'@johnhenry/aimatey-http-core': patch
'@johnhenry/aimatey-types': patch
---

The router no longer counts a request without a cost estimate as free (`trackCost: true`).

- `cost-optimized` chooses among the backends with a known cost first. A backend that has answered requests, but none with a known cost, comes after them. Before, it counted as 0 and got all requests. A backend without requests is still tried first.
- `totalCost` and `averageCost` of the backend statistics are `undefined`, not 0, when no answered request had a known cost. `averageCost` is the average of the successful requests with a known cost. Before, failed requests and requests without an estimate counted as 0.
- The metric `ai_matey_backend_cost_usd_total` has no sample for a backend when its cost is unknown or not tracked. Before, it was 0.
- `estimateCost()` of the Ollama adapter returns 0, not `null`, so a local Ollama still comes first.
