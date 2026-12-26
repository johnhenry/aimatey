---
'@johnhenry/aimatey-http-core': patch
---

`createDisconnectSignal(res)` uses one `timeout` listener per connection, shared by its responses. Before, a client that sent 10 or more requests at once on one connection caused a `MaxListenersExceededWarning`.
