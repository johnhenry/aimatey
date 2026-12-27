---
"@johnhenry/aimatey-backend": minor
---

`ReplicateBackendAdapter` has a setting for how long to wait for a prediction, `maxWaitMs` (new type `ReplicateConfig`). The default is 60 seconds, as before. A model that is not warm can need longer to start, and then a request could never succeed: it was canceled after a minute each time.

When the time is up and Replicate is still starting the model, the error is now `MODEL_LOADING` instead of `PROVIDER_ERROR`, as the Ollama backend does. It can still be retried, and the circuit breaker of a router no longer counts it as a failure.

The time that the polls themselves take now counts too, so a slow connection does not make the wait longer than the setting.
