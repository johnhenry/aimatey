---
'@johnhenry/aimatey-middleware': minor
---

`createConversationHistoryMiddleware` takes `getSessionKey`, which keeps a separate history per conversation; the manager's methods take the same key. Without it, behaviour is unchanged: one history per instance (#274).
